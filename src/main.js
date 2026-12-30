// Application : chargement des morceaux, construction de la scène, lecture et boucle de
// rendu. L'habillage (shell.js), la playlist, les captures, la qualité et les réglages
// mémorisés ont chacun leur module.

import { levelled } from './core/filming.js';
import * as THREE from 'three';
import './style.css';
import { ensembleSteps, assignRoles, groupParts } from './core/arranger.js';
import { STAGE_PLANS } from './core/stagePlans.js';
import { isEmpty } from './core/edits.js';
import { INSTRUMENTS, ROLES } from './core/instruments.js';
import { planShots, cameraAt } from './core/director.js';
import { TrunkPool } from './core/trunkPool.js';
import { planTowerShots } from './core/towerShots.js';
import { planPov } from './core/pov.js';
import { showLead } from './core/show.js';
import { THEMES, DEFAULT_THEME, setTheme, noteColor } from './core/theme.js';
import { parseMidi } from './core/midi.js';
import { isAudioFile, importAudio } from './transcription/audioImport.js';
import { Player } from './audio/audio.js';
import { Stage } from './stage/scene.js';
import { sustainedEnd, sliced, breathe } from './core/util.js';
import { Loader } from './ui/loader.js';
import { $, toast, fillRange, toggleFullscreen, Shell } from './ui/shell.js';
import { creatures } from './views/creatureSkin.js';
import { load, save, persistCheckbox } from './ui/settings.js';
import { Playlist, isMidi } from './ui/playlist.js';
import { Library, fetchPiece } from './ui/library.js';
import { VideoRecorder, exportScene, safeName } from './ui/capture.js';
import { Editor } from './ui/editor.js';
import { Fly, moveKeys } from './ui/fly.js';
import { writeMidi } from './core/midiExport.js';
import { Preparation } from './ui/preparation.js';
import { Quality } from './ui/quality.js';
import { HDR_CANVAS, setCanvasHDR, watchHDRScreen } from './render/gpu.js';

// Import d'enregistrements (mp3, wav…) : désactivé pour l'instant (trop lent, résultat
// pas encore satisfaisant). Le code reste en place : passer à true pour le réactiver.
const AUDIO_IMPORT = false;

// Couleur de chaque piste : la palette des notes du thème du morceau (core/theme.js).
const colorFor = (i) => new THREE.Color(noteColor(i));
const trackColors = (song) => song.tracks.map((_, i) => colorFor(i));

const loader = new Loader();
// L'écran de chargement d'abord : on laisse le navigateur l'afficher avant de créer le
// moteur de rendu (délai de secours : un onglet en arrière-plan ne dessine pas).
await new Promise((resolve) => {
  requestAnimationFrame(() => requestAnimationFrame(resolve));
  setTimeout(resolve, 250);
});
const stage = new Stage($('stage'));
const player = new Player();
stage.onFall = (sound, at) => player.setRain(sound, at);
const recorder = new VideoRecorder(stage.renderer.domElement, player);
const playlist = new Playlist({ onPlay: (i, autoplay) => playFromPlaylist(i, autoplay), loop: () => $('loop')?.checked });
const library = new Library({ onPlay: (piece) => playPiece(piece), onConsider: () => prepareConsidered() });
const shell = new Shell({ isPlaying: () => player.playing, onFiles: (files) => openFiles(files) });

let song = null;
let ensemble = null;
let shotPlan = null;
let duration = 0;
// Scène en construction : ni rendu ni lecture tant qu'elle n'est pas complète.
let building = false;
let countedAt = 0; // dernier relevé du compteur de billes (ms)

const showError = (msg) => toast('error', msg, 8000);
/** Message d'export ou d'import : un message de fin s'efface, un état en cours reste. */
const status = (msg) => toast('exportStatus', msg, /en cours|%/.test(msg ?? '') ? 0 : 6000);
const fileName = () => safeName(song?.name);

// ---- Construction : tout chargement passe par une file, derrière l'écran de chargement ----

let buildQueue = Promise.resolve();
let buildCount = 0;
let pending = 0;
// Accueil (premier lancement) : tout est chargé, l'écran propose un morceau ou un fichier.
let welcoming = false;
// Morceau choisi depuis l'accueil : il démarre dès qu'il est construit (le clic a débloqué l'audio).
let playWhenBuilt = false;
/**
 * Construction d'un morceau, changement de qualité : l'un après
 * l'autre. L'écran ne disparaît qu'une fois la file vide.
 */
function enqueue(job) {
  pending++;
  building = true; // dès maintenant : plus aucune image de la scène avant la fin
  buildQueue = buildQueue
    .then(job)
    .catch((err) => console.error(err))
    .finally(() => {
      if (--pending) return; // une demande arrivée entre-temps prend la suite : l'écran reste
      building = false;
      if (welcoming) {
        loader.welcome();
        return prepareConsidered();
      }
      loader.hide();
      if (playWhenBuilt && ensemble) player.play().then(updatePlayButton);
      playWhenBuilt = false;
      updatePlayButton();
    });
  return buildQueue;
}

/** (Re)construit la scène ; une demande dépassée par une plus récente est abandonnée. */
function rebuild() {
  const n = ++buildCount;
  return enqueue(async () => {
    if (n === buildCount) await construct();
  });
}

/**
 * Mémoire du réseau de tapis (voir planTrunkSteps) : l'essai de tracé gagnant de chaque scène,
 * d'une visite à l'autre. Un morceau déjà ouvert se recharge sans refaire toute la recherche.
 */
const trunkPool = typeof Worker === 'undefined' ? null : new TrunkPool();
const trunkMemo = {
  get: (key) => JSON.parse(load(`trunks.${key}`) ?? 'null'),
  set: (key, value) => save(`trunks.${key}`, JSON.stringify(value)),
};

/** Une partie musicale = un instrument ; des pistes ajoutées à la main, et l'on accepte plus de monde. */
const partsOf = (song) => groupParts(song.tracks, song.tracks.some((t) => t.apart) ? { maxParts: 24 } : {});

/** Compose la chorégraphie d'un morceau et ses plans. */
async function compose(song, report, check) {
  const parts = partsOf(song);
  // Expression (pédale de sustain, pitch bend, modulation) de chaque piste.
  const controls = song.tracks.map((t) => ({ sustain: t.sustain, bends: t.bends, mod: t.mod, ccs: t.ccs }));
  const steps = ensembleSteps(parts, controls, song.tracks.map((t) => t.program ?? -1), { plan: $('plan').value || null, presentation: $('presentation').value, meter: song.meter, edits: isEmpty(song.edits) ? null : song.edits, passes: { trunkOptions: { memo: trunkMemo, pool: trunkPool } } });
  const built = await sliced(steps, { check });
  performance.mark('charge:ensemble');
  report(0.15, 'machines');
  // Plans du réalisateur.
  const plan = built.tower ? planTowerShots(built) : planShots(built);
  await breathe();
  performance.mark('charge:plans');
  return { built, plan };
}

/** Compose un morceau et monte sa scène, derrière l'écran de chargement. */
async function raise(song, report, check) {
  const { built, plan } = await compose(song, report, check);
  await stage.build(built, trackColors(song), (f, step) => report(0.15 + 0.85 * f, step), check);
  return { built, plan };
}

/**
 * Refait la scène du morceau retouché sans écran de chargement : la nouvelle se prépare sous le plancher,
 * pendant qu'on continue d'éditer l'ancienne, puis prend sa place (voir Stage.relay).
 */
async function revise({ report, check, rest }) {
  if (!partsOf(song).length) return;
  const { built, plan } = await compose(song, (f) => report(3 * f), check);
  check();
  await stage.relay(built, trackColors(song), { onProgress: (f) => report(0.45 + 0.55 * f), check, rest });
  ensemble = built;
  shotPlan = plan;
  stage.environment.life?.film(plan.shots, (t) => levelled(cameraAt(plan, t)), plan.event);
  pov = null;
  const at = player.currentTime();
  prepareSound(partsOf(song));
  player.seek(Math.min(at, duration));
  summarize();
}

/** Nombre de pistes et d'instruments, durée. */
function summarize() {
  const n = song.tracks.filter((t) => !t.gone).length;
  const m = ensemble.instruments.length;
  $('trackSummary').textContent = `${n} piste${n > 1 ? 's' : ''} · ${m} instrument${m > 1 ? 's' : ''}`;
  $('duration').textContent = fmt(duration);
}

const preparation = new Preparation({ onAbandon: () => trunkPool?.cancel() });
/** Tout ce qui décide de la scène d'un morceau fourni (null : pas un morceau fourni). */
const sceneKey = (id) => (id ? [id, ...['theme', 'presentation', 'plan', 'balls'].map((s) => $(s).value)].join('|') : null);

/** Morceau fourni, prêt à être construit : le titre de la liste, pas celui du fichier (souvent « untitled »). */
const pieceSong = async (piece) => ({ ...parseMidi(await fetchPiece(piece)), name: `${piece.title} (${piece.composer})`, piece: piece.id });

/** À l'accueil : prépare le morceau coché, avec l'ambiance et l'organisation choisies. */
function prepareConsidered() {
  // (Après les réglages eux-mêmes, que l'accueil met à jour dans le même évènement.)
  queueMicrotask(() => {
    const piece = library.considered;
    if (!welcoming || !piece) return;
    preparation.soon(sceneKey(piece.id), async (report, check) => {
      const s = opened(await pieceSong(piece));
      check();
      return raise(s, report, check);
    });
  });
}

async function construct() {
  await editor.halt(); // une scène retouchée se préparait peut-être
  const parts = partsOf(song);
  player.stop();
  updatePlayButton();
  if (!parts.length) {
    showError('Aucune piste à jouer.');
    await preparation.take(null); // (l'écran se lève : plus rien ne doit se construire derrière)
    return;
  }
  showError('');
  welcoming = false;
  await loader.show(song.name, 'model');
  loader.progress(0, 'model');
  performance.mark('charge:début');
  try {
    await breathe();
    const report = (f, step) => loader.progress(f, step);
    const { built, plan } = (await preparation.take(sceneKey(song.piece), report)) ?? (await raise(song, report));
    if ($('presentation').value === 'machine' && !built.tower) toast('povInfo', 'Ce morceau ne tient pas dans la machine unique (il lui faut de 2 à 24 instruments) : le voici en orchestre.', 6000);
    performance.mark('charge:fin');
    ensemble = built;
    shotPlan = plan;
    stage.environment.life?.film(plan.shots, (t) => levelled(cameraAt(plan, t)), plan.event);
    pov = null;
    if (camMode === 'ball') setCamMode('director'); // (la bille d'un autre morceau)
    prepareSound(parts);
    summarize();
    editor.raised();
  } catch (err) {
    console.error(err);
    ensemble = null;
    showError(`La scène n'a pas pu être construite : ${err.message}`);
  }
}

/** Notes et coups de batterie confiés au lecteur audio. */
function prepareSound(parts) {
  const voiceOf = (kind) => INSTRUMENTS[kind]?.voice;
  // Pistes « son seul » (doublures couvertes, pistes quasi muettes) : jouées, sans instrument.
  const soundOnly = song.tracks.flatMap((t, i) =>
    t.role === 'sound' && !t.percussion ? [{ kind: 'pads', notes: t.notes.map((n) => ({ ...n, track: i })) }] : [],
  );
  const notes = [...parts, ...soundOnly]
    .filter((p) => voiceOf(p.kind))
    .flatMap((p) =>
      p.notes.map((n) => ({
        ...n,
        held: n.duration,
        // La pédale de sustain prolonge le son au-delà du relâché de la touche.
        duration: sustainedEnd(n, song.tracks[n.track].sustain) - n.time,
        voice: voiceOf(p.kind),
        program: song.tracks[n.track].program ?? 0,
      })),
    );
  const kit = ensemble.instruments.find((i) => i.kind === 'drums')?.model;
  const drumHits = kit ? kit.pieces.flatMap((p) => p.hits.map((h) => ({ ...h, piece: p.name }))) : [];
  duration = ensemble.end;
  // Pré-roll : laisse le temps à la première bille de voler, et à la salle de s'allumer (voir show.js).
  player.load(notes, drumHits, showLead(ensemble), song.audio ?? null, song.tracks);
  if (song.audio) player.setListenOriginal($('listen').value === 'original');
  $('seek').max = duration.toFixed(2);
  $('seek').value = 0;
  loadSounds();
}

/** Charge (en arrière-plan, une seule fois) le lecteur SoundFont. */
async function loadSounds() {
  if (!player.useSamples) return;
  if (!player.soundfont.ready) toast('sound', 'Chargement des sons (40 Mo la première fois)…');
  const ok = await player.prepareSounds();
  toast('sound', ok ? '' : 'Les sons réalistes n’ont pas pu être chargés : synthèse utilisée.', 6000);
}

// ---- Morceaux : bibliothèque, fichiers, playlist ----

/** Morceau lu, ses rôles décidés, avec les retouches de l'utilisateur s'il en a gardé. */
function opened(s) {
  // Un import audio arrive avec des rôles déjà décidés ; un MIDI passe par l'arrangeur.
  if (!s.tracks.every((t) => t.role)) assignRoles(s.tracks).forEach((role, i) => (s.tracks[i].role = role));
  return editor.adopt(s);
}

function loadSong(s) {
  song = opened(s);
  editor.opened(song);
  $('listenRow').hidden = !s.audio;
  $('song').hidden = false;
  $('songName').textContent = s.name;
  showTracks();
  return rebuild();
}

/** Panneau des pistes. */
function showTracks() {
  const list = $('tracks');
  list.innerHTML = '';
  song.tracks.forEach((t, i) => {
    if (t.gone) return;
    const li = document.createElement('li');
    li.innerHTML = `<span class="swatch" style="background:${noteColor(i)}"></span>
      <div class="track"><span class="name"></span>
        <input type="range" class="gain" min="0" max="150" step="5" aria-label="Volume de la piste" /></div>
      <span class="muted"></span><select aria-label="Instrument"></select>`;
    li.querySelector('.name').textContent = t.name;
    li.querySelector('.muted').textContent = t.notes.length;
    // Volume de la piste (100 % = celui du morceau) : réglé à chaud, sans reconstruire la scène.
    const gain = li.querySelector('.gain');
    const showGain = () => {
      gain.title = `Volume : ${gain.value} % (double-clic : 100 %)`;
      li.classList.toggle('silent', gain.value === '0');
      fillRange(gain);
    };
    gain.value = Math.round((t.gain ?? 1) * 100);
    showGain();
    gain.addEventListener('input', () => {
      player.setTrackGain(i, gain.value / 100);
      editor.quietly(i, { gain: gain.value / 100 });
      showGain();
    });
    gain.addEventListener('dblclick', () => {
      gain.value = 100;
      gain.dispatchEvent(new Event('input'));
    });
    const select = li.querySelector('select');
    for (const [value, label] of Object.entries(ROLES)) select.add(new Option(label, value, false, value === t.role));
    select.addEventListener('change', (e) => {
      editor.quietly(i, { role: e.target.value });
      rebuild();
    });
    list.appendChild(li);
  });
}

let importing = false;
async function loadFile(file) {
  if (importing) return;
  library.select(null);
  try {
    if (!AUDIO_IMPORT && isAudioFile(file)) {
      showError('L’import d’enregistrements audio est désactivé pour le moment : utilise un fichier MIDI.');
      return;
    }
    if (isAudioFile(file)) {
      // Enregistrement : transcription dans le navigateur (chargée à la demande).
      importing = true;
      player.stop();
      updatePlayButton();
      document.body.classList.add('busy');
      showError('');
      const imported = await importAudio(file, (msg) => status(msg));
      const a = imported.analysis;
      await loadSong(imported);
      status(
        `Transcription : ${a.notes} notes${a.drumsAbsent ? ', pas de batterie détectée' : `, ${a.drums} coups de batterie`}. ` +
          'Rôles modifiables ci-dessus.',
      );
    } else {
      const buf = await file.arrayBuffer();
      await loadSong(parseMidi(buf, file.name.replace(/\.midi?$/i, '')));
    }
  } catch (err) {
    console.error(err);
    status('');
    showError(`Impossible de lire ce fichier : ${err.message}`);
  } finally {
    importing = false;
    document.body.classList.remove('busy');
  }
}

/**
 * Chaque demande de morceau (bibliothèque, fichier, playlist) reçoit un numéro. Une demande
 * dépassée par une plus récente ne lance pas la lecture : sinon l'ancien morceau
 * repartirait sous l'écran de chargement du suivant, son sans image.
 */
let loadRequest = 0;
const canAutoplay = (req) => req === loadRequest && ensemble && !building;

/** Charge un morceau fourni avec l'application, et le lance (le clic a débloqué l'audio). */
async function playPiece(piece) {
  if (building) return;
  player.unlock(); // pendant le clic : la lecture démarrera une fois la scène construite
  showError('');
  const req = ++loadRequest;
  try {
    const chosen = await pieceSong(piece);
    if (req !== loadRequest) return; // un autre morceau a été choisi entre-temps
    playlist.select(-1);
    library.select(piece);
    player.stop();
    updatePlayButton();
    await loadSong(chosen);
  } catch (err) {
    console.error(err);
    showError(`« ${piece.title} » n’a pas pu être chargé : ${err.message}`);
    return;
  }
  if (canAutoplay(req)) await player.play();
  updatePlayButton();
}

/**
 * Fichiers choisis ou déposés : plusieurs MIDI (ou un MIDI quand une playlist existe
 * déjà) vont dans la playlist ; un fichier seul se charge directement.
 */
function openFiles(files) {
  const midi = files.filter(isMidi);
  if (files.length === 1 && (!midi.length || !playlist.files.length)) {
    playlist.select(-1);
    loadRequest++;
    return loadFile(files[0]);
  }
  if (midi.length < files.length) showError('Seuls les fichiers MIDI vont dans la playlist.');
  playlist.add(midi);
}

async function playFromPlaylist(i, autoplay = true) {
  const file = playlist.files[i];
  if (!file) return;
  playlist.select(i);
  player.stop();
  const req = ++loadRequest;
  await loadFile(file);
  if (autoplay && canAutoplay(req)) await player.play();
  updatePlayButton();
}

$('file').addEventListener('change', (e) => {
  openFiles([...e.target.files]);
  e.target.value = '';
});
if (AUDIO_IMPORT) $('file').accept += ',audio/*,.mp3,.wav,.ogg,.flac,.m4a';

// ---- Lecture ----

let everPlayed = false;
function updatePlayButton() {
  const playing = player.playing;
  everPlayed ||= playing;
  $('play').querySelector('use').setAttribute('href', playing ? '#i-pause' : '#i-play');
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Lecture');
  $('play').title = playing ? 'Pause (espace)' : 'Lecture (espace)';
  // Premier lancement : grand bouton au centre, tant que rien n'a été joué.
  $('bigPlay').hidden = playing || everPlayed || !ensemble || building;
  shell.poke();
}

$('play').addEventListener('click', async () => {
  if (!ensemble || building) return;
  if (player.playing) player.pause();
  else {
    player.unlock();
    if (editor.playSoon()) return; // des trajets se calculent encore : la lecture suivra
    await player.play();
  }
  updatePlayButton();
});
$('restart').addEventListener('click', async () => {
  if (!ensemble || building) return;
  player.stop();
  player.unlock();
  if (editor.playSoon()) return updatePlayButton();
  await player.play();
  updatePlayButton();
});
$('bigPlay').addEventListener('click', () => $('play').click());
// Barre de lecture : pendant le glisser, c'est elle qui pilote le temps.
let seeking = false;
$('seek').addEventListener('pointerdown', () => (seeking = true));
window.addEventListener('pointerup', () => (seeking = false));
$('seek').addEventListener('input', (e) => {
  player.seek(Number(e.target.value));
  fillRange(e.target);
});

// ---- Captures : vidéo, glTF ----

async function startRecording() {
  if (building) return;
  if (!ensemble || !VideoRecorder.supported) return status('Enregistrement vidéo non pris en charge par ce navigateur.');
  await recorder.start(fileName, (ext) => status(`Vidéo enregistrée (${ext}).`));
  updatePlayButton();
  $('record').textContent = 'Arrêter la vidéo';
  $('record').classList.add('recording');
  status('Enregistrement en cours : le morceau est rejoué en entier.');
}
function stopRecording() {
  if (!recorder.active) return;
  recorder.stop();
  updatePlayButton();
  $('record').textContent = 'Vidéo';
  $('record').classList.remove('recording');
}
$('record').addEventListener('click', () => (recorder.active ? stopRecording() : startRecording()));

$('exportGltf').addEventListener('click', async () => {
  if (!ensemble || recorder.active || building) return;
  player.pause();
  updatePlayButton();
  $('exportGltf').disabled = true;
  try {
    const bytes = await exportScene(stage, ensemble, shotPlan, {
      trackColors: trackColors(song),
      name: fileName(),
      onProgress: (f) => status(`Export glTF : ${Math.round(f * 100)} %`),
    });
    status(`Export terminé (${(bytes / 1e6).toFixed(1)} Mo, 30 img/s). Son décalé de ${(-ensemble.start).toFixed(2)} s.`);
  } catch (err) {
    console.error(err);
    status(`Échec de l'export : ${err.message}`);
  } finally {
    $('exportGltf').disabled = false;
  }
});

// ---- Réglages ----

persistCheckbox($('loop'), 'loop', { onChange: () => playlist.render() });
player.balanced = persistCheckbox($('balanced'), 'balanced', { onChange: (on) => player.setBalanced(on) });
$('listen').addEventListener('change', (e) => player.setListenOriginal(e.target.value === 'original'));
$('samples').addEventListener('change', (e) => {
  player.useSamples = e.target.checked;
  if (ensemble) rebuild();
});

// HDR : proposé si l'écran le permet au démarrage (canevas en flottants), actif seulement
// tant que la fenêtre est sur un écran HDR.
if (HDR_CANVAS) {
  let screenHDR = true;
  const applyHDR = () => {
    const on = setCanvasHDR($('hdr').checked && screenHDR);
    stage.post.setHDRPeak?.(on ? Number($('hdrPeak').value) : 1);
    $('hdrPeakRow').hidden = !$('hdr').checked;
  };
  $('hdrRow').hidden = false;
  $('hdrPeak').value = load('hdrPeak', '4');
  const showPeak = () => {
    $('hdrPeakVal').textContent = `${$('hdrPeak').value}×`;
    fillRange($('hdrPeak'));
  };
  showPeak();
  $('hdrPeak').addEventListener('input', () => {
    showPeak();
    save('hdrPeak', $('hdrPeak').value);
    applyHDR();
  });
  persistCheckbox($('hdr'), 'hdr', { initial: true, onChange: applyHDR });
  watchHDRScreen((capable) => {
    screenHDR = capable;
    applyHDR();
  });
  applyHDR();
}

// Caméra : réalisateur automatique, à bord d'une bille, orbite lente ou libre (à la première personne, voir ui/fly.js).
let camMode = 'director';
let pov = null; // voyage de la bille du morceau (voir core/pov.js), préparé à la première demande
let povStop = -1;
function setCamMode(mode) {
  if (mode === 'ball' && !boardBall()) mode = 'director';
  if (mode !== 'ball' && camMode === 'ball') toast('povInfo', '');
  const before = camMode;
  camMode = mode;
  $('camMode').value = mode;
  for (const b of document.querySelectorAll('[data-cam]')) b.setAttribute('aria-checked', String(b.dataset.cam === mode));
  stage.controls.autoRotate = mode === 'orbit';
  if (mode === 'orbit') stage.resetView();
  fly.sync();
  if (mode !== 'free' || editor.on) toast('flyInfo', '');
  else if (before !== 'free') flyHelp();
}
/** Les touches de la vue libre, nommées comme sur le clavier de l'utilisateur. */
async function flyHelp() {
  if (!matchMedia('(pointer: fine)').matches) return;
  const keys = await moveKeys();
  if (camMode !== 'free' || editor.on) return;
  toast('flyInfo', `${keys} : se déplacer · ${fly.locked ? 'souris' : 'glisser'} : regarder · R / C : monter, descendre · Maj : plus vite${fly.locked ? ' · Échap : rendre la souris' : ''}`, 7000);
}
// Souris capturée ou rendue : on ne regarde plus du même geste.
document.addEventListener('pointerlockchange', () => camMode === 'free' && !editor.on && flyHelp());
/**
 * À bord de la bille de la tournée : en cours de route si elle roule déjà, sinon on saute à son départ.
 * @returns faux si le morceau n'en a pas
 */
function boardBall() {
  if (!ensemble) return false;
  pov ??= planPov(ensemble) ?? { none: true };
  if (pov.none) {
    toast('povInfo', 'Dans ce morceau, aucune bille ne passe d’un instrument à l’autre.', 5000);
    return false;
  }
  povStop = -1;
  const t = player.position();
  if (t < pov.t0 - 0.05 || t > pov.t1 - 3) player.seek(Math.max(0, pov.t0));
  return true;
}
/** Pose de la caméra à bord, et l'étape en cours ; au bout du voyage, le réalisateur reprend. */
function povPose(t) {
  const k = pov.stopAt(t);
  if (k !== povStop) {
    povStop = k;
    const { instrument } = pov.stops[k];
    toast('povInfo', `Instrument ${k + 1} sur ${pov.stops.length} : ${INSTRUMENTS[ensemble.instruments[instrument].kind]?.label ?? ''}`);
  }
  const pose = pov.at(t);
  if (!pose) {
    // (Un saut demandé n'est pas encore entendu : on attend la bille là où l'on est.)
    if (player.pendingSeek() === null && t > pov.t1 - 0.1) setCamMode('director');
    return pov.at(Math.min(pov.t1 - 0.1, Math.max(pov.t0, t)));
  }
  return pose;
}
$('camMode').addEventListener('change', (e) => setCamMode(e.target.value));
for (const b of document.querySelectorAll('[data-cam]'))
  b.addEventListener('click', (e) => {
    editor.leave();
    setCamMode(b.dataset.cam);
    if (camMode === 'free' && e.isTrusted) {
      b.blur(); // l'espace redevient lecture et pause
      fly.lock();
    }
  });
// Sur la scène, un clic met en pause ou relance ; glisser ou zoomer prend la caméra
// (au-delà de quelques pixels : un clic qui tremble reste un clic).
{
  const view = stage.controls.domElement;
  let press = null;
  const takeCamera = () => !editor.on && (camMode === 'director' || camMode === 'ball') && setCamMode('free');
  view.addEventListener('pointerdown', (e) => {
    // Deuxième doigt : pincement ou rotation, la caméra est à l'utilisateur.
    if (!e.isPrimary) {
      press = null;
      return takeCamera();
    }
    // Bouton droit ou milieu : pas un clic de lecture, mais son glisser prend la caméra.
    press = { x: e.clientX, y: e.clientY, t: performance.now(), click: e.button === 0 };
  });
  view.addEventListener('pointermove', (e) => {
    if (!press || Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6) return;
    press = null;
    takeCamera();
  });
  view.addEventListener('pointerup', () => {
    if (!editor.on && press?.click && performance.now() - press.t < 500) $('play').click();
    press = null;
  });
  view.addEventListener('pointercancel', () => (press = null));
  view.addEventListener('wheel', takeCamera, { passive: true });
}

// Réglage fin de la synchro image/son (ex. casque Bluetooth dont la latence est mal annoncée).
function setOffset(ms) {
  player.manualOffset = ms / 1000;
  $('offset').value = ms;
  $('offsetVal').textContent = `${ms} ms`;
  fillRange($('offset'));
  save('offsetMs', ms);
}
$('offset').addEventListener('input', (e) => setOffset(Number(e.target.value)));
setOffset(Number(load('offsetMs')) || 0);
setInterval(() => {
  if (player.playing) $('latency').textContent = `Latence du son compensée : ${Math.round(player.compensation() * 1000)} ms.`;
}, 500);

// Ambiance (core/theme.js) : matières, lieu, lumière et formes changent, la scène est reconstruite.
$('theme').innerHTML = Object.entries(THEMES).map(([key, t]) => `<option value="${key}" title="${t.about}">${t.name}</option>`).join('');
$('theme').value = load('theme') in THEMES ? load('theme') : DEFAULT_THEME;
setTheme($('theme').value);
$('theme').addEventListener('change', (e) => {
  save('theme', e.target.value);
  setTheme(e.target.value);
  if (ensemble) rebuild();
  $('tracks').querySelectorAll('.swatch').forEach((el, i) => (el.style.background = noteColor(i)));
});

// Orchestre d'instruments séparés, ou tous sur le même bâti (voir models/tower.js).
$('presentation').value = load('presentation') === 'orchestra' ? 'orchestra' : 'machine';
$('presentation').addEventListener('change', (e) => {
  save('presentation', e.target.value);
  if (ensemble) rebuild();
});

// Plan de scène : celui du morceau (par défaut), ou le même pour tous (voir stagePlans.js).
$('plan').innerHTML = '<option value="">Selon le morceau</option>' + Object.entries(STAGE_PLANS).map(([key, p]) => `<option value="${key}">${p.name}</option>`).join('');
$('plan').value = load('plan') in STAGE_PLANS ? load('plan') : '';
$('plan').addEventListener('change', (e) => {
  save('plan', e.target.value);
  if (song?.edits?.stage) editor.unplace(); // un plan choisi remplace les places posées à la main
  if (ensemble) rebuild();
});

// Billes de chrome (par défaut) ou billotes (creatureSkin.js) : lu à la construction des vues.
$('balls').value = load('balls') === 'creatures' ? 'creatures' : 'chrome';
creatures.on = $('balls').value === 'creatures';
$('balls').addEventListener('change', (e) => {
  save('balls', e.target.value);
  creatures.on = e.target.value === 'creatures';
  if (ensemble) rebuild();
});

// Mode éditeur : la scène et la musique à la main (voir ui/editor.js).
let camBefore = 'director';
const editor = new Editor({
  stage,
  player,
  ensemble: () => ensemble,
  revise,
  abandon: () => trunkPool?.cancel(),
  refresh: showTracks,
  takeCamera: () => {
    camBefore = camMode === 'ball' ? 'director' : camMode;
    setCamMode('free');
  },
  releaseCamera: () => setCamMode(camBefore === 'free' ? 'director' : camBefore),
  time: () => Math.max(0, player.pendingSeek() ?? player.currentTime()),
  seek: (t) => player.seek(t),
  playing: () => player.playing,
  play: () => player.play().then(updatePlayButton),
  pause: () => {
    player.pause();
    updatePlayButton();
  },
  sound: (track, midi, velocity) => player.audition(track, song.tracks[track], midi, velocity),
  exportMidi: () => {
    const url = URL.createObjectURL(new Blob([writeMidi(song)], { type: 'audio/midi' }));
    Object.assign(document.createElement('a'), { href: url, download: `${fileName()}.mid` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    status('Fichier MIDI exporté.');
  },
});

const fly = new Fly(stage, () => camMode === 'free' && !editor.on && !building);

const quality = new Quality({ stage });
quality.init();
library.initWelcome();

// ---- Boucle de rendu ----

const fmt = (s) => {
  const v = Math.max(0, s);
  return `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`;
};

// Avance de l'image : une image calculée maintenant n'apparaît à l'écran qu'au
// rafraîchissement suivant, au plus tôt. On la dessine donc en avance d'un intervalle
// d'image (mesuré, lissé) : sans cela elle retarde sur le son, d'autant plus que la
// cadence est basse (30 ms à 35 images/s). Pas pendant une vidéo : l'image y est captée
// à la source, comme le son.
const pacing = { last: 0, interval: 1 / 60 };
function displayLead(now) {
  const dt = (now - pacing.last) / 1000;
  pacing.last = now;
  if (dt > 0 && dt < 0.1) pacing.interval += (dt - pacing.interval) * 0.1;
  return player.playing && !recorder.active ? Math.min(0.05, pacing.interval) : 0;
}

/** Fin de morceau : morceau suivant de la playlist, reprise en boucle, ou arrêt. */
function endOfSong() {
  // Pas d'enchaînement pendant une vidéo : elle s'arrête toujours à la fin du morceau.
  if (!recorder.active && playlist.next(1) >= 0) return playFromPlaylist(playlist.next(1));
  const again = $('loop').checked && !recorder.active;
  if (recorder.active) stopRecording();
  player.stop();
  if (again) player.play().then(updatePlayButton);
  updatePlayButton();
}

let shownSecond = -1;
let flownAt = 0;
function frame(now = performance.now()) {
  requestAnimationFrame(frame);
  // Scène en construction : c'est elle qui tient le moteur de rendu. Et rien sous l'écran
  // de chargement : au démarrage, avant la première construction, la scène vide y aurait
  // compilé toute la chaîne d'effets d'un bloc (le rodage le fait sans rien bloquer).
  if (building || loader.shown) return;
  if (ensemble) {
    const t = player.currentTime() + displayLead(now);
    const pose = camMode === 'director' && shotPlan ? cameraAt(shotPlan, t, stage.camera.aspect) : camMode === 'ball' ? povPose(t) : null;
    stage.update(t);
    if (pose) stage.setCamera(pose);
    fly.update(Math.min(0.1, Math.max(0, now - flownAt) / 1000));
    flownAt = now;
    editor.frame();
    editor.notes.frame();
    // Interface : la cible d'un saut pas encore entendu, sinon l'image ne fait que suivre
    // le son (la barre reviendrait un instant en arrière après chaque clic).
    const ui = player.pendingSeek() ?? t;
    const second = Math.floor(Math.max(0, ui));
    if (second !== shownSecond) {
      shownSecond = second;
      $('time').textContent = fmt(ui);
    }
    // Billes en circulation dans la machine unique : relevé cinq fois par seconde, lisible sans papillonner.
    if (now - countedAt > 200) {
      countedAt = now;
      const balls = stage.ballsInPlay();
      $('ballCount').hidden = balls === null;
      if (balls !== null) $('ballCountValue').textContent = balls;
    }
    if (!seeking) {
      $('seek').value = Math.max(0, ui);
      fillRange($('seek'));
    }
    // Fin : après l'extinction de la salle (voir show.js).
    if (player.playing && t > Math.max(duration + 0.5, stage.showPlan?.end ?? 0)) endOfSong();
  }
  const before = performance.now();
  stage.render();
  quality.frame(performance.now() - before);
}

// ---- Raccourcis et panneaux ----

// Choisir un morceau referme le panneau : l'écran de chargement prend le relais.
for (const id of ['file', 'addFiles']) $(id).addEventListener('change', () => shell.toggleSheet(null));
$('library').addEventListener('click', (e) => e.target.closest('[data-piece]') && shell.toggleSheet(null));
$('playlistItems').addEventListener('click', (e) => e.target.closest('.remove') || shell.toggleSheet(null));

window.addEventListener('keydown', (e) => {
  shell.poke();
  if (!building && editor.key(e)) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const field = e.target.closest?.('input, select, textarea, button, label');
  if (!building && fly.key(e)) return;
  if (e.key === 'Escape') shell.toggleSheet(null);
  else if (e.key === ' ' && !field) {
    e.preventDefault();
    $('play').click();
  } else if ((e.key === 'f' || e.key === 'F') && !field) toggleFullscreen();
  else if ((e.key === 'e' || e.key === 'E') && !field && !building) editor.toggle();
  else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !field && ensemble && !building) {
    // Depuis la cible du saut précédent s'il n'est pas encore entendu (touche maintenue).
    const t = Math.min(duration, Math.max(0, player.position() + (e.key === 'ArrowLeft' ? -5 : 5)));
    player.seek(t);
  }
});

/**
 * Premier lancement : banque de sons (téléchargée ou lue dans le cache), pendant ce temps
 * rodage du décor (ses matières et la chaîne d'effets, que tout morceau réutilisera).
 * Puis l'accueil : morceau, ambiance et organisation, au choix.
 */
function boot() {
  return enqueue(async () => {
    let sounds = player.useSamples ? 0 : 1;
    let decor = 0;
    const show = (step) => loader.progress(0.6 * sounds + 0.4 * decor, step);
    show('sounds');
    const soundsReady = player.useSamples
      ? player
          .prepareSounds((f) => {
            sounds = f;
            show();
          })
          .then((ok) => ok || toast('sound', 'Les sons réalistes n’ont pas pu être chargés : synthèse utilisée.', 6000))
      : null;
    await stage.warmUp((f, step) => {
      decor = f;
      show(step);
    });
    show('sounds');
    await soundsReady;
    sounds = 1;
    show();
    welcoming = true;
  });
}

// Le clic sur « Ouvrir » débloque l'audio : le morceau partira une fois construit.
$('welcomePick').addEventListener('click', () => player.unlock());
$('welcomeFile').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  playWhenBuilt = true;
  openFiles(files);
});

boot();
frame();

// Accès pour le débogage depuis la console.
window.animusic = {
  stage,
  player,
  editor,
  get recorder() {
    return recorder.active ? recorder.recorder : null;
  },
  get ensemble() {
    return ensemble;
  },
  get shotPlan() {
    return shotPlan;
  },
  /** Recalcule les plans du réalisateur avec d'autres réglages (essais, captures). */
  replan(options) {
    shotPlan = ensemble.tower ? planTowerShots(ensemble) : planShots(ensemble, options);
    return shotPlan.shots.map(({ type, machine, start, end }) => ({ type, machine, start, end }));
  },
};
if (import.meta.env?.DEV) import('./ui/devtools.js').then(({ installDevtools }) => installDevtools(window.animusic));
