# Scène Blender complète à partir d'un export Animusic (.glb).
#
#   blender -b --factory-startup --python tools/blender/animusic.py -- scene.glb [scene.blend]
#           [--cycles] [--audio musique.wav]
#
# ou, depuis Blender (fichier vide de préférence) : Scripting > ouvrir ce fichier > régler
# GLB_PATH ci-dessous > Exécuter.
#
# Le .glb porte la géométrie, les matériaux et les mouvements ; sa description
# (asset.extras.animusic, voir src/stage/blenderScene.js) porte le reste, que ce script
# recrée : lumières animées (poursuites à gobo en Cycles), lueurs des matériaux, optique
# de la caméra, exposition, brume (compositeur), halo, reflets du studio, son.
#
# Conventions : three.js a y vers le haut, Blender z ; (x, y, z) -> (x, -z, y).
# Unités de lumière (comme l'importeur glTF en mode « compatible ») : soleil en lux -> W/m²,
# ponctuelles en candelas -> W × 4π.

import base64
import json
import math
import os
import struct
import sys
import tempfile

import bpy

GLB_PATH = ''  # pour une exécution depuis l'éditeur de texte de Blender

LINEAR = 1  # bpy.types.Keyframe.interpolation : 'LINEAR'


# ---------------------------------------------------------------- lecture

def read_description(path):
    """Description Animusic du .glb (asset.extras.animusic), lue sans importer le fichier."""
    with open(path, 'rb') as f:
        magic, _version, _length = struct.unpack('<4sII', f.read(12))
        if magic != b'glTF':
            raise ValueError(f'{path} : pas un fichier .glb')
        chunk_length, _chunk_type = struct.unpack('<II', f.read(8))
        gltf = json.loads(f.read(chunk_length))
    description = gltf.get('asset', {}).get('extras', {}).get('animusic')
    if not description:
        raise ValueError(f"{path} : pas de description Animusic (export trop ancien ? Refaire l'export depuis l'application)")
    return description


def to_blender(v):
    """Point ou direction three.js (y en haut) -> Blender (z en haut)."""
    return (v[0], -v[2], v[1])


def chunks(flat, stride):
    return [flat[i:i + stride] for i in range(0, len(flat), stride)]


# ---------------------------------------------------------------- animation

def fcurve(owner, prop, index=-1):
    """Courbe (vide) de owner.prop[index], créée au besoin (actions en couches de Blender 4.4+)."""
    owner.keyframe_insert(prop, index=index, frame=0)
    id_data = owner.id_data
    path = owner.path_from_id(prop) if owner != id_data else prop
    ad = id_data.animation_data
    from bpy_extras import anim_utils
    bag = anim_utils.action_get_channelbag_for_slot(ad.action, ad.action_slot)
    curves = [c for c in bag.fcurves if c.data_path == path and (index < 0 or c.array_index == index)]
    for c in curves:
        c.keyframe_points.clear()
    return curves


def set_keys(curve, frames, values):
    """Pose d'un bloc toutes les images clés d'une courbe, en interpolation linéaire."""
    n = len(frames)
    curve.keyframe_points.add(n)
    co = [0.0] * (2 * n)
    co[0::2] = frames
    co[1::2] = values
    curve.keyframe_points.foreach_set('co', co)
    curve.keyframe_points.foreach_set('interpolation', [LINEAR] * n)
    curve.update()


def animate(owner, prop, track, fps, transform=None, stride=None):
    """Anime owner.prop d'après une courbe { t, v } de la description.
    transform(valeur) -> valeur Blender (scalaire ou tuple) ; une seule image clé si constante."""
    stride = stride or (len(track['v']) // len(track['t']))
    values = [transform(v if stride > 1 else v[0]) if transform else (v if stride > 1 else v[0]) for v in chunks(track['v'], stride)]
    frames = [t * fps for t in track['t']]
    if all(v == values[0] for v in values):
        setattr(owner, prop, values[0])
        return
    setattr(owner, prop, values[0])
    if isinstance(values[0], (tuple, list)):
        for c in range(len(values[0])):
            curve = fcurve(owner, prop, c)[0]
            set_keys(curve, frames, [v[c] for v in values])
    else:
        curve = fcurve(owner, prop)[0]
        set_keys(curve, frames, values)


def sample(track, t):
    """Valeur d'une courbe { t, v } à l'instant t (interpolation linéaire)."""
    ts, vs = track['t'], track['v']
    stride = len(vs) // len(ts)
    if t <= ts[0]:
        return vs[:stride]
    if t >= ts[-1]:
        return vs[-stride:]
    lo, hi = 0, len(ts) - 1
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if ts[mid] <= t:
            lo = mid
        else:
            hi = mid
    u = (t - ts[lo]) / (ts[hi] - ts[lo])
    return [vs[lo * stride + c] + (vs[hi * stride + c] - vs[lo * stride + c]) * u for c in range(stride)]


def merged_times(*tracks):
    return sorted({t for tr in tracks for t in tr['t']})


# ---------------------------------------------------------------- allègement des courbes

TOLERANCE = {'location': 1e-3, 'rotation_quaternion': 5e-4}  # 1 mm, ~0,06° (comme l'export)
FREE, LINEAR_I, BEZIER = 0, 1, 2  # types de poignée et d'interpolation (valeurs des énumérations)


def hermite_keep(x, y, m_in, m_out, runs, tol, keep):
    """Douglas-Peucker en Hermite cubique, sur toutes les suites [s, e] d'une courbe à la fois :
    garde les clés nécessaires pour que la courbe passe à moins de tol de chaque valeur."""
    import numpy as np
    segs = np.array(runs, dtype=np.int64).reshape(-1, 2)
    keep[segs.ravel()] = True
    while len(segs):
        a, b = segs[:, 0], segs[:, 1]
        inner = b - a - 1
        a, b, inner = a[inner > 0], b[inner > 0], inner[inner > 0]
        if not len(a):
            break
        starts = np.cumsum(inner) - inner
        seg = np.repeat(np.arange(len(a)), inner)
        i = a[seg] + 1 + (np.arange(inner.sum()) - starts[seg])
        A, B = a[seg], b[seg]
        h = x[B] - x[A]
        u = (x[i] - x[A]) / h
        u2, u3 = u * u, u * u * u
        pred = (2 * u3 - 3 * u2 + 1) * y[A] + (u3 - 2 * u2 + u) * h * m_out[A] + (-2 * u3 + 3 * u2) * y[B] + (u3 - u2) * h * m_in[B]
        err = np.abs(pred - y[i])
        worst = np.maximum.reduceat(err, starts)
        bad = worst > tol
        if not bad.any():
            break
        # Clé la plus éloignée de chaque tranche fautive : la première qui atteint le maximum.
        hit = (err == worst[seg]) & bad[seg]
        first = np.unique(seg[hit], return_index=True)[1]
        k = i[hit][first]
        keep[k] = True
        segs = np.concatenate((np.stack((a[bad], k), 1), np.stack((k, b[bad]), 1)))


def refit_fcurve(fc, tol):
    """Remplace les suites d'images clés consécutives (une par image) par des segments de Bézier
    aux tangentes mesurées : une parabole de vol tient en un segment. Le reste ne change pas."""
    import numpy as np
    kp = fc.keyframe_points
    n = len(kp)
    if n < 6:
        return 0
    co = np.empty(2 * n)
    kp.foreach_get('co', co)
    x, y = co[0::2].copy(), co[1::2].copy()
    step = np.diff(x)
    dense = np.abs(step - 1) < 1e-3
    # Sauts (sphère réattribuée, invisible, qui change de place d'une image à l'autre) : bien
    # plus grands que les pas voisins, ils coupent la suite et restent linéaires.
    dy = np.abs(np.diff(y))
    near = np.maximum(np.concatenate(([0], dy[:-1])), np.concatenate((dy[1:], [0])))
    dense &= ~(dy > 4 * near + 10 * tol)
    # Tangentes à sens unique (d'ordre 2) : un rebond ou un saut ne déborde pas sur ses voisins.
    m_out = np.zeros(n)
    m_in = np.zeros(n)
    m_out[:-1] = np.diff(y)
    m_in[1:] = np.diff(y)
    ok = np.zeros(n, bool)
    ok[:-2] = dense[:-1] & dense[1:]
    i = np.nonzero(ok)[0]
    m_out[i] = (-3 * y[i] + 4 * y[i + 1] - y[i + 2]) / 2
    ok = np.zeros(n, bool)
    ok[2:] = dense[:-1] & dense[1:]
    i = np.nonzero(ok)[0]
    m_in[i] = (3 * y[i] - 4 * y[i - 1] + y[i - 2]) / 2
    keep = np.ones(n, bool)
    bez = np.zeros(n, bool)  # le segment qui part de cette clé est une Bézier
    # Suites denses d'au moins 4 segments.
    edges = np.flatnonzero(np.diff(np.concatenate(([0], dense.astype(np.int8), [0]))))
    runs = [(s, e) for s, e in zip(edges[0::2], edges[1::2]) if e - s >= 4]
    if not runs:
        return 0
    for s, e in runs:
        keep[s + 1:e] = False
        bez[s:e] = True
    hermite_keep(x, y, m_in, m_out, runs, tol, keep)
    idx = np.flatnonzero(keep)
    m = len(idx)
    if m == n:
        return 0
    h_next = np.append(np.diff(x[idx]), 0)
    h_prev = np.concatenate(([0], np.diff(x[idx])))
    seg_bez = bez[idx]
    seg_bez[-1] = False
    right = np.empty(2 * m)
    left = np.empty(2 * m)
    right[0::2] = x[idx] + h_next / 3
    right[1::2] = y[idx] + m_out[idx] * h_next / 3
    left[0::2] = x[idx] - h_prev / 3
    left[1::2] = y[idx] - m_in[idx] * h_prev / 3
    out = np.empty(2 * m)
    out[0::2], out[1::2] = x[idx], y[idx]
    kp.clear()
    kp.add(m)
    kp.foreach_set('co', out)
    kp.foreach_set('handle_left_type', [FREE] * m)
    kp.foreach_set('handle_right_type', [FREE] * m)
    kp.foreach_set('handle_left', left)
    kp.foreach_set('handle_right', right)
    kp.foreach_set('interpolation', np.where(seg_bez, BEZIER, LINEAR_I).tolist())
    fc.update()
    return n - m


def refit_animation():
    from bpy_extras import anim_utils
    removed = total = 0
    seen = set()
    for obj in bpy.data.objects:
        ad = obj.animation_data
        if not ad or not ad.action or (ad.action.name, ad.action_slot.handle if ad.action_slot else 0) in seen:
            continue
        seen.add((ad.action.name, ad.action_slot.handle if ad.action_slot else 0))
        bag = anim_utils.action_get_channelbag_for_slot(ad.action, ad.action_slot)
        for fc in bag.fcurves if bag else []:
            total += len(fc.keyframe_points)
            tol = TOLERANCE.get(fc.data_path)
            if tol:
                removed += refit_fcurve(fc, tol)
    print(f'animusic : courbes allégées, {total - removed} images clés sur {total}')


# ---------------------------------------------------------------- scène

def setup_render(scene, d, cycles):
    fps = d['fps']
    scene.render.fps = fps
    scene.render.fps_base = 1
    scene.frame_start = 0
    scene.frame_end = d['frames'] - 1
    scene.render.resolution_x = 1920
    scene.render.resolution_y = 1080
    scene.render.use_motion_blur = True
    engines = {e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items}
    if cycles:
        scene.render.engine = 'CYCLES'
        scene.cycles.samples = 128
        scene.cycles.use_denoising = True
    else:
        scene.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in engines else 'BLENDER_EEVEE'
        eevee = scene.eevee
        for prop, value in (('use_raytracing', True), ('use_shadows', True), ('taa_render_samples', 64)):
            if hasattr(eevee, prop):
                setattr(eevee, prop, value)
    # AgX, comme l'application ; l'exposition (en diaphragmes) suit le recul de la caméra.
    vs = scene.view_settings
    try:
        vs.view_transform = 'AgX'
    except TypeError:
        pass
    animate(vs, 'exposure', d['exposure'], fps, lambda x: math.log2(max(x, 1e-4)))
    scene['animusic_morceau'] = d.get('morceau', '')
    scene['animusic_decalage_audio_s'] = d.get('decalageAudioSecondes', 0)


def setup_world(scene, d):
    """Fond (couleur de la brume, vue par la caméra) et lumière ambiante : ciel (hémisphère)
    plus la pièce sombre du studio, comme l'environnement de l'application."""
    fps = d['fps']
    w = d['world']
    world = bpy.data.worlds.new('animusic_monde')
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld')
    path = nt.nodes.new('ShaderNodeLightPath')
    mix = nt.nodes.new('ShaderNodeMixShader')
    camera_bg = nt.nodes.new('ShaderNodeBackground')
    light_bg = nt.nodes.new('ShaderNodeBackground')
    coords = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    ramp = nt.nodes.new('ShaderNodeMapRange')
    sky_mix = nt.nodes.new('ShaderNodeMix')
    sky_mix.data_type = 'RGBA'
    add = nt.nodes.new('ShaderNodeMix')
    add.data_type = 'RGBA'
    add.blend_type = 'ADD'
    add.inputs['Factor'].default_value = 1
    links = nt.links
    links.new(coords.outputs['Generated'], sep.inputs[0])
    links.new(sep.outputs['Z'], ramp.inputs['Value'])
    ramp.inputs['From Min'].default_value = -1
    ramp.inputs['From Max'].default_value = 1
    links.new(ramp.outputs['Result'], sky_mix.inputs['Factor'])
    links.new(sky_mix.outputs['Result'], add.inputs['B'])
    links.new(add.outputs['Result'], light_bg.inputs['Color'])
    links.new(path.outputs['Is Camera Ray'], mix.inputs['Fac'])
    links.new(light_bg.outputs[0], mix.inputs[1])
    links.new(camera_bg.outputs[0], mix.inputs[2])
    links.new(mix.outputs[0], out.inputs['Surface'])
    # Pièce sombre du studio, à l'intensité de l'environnement.
    k = w.get('environmentIntensity', 1)
    add.inputs['A'].default_value = (*[c * k for c in w['studioBox']], 1)
    # Ciel : l'hémisphère de three.js donne un éclairement ; un fond uniforme de luminance L
    # en donne π L. D'où la division par π.
    sky = next((l for l in d['lights'] if l['kind'] == 'hemi'), None)
    if sky:
        tr = sky['tracks']
        k_sky = sample(tr['intensity'], 0)[0] / math.pi
        scale = lambda v: (*[c * k_sky for c in v], 1)
        animate(sky_mix.inputs['A'], 'default_value', tr['ground'], fps, scale)
        animate(sky_mix.inputs['B'], 'default_value', tr['color'], fps, scale)
    animate(camera_bg.inputs['Color'], 'default_value', w['fog'], fps, lambda v: (*v, 1))


def setup_compositor(scene, d):
    """Brume exponentielle au carré (FogExp2 de three.js) sur la profondeur, puis halo."""
    fps = d['fps']
    w = d['world']
    scene.view_layers[0].use_pass_z = True
    if hasattr(scene, 'compositing_node_group'):  # Blender 5
        tree = bpy.data.node_groups.new('animusic_compositeur', 'CompositorNodeTree')
        scene.compositing_node_group = tree
        tree.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
        out = tree.nodes.new('NodeGroupOutput')
        out_socket = out.inputs[0]
    else:
        scene.use_nodes = True
        tree = scene.node_tree
        tree.nodes.clear()
        out = tree.nodes.new('CompositorNodeComposite')
        out_socket = out.inputs['Image']
    nodes, links = tree.nodes, tree.links
    layers = nodes.new('CompositorNodeRLayers')

    def math_node(op, a, b=None):
        n = nodes.new('ShaderNodeMath') if 'ShaderNodeMath' in dir(bpy.types) and hasattr(scene, 'compositing_node_group') else nodes.new('CompositorNodeMath')
        n.operation = op
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                links.new(v, n.inputs[i])
        return n.outputs[0]

    # f = 1 - exp(-(densité × z)²)
    dz = math_node('MULTIPLY', layers.outputs['Depth'], w['fogDensity'])
    sq = math_node('MULTIPLY', dz, dz)
    e = math_node('EXPONENT', math_node('MULTIPLY', sq, -1.0))
    fog_amount = math_node('SUBTRACT', 1.0, e)
    color = nodes.new('CompositorNodeRGB')
    animate(color.outputs[0], 'default_value', w['fog'], fps, lambda v: (*v, 1))
    if hasattr(scene, 'compositing_node_group'):
        mix = nodes.new('ShaderNodeMix')
        mix.data_type = 'RGBA'
        links.new(fog_amount, mix.inputs['Factor'])
        links.new(layers.outputs['Image'], mix.inputs['A'])
        links.new(color.outputs[0], mix.inputs['B'])
        fogged = mix.outputs['Result']
    else:
        mix = nodes.new('CompositorNodeMixRGB')
        links.new(fog_amount, mix.inputs['Fac'])
        links.new(layers.outputs['Image'], mix.inputs[1])
        links.new(color.outputs[0], mix.inputs[2])
        fogged = mix.outputs['Image']
    # Halo (bloom) : léger, comme dans l'application.
    glare = nodes.new('CompositorNodeGlare')
    for prop, value in (('glare_type', 'BLOOM'), ('quality', 'HIGH')):
        try:
            setattr(glare, prop, value)
        except (TypeError, AttributeError):
            pass
    for name, value in (('Threshold', 1.0), ('Strength', 0.35), ('Size', 0.6)):
        if name in glare.inputs:
            glare.inputs[name].default_value = value
    if hasattr(glare, 'threshold'):
        glare.threshold = 1.0
    links.new(fogged, glare.inputs['Image'])
    links.new(glare.outputs['Image'], out_socket)


def setup_camera(scene, d):
    fps = d['fps']
    c = d['camera']
    obj = bpy.data.objects.get(c['name'])
    if not obj or obj.type != 'CAMERA':
        print('animusic : caméra du réalisateur introuvable')
        return
    scene.camera = obj
    cam = obj.data
    cam.sensor_fit = 'VERTICAL'
    cam.sensor_height = 24.0
    cam.clip_start = 0.1
    cam.clip_end = 300
    lens = lambda fov: 12.0 / math.tan(math.radians(fov) / 2)
    animate(cam, 'lens', c['fov'], fps, lens)
    # Profondeur de champ. Dans l'application, le cercle de confusion vaut
    # 18 × ouverture × |z − mise au point| / z (pixels, image de 1080 de haut) ; en optique,
    # f² / (N × mise au point) × |z − mise au point| / z sur le capteur. D'où N.
    cam.dof.use_dof = True
    animate(cam.dof, 'focus_distance', c['focus'], fps)
    times = merged_times(c['fov'], c['focus'], c['aperture'])
    fstop = []
    for t in times:
        f = lens(sample(c['fov'], t)[0])
        focus_mm = max(sample(c['focus'], t)[0], 0.2) * 1000
        a = max(sample(c['aperture'], t)[0], 1e-4)
        fstop.append(min(64.0, max(0.7, f * f * 1080 / (a * 18 * focus_mm * cam.sensor_height))))
    animate(cam.dof, 'aperture_fstop', {'t': times, 'v': fstop}, fps)


def gobo_image(d):
    if not d.get('gobo'):
        return None
    data = base64.b64decode(d['gobo'].split(',', 1)[1])
    path = os.path.join(tempfile.gettempdir(), 'animusic_gobo.png')
    with open(path, 'wb') as f:
        f.write(data)
    image = bpy.data.images.load(path)
    image.name = 'animusic_gobo'
    image.pack()
    return image


def add_gobo(light, angle, image):
    """Gobo d'une poursuite (Cycles) : l'image est projetée sur le cône, comme SpotLight.map."""
    light.use_nodes = True
    nt = light.node_tree
    emission = next(n for n in nt.nodes if n.type == 'EMISSION')
    coords = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(coords.outputs['Normal'], sep.inputs[0])
    k = 0.5 / math.tan(angle)
    # u = x / (−z) × k + 0,5 (de même pour v) : coordonnées sur le cône du projecteur.
    def div(a):
        n = nt.nodes.new('ShaderNodeMath')
        n.operation = 'DIVIDE'
        nt.links.new(sep.outputs[a], n.inputs[0])
        neg = nt.nodes.new('ShaderNodeMath')
        neg.operation = 'MULTIPLY'
        nt.links.new(sep.outputs['Z'], neg.inputs[0])
        neg.inputs[1].default_value = -1
        nt.links.new(neg.outputs[0], n.inputs[1])
        m = nt.nodes.new('ShaderNodeMath')
        m.operation = 'MULTIPLY_ADD'
        nt.links.new(n.outputs[0], m.inputs[0])
        m.inputs[1].default_value = k
        m.inputs[2].default_value = 0.5
        return m.outputs[0]
    comb = nt.nodes.new('ShaderNodeCombineXYZ')
    nt.links.new(div('X'), comb.inputs['X'])
    nt.links.new(div('Y'), comb.inputs['Y'])
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = image
    tex.extension = 'CLIP'
    nt.links.new(comb.outputs[0], tex.inputs['Vector'])
    nt.links.new(tex.outputs['Color'], emission.inputs['Color'])


def setup_lights(scene, d):
    fps = d['fps']
    collection = bpy.data.collections.new('animusic_lumieres')
    scene.collection.children.link(collection)
    image = gobo_image(d)
    for desc in d['lights']:
        kind = desc['kind']
        if kind == 'hemi':
            continue  # dans le monde (setup_world)
        tr = desc['tracks']
        btype = {'sun': 'SUN', 'spot': 'SPOT', 'point': 'POINT'}[kind]
        light = bpy.data.lights.new(desc['name'], btype)
        obj = bpy.data.objects.new(desc['name'], light)
        collection.objects.link(obj)
        light.use_shadow = bool(desc.get('shadow'))
        animate(light, 'color', tr['color'], fps, tuple)
        animate(obj, 'location', tr['position'], fps, to_blender)
        if 'target' in tr:
            # Visée : une cible animée, suivie par la lumière.
            target = bpy.data.objects.new(desc['name'] + '_cible', None)
            collection.objects.link(target)
            animate(target, 'location', tr['target'], fps, to_blender)
            track = obj.constraints.new('TRACK_TO')
            track.target = target
            track.track_axis = 'TRACK_NEGATIVE_Z'
            track.up_axis = 'UP_Y'
        if kind == 'sun':
            animate(light, 'energy', tr['intensity'], fps)
            light.angle = math.radians(2)
            continue
        # Ponctuelles : candelas × 4π. Les projecteurs de l'application ne s'atténuent pas avec
        # la distance (decay 0) : leur puissance compense la distance à la cible visée.
        if kind == 'spot':
            light.spot_size = min(math.pi, 2 * desc['angle'])
            light.spot_blend = desc.get('penumbra', 0)
            light.shadow_soft_size = 0.05
            times = merged_times(tr['intensity'], tr['position'], tr['target'])
            values = []
            for t in times:
                i = sample(tr['intensity'], t)[0]
                if desc.get('decay', 2) == 0:
                    p, q = sample(tr['position'], t), sample(tr['target'], t)
                    i *= sum((a - b) ** 2 for a, b in zip(p, q))
                values.append(i * 4 * math.pi)
            animate(light, 'energy', {'t': times, 'v': values}, fps)
            if desc.get('gobo') and image:
                add_gobo(light, desc['angle'], image)
        else:
            light.shadow_soft_size = 0.02
            animate(light, 'energy', tr['intensity'], fps, lambda i: i * 4 * math.pi)
        if desc.get('distance'):
            if hasattr(light, 'use_custom_distance'):
                light.use_custom_distance = True
                light.cutoff_distance = desc['distance']


def principled(mat):
    if not mat.use_nodes:
        return None
    return next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)


def setup_materials(d):
    """Lueurs animées : couleur normalisée et intensité (le maximum des composantes)."""
    fps = d['fps']
    by_name = {}
    for mat in bpy.data.materials:
        by_name.setdefault(mat.name.split('.')[0] if '~' in mat.name else mat.name, []).append(mat)
    split = lambda rgb: max(rgb)
    color_of = lambda rgb: tuple(c / max(rgb) for c in rgb) + (1,) if max(rgb) > 1e-6 else (1, 1, 1, 1)
    # Part des reflets d'environnement réduite (envMapIntensity < 1 : le sol, un quart) : le niveau
    # de spéculaire en tient lieu (les matériaux concernés ne sont pas métalliques).
    for mat in bpy.data.materials:
        k = mat.get('envMapIntensity')
        node = principled(mat) if k is not None and k < 1 else None
        if node:
            node.inputs['Specular IOR Level'].default_value *= k
    missing = 0
    for desc in d['materials']:
        mats = by_name.get(desc['name'])
        if not mats:
            missing += 1
            continue
        for mat in mats:
            nodes = mat.node_tree.nodes if mat.use_nodes else {}
            if 'animusic_couleur' in nodes:
                # Effet lumineux (setup_glows) : couleur normalisée et force animées.
                animate(nodes['animusic_couleur'].outputs[0], 'default_value', desc['emission'], fps, color_of)
                animate(nodes['animusic_force'].outputs[0], 'default_value', desc['emission'], fps, split)
                continue
            if desc['unlit']:
                node = next((n for n in mat.node_tree.nodes if n.type == 'EMISSION'), None) if mat.use_nodes else None
                if not node:
                    continue
                color, strength = node.inputs['Color'], node.inputs['Strength']
            else:
                node = principled(mat)
                if not node:
                    continue
                color, strength = node.inputs['Emission Color'], node.inputs['Emission Strength']
            if not color.is_linked:
                animate(color, 'default_value', desc['emission'], fps, color_of)
            animate(strength, 'default_value', desc['emission'], fps, split)
    if missing:
        print(f'animusic : {missing} matériau(x) animé(s) introuvable(s)')


def setup_glows(d):
    """Effets lumineux des instruments : émission ajoutée à ce qui est derrière (comme le mélange
    additif de l'application), sans ombre. Le souffle des vents reprend le motif de l'application :
    des anneaux qui filent de la bouche vers le large et s'estompent en s'éloignant."""
    t0 = -d.get('decalageAudioSecondes', 0)  # instant du morceau à l'image 0
    fps = d['fps']
    glow_mats = set()
    for mat in bpy.data.materials:
        kind = mat.get('blender')
        if kind not in ('additif', 'souffle'):
            continue
        glow_mats.add(mat.name)
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new('ShaderNodeOutputMaterial')
        em = nt.nodes.new('ShaderNodeEmission')
        transparent = nt.nodes.new('ShaderNodeBsdfTransparent')
        add = nt.nodes.new('ShaderNodeAddShader')
        color = nt.nodes.new('ShaderNodeRGB')
        color.name = 'animusic_couleur'
        color.outputs[0].default_value = (1, 1, 1, 1)
        force = nt.nodes.new('ShaderNodeValue')
        force.name = 'animusic_force'
        force.outputs[0].default_value = 0
        nt.links.new(color.outputs[0], em.inputs['Color'])
        nt.links.new(transparent.outputs[0], add.inputs[0])
        nt.links.new(em.outputs[0], add.inputs[1])
        nt.links.new(add.outputs[0], out.inputs['Surface'])
        if kind == 'additif':
            nt.links.new(force.outputs[0], em.inputs['Strength'])
        else:
            def op(operation, a, b=None, c=None):
                n = nt.nodes.new('ShaderNodeMath')
                n.operation = operation
                for i, v in enumerate((a, b, c)):
                    if v is None:
                        continue
                    if isinstance(v, (int, float)):
                        n.inputs[i].default_value = v
                    else:
                        nt.links.new(v, n.inputs[i])
                return n.outputs[0]
            uv = nt.nodes.new('ShaderNodeUVMap')
            sep = nt.nodes.new('ShaderNodeSeparateXYZ')
            nt.links.new(uv.outputs['UV'], sep.inputs[0])
            # Le glTF retourne les coordonnées de texture : de la bouche (0) au large (1).
            along = op('SUBTRACT', 1.0, sep.outputs['Y'])
            time = nt.nodes.new('ShaderNodeValue')
            time.name = 'animusic_temps'
            fcurve = time.outputs[0].driver_add('default_value')
            fcurve.driver.type = 'SCRIPTED'
            fcurve.driver.expression = f'frame / {fps} + {t0:.6f}'
            # anneaux = (sin(22 × le long − 26 × t) / 2 + 1/2)³ ; a = (0,75 anneaux + 0,25) (1 − le long)^1,6 × 1,6
            wave = op('SUBTRACT', op('MULTIPLY', along, 22.0), op('MULTIPLY', time.outputs[0], 26.0))
            rings = op('POWER', op('MULTIPLY_ADD', op('SINE', wave), 0.5, 0.5), 3.0)
            fade = op('POWER', op('SUBTRACT', 1.0, along), 1.6)
            a = op('MULTIPLY', op('MULTIPLY', op('MULTIPLY_ADD', rings, 0.75, 0.25), fade), 1.6)
            strength = op('MULTIPLY', a, force.outputs[0])
            nt.links.new(strength, em.inputs['Strength'])
        for prop, value in (('surface_render_method', 'BLENDED'), ('blend_method', 'BLEND'), ('use_backface_culling', False)):
            if hasattr(mat, prop):
                try:
                    setattr(mat, prop, value)
                except TypeError:
                    pass
    for obj in bpy.data.objects:
        if obj.type == 'MESH' and any(sl.material and sl.material.name in glow_mats for sl in obj.material_slots):
            obj.visible_shadow = False


def setup_reflectors(d):
    """Boîtes à lumière du studio : vues seulement dans les reflets (comme la sonde de l'application)."""
    k = d['world'].get('environmentIntensity', 1)
    for obj in bpy.data.objects:
        if obj.get('blender') != 'reflet':
            continue
        rgb = list(obj.get('emission', [1, 1, 1]))
        mat = bpy.data.materials.new(obj.name + '_lumiere')
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        em = nt.nodes.new('ShaderNodeEmission')
        out = nt.nodes.new('ShaderNodeOutputMaterial')
        m = max(rgb) or 1
        em.inputs['Color'].default_value = (*[c / m for c in rgb], 1)
        em.inputs['Strength'].default_value = m * k
        nt.links.new(em.outputs[0], out.inputs['Surface'])
        obj.data.materials.clear()
        obj.data.materials.append(mat)
        obj.visible_camera = False
        obj.visible_shadow = False


def add_audio(scene, d, path):
    if not path:
        return
    editor = scene.sequence_editor_create()
    strips = getattr(editor, 'strips', None) or editor.sequences
    start = round(d.get('decalageAudioSecondes', 0) * d['fps'])
    strips.new_sound('musique', os.path.abspath(path), 1, start)


def build(glb, blend=None, cycles=False, audio=None, reset=True):
    d = read_description(glb)
    if reset:  # en ligne de commande ; depuis l'éditeur de texte, on construit dans le fichier ouvert
        bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = d['fps']  # l'importeur place les images clés à t × img/s
    scene.render.fps_base = 1
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(glb))
    refit_animation()
    setup_render(scene, d, cycles)
    setup_world(scene, d)
    setup_compositor(scene, d)
    setup_camera(scene, d)
    setup_lights(scene, d)
    setup_glows(d)
    setup_materials(d)
    setup_reflectors(d)
    add_audio(scene, d, audio)
    scene.frame_set(0)
    if blend:
        bpy.ops.file.pack_all()
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(blend), compress=True)
        print(f'animusic : {blend} enregistré')


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    if not argv:
        if not GLB_PATH:
            raise SystemExit('animusic : indiquer le .glb (GLB_PATH, ou -- fichier.glb en ligne de commande)')
        build(GLB_PATH, reset=False)
        return
    files = [a for a in argv if not a.startswith('--')]
    audio = argv[argv.index('--audio') + 1] if '--audio' in argv else None
    if audio in files:
        files.remove(audio)
    glb = files[0]
    blend = files[1] if len(files) > 1 else os.path.splitext(glb)[0] + '.blend'
    build(glb, blend, cycles='--cycles' in argv, audio=audio)


if __name__ == '__main__':
    main()
