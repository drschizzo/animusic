# Animusic — prototype

![Aperçu](docs/apercu.png)

Une application web qui lit un fichier MIDI et le fait jouer, en 3D, par une machine : des billes
lancées vers des lames, des cloches, des cordes, des touches ou des peaux, et acheminées vers chaque
instrument par un réseau de tapis roulants. Chaque mouvement est calculé à partir de la partition, si
bien que chaque impact tombe exactement sur sa note. Une caméra automatique filme l'ensemble.

Le projet s'inspire des films d'*Animusic* (*Pipe Dream*). C'est un prototype personnel.

**En ligne : https://drschizzo.github.io/animusic/** — la page
[*Comment ça marche*](https://drschizzo.github.io/animusic/fonctionnement.html), accessible depuis
l'application (bouton **?**), explique le fonctionnement avec des schémas interactifs.

## Utilisation

- Au démarrage, la démo (*Chameleon*, Herbie Hancock) se charge. **Morceaux** permet d'ouvrir un ou
  plusieurs fichiers `.mid` (ou de les glisser sur la page) ; plusieurs fichiers forment une playlist.
- **Pistes et instruments** : chaque piste reçoit automatiquement un instrument, qu'on peut changer. Une
  piste peut aussi être *Masquée* ou en *Son seul* (entendue, sans instrument à l'écran) ; c'est le
  réglage par défaut des pistes presque inaudibles.
- **Caméra** : *Réalisateur* (plans choisis automatiquement), *Orbite* ou *Libre* (souris).
- **Réglages** : qualité d'image (*Auto* s'adapte à la machine), choix des interprètes (*Tout en billes*,
  par défaut, ou *Bras et mécanismes*), sons SoundFont ou synthèse, mix équilibré, retard de l'image (pour
  un casque Bluetooth), export vidéo (MP4 ou WebM) et export glTF pour Blender.

L'import d'enregistrements audio (mp3, wav…) existe dans le code mais est désactivé (`AUDIO_IMPORT` dans
`src/main.js`) : la transcription est trop lente et pas encore assez fiable.

## Principe

Rien n'est simulé. Comme la partition est connue d'avance, tout est calculé au chargement : pour chaque
note, l'instant et la vitesse du tir, la trajectoire de la bille, son trajet sur les tapis, la course
des pièces mobiles et les plans de la caméra. À chaque image, la scène est posée dans l'état qui
correspond à l'instant lu sur l'horloge audio. On peut donc sauter n'importe où dans le morceau,
l'exporter image par image ou le rejouer à l'identique.

Les grandes étapes :

1. **Lecture** du fichier MIDI : pistes, notes, programme General MIDI (`src/midi.js`).
2. **Répartition** : chaque piste devient un instrument selon son programme et ses notes (graves,
   tenues, accords…), puis les instruments sont placés sur des estrades en gradins (`src/arranger.js`).
3. **Chorégraphie** : les mouvements de chaque instrument et de chaque bille, calculés en fonction du
   temps, sans Three.js (`src/choreography.js`, `src/ballistics.js`, `src/ballRow.js`, `src/trunks.js`…).
4. **Mise en scène** : sections du morceau et éclairage (`src/sections.js`), plans de caméra
   (`src/director.js`).
5. **Rendu** avec Three.js (WebGPURenderer : WebGPU, ou WebGL 2 en secours, avec les mêmes matériaux et effets en nœuds TSL), et **son** avec un lecteur SoundFont
   (SpessaSynth, banque *MuseScore General*) piloté par l'horloge de Tone.js.

## Organisation du code

| Fichiers | Rôle |
|---|---|
| `src/main.js` | Interface, chargement d'un morceau, boucle de rendu |
| `src/midi.js`, `src/arranger.js`, `src/props.js` | Lecture MIDI ; choix et placement des instruments et des objets du plateau |
| `src/choreography.js`, `drums.js`, `strings.js`, `pipes.js`, `bells.js`, `laser.js`, `bowed.js`, `winds.js`, `keys.js` | Mouvements de chaque instrument (modules purs) |
| `src/ballistics.js`, `ballRow.js`, `circuits.js`, `trunks.js`, `passes.js` | Billes : tirs et rebonds, rangées de buses, machines d'élévation, réseau de tapis, passes entre instruments (modules purs) |
| `src/sections.js`, `src/director.js` | Structure du morceau, plans de caméra (modules purs) |
| `src/*View.js`, `scene.js`, `environment.js`, `backstage.js`, `electronics.js`, `machineKit.js` | Construction Three.js des instruments, du décor et des machines |
| `src/gpu.js`, `nodes.js`, `postfxNodes.js`, `materials.js`, `vendor/` | Moteur de rendu (WebGPU ou WebGL 2), matériaux et effets en nœuds TSL |
| `src/audio.js`, `soundfont.js`, `synthEvents.js`, `gmAttack.js` | Horloge, lecteur SoundFont, synthèse de secours |
| `src/exporter.js` | Export glTF |
| `src/audioImport.js`, `transcribe.js`, `drumDetect.js`, `audioArrange.js` | Import audio (désactivé) |
| `fonctionnement.html`, `src/fonctionnement.*` | Page explicative |

Les modules « purs » ne dépendent pas de Three.js : ils sont testés sous Node et réutilisés par l'export
et par les outils.

## Développement

```bash
npm install
npm run dev                      # serveur de développement Vite
npm test                         # tests unitaires (node --test)
npm run collide -- morceau.mid   # vérifie qu'aucune pièce ni bille ne se traverse
npm run bench -- morceau.mid     # temps de construction et coût par image
npm run build && npm run smoke   # build, puis chargement dans Chromium
```

`tools/shot.mjs` produit des captures du build à un instant donné (Playwright requis). L'aperçu ci-dessus
est le plan du réalisateur à 2 min 22 s de la démo, en qualité haute.

Le moteur de rendu est WebGPU par défaut, WebGL 2 si la machine ne le permet pas (même rendu : matériaux
et effets sont écrits une seule fois, en nœuds TSL). Ajouter `?webgl` à l'adresse force le moteur WebGL 2,
et `?raw` un rendu sans post-traitement. Le panneau *Réglages* affiche le moteur utilisé et le temps de rendu
par image.

**Déploiement** : à chaque push sur la branche par défaut, `.github/workflows/deploy.yml` lance les
tests et `collide`, construit le site et le publie sur GitHub Pages. Le test de fumée n'y tourne pas
(trop lent sans GPU) : il faut le lancer à la main avant de pousser.

## Licences des ressources

- Banque de sons `public/soundfonts/MuseScore_General.sf3` : MuseScore General, dérivée de *Fluid (R3)
  General MIDI* de Frank Wen, licence MIT (voir `public/soundfonts/LICENSE.md`).
- Lecteur SoundFont : SpessaSynth, licence Apache-2.0.
- Modèle de transcription `public/models/basic-pitch/` : Basic Pitch (Spotify), licence Apache-2.0.
- `src/vendor/three-advanced-techniques/` : modules de rendu copiés du projet de Marco Fugaro, licence
  MIT (voir le dossier).
