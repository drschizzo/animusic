# Animusic — prototype

![Aperçu](docs/apercu.png)

Une application web qui lit un fichier MIDI et le fait jouer, en 3D, par une machine : des billes
lancées vers des lames, des cloches, des cordes, des touches ou des peaux, et acheminées vers chaque
instrument par un réseau de tapis roulants, depuis deux salles des machines (machine à vapeur,
calibreuses, cabines de peinture). La scène change d'un morceau à l'autre : sept plans (arène,
ziggourat, canyon, spirale, deux collines, proue, vague) placent les instruments autrement, et le
morceau choisit le sien, toujours le même ; le réglage **Disposition** permet d'en imposer un. Les
instruments bas sont joués de près, par leurs buses ; ceux qui sont perchés le sont de loin, par
des lanceurs plantés au sol (un par note, aligné sur sa cible). Toute bille est tirée par une bouffée d'air : les compresseurs des salles des
machines remplissent un collecteur le long du mur du fond, d'où une conduite par instrument
file au-dessus de la scène jusqu'à sa cuve ; à chaque tir, le manomètre baisse et une onde
descend la conduite. La conception d'ensemble est décrite dans [docs/machine.md](docs/machine.md). Chaque mouvement est calculé à partir de la partition, si
bien que chaque impact tombe exactement sur sa note. Une caméra automatique filme l'ensemble.

Le projet s'inspire des films d'*Animusic* (*Pipe Dream*). C'est un prototype personnel.

**En ligne : https://drschizzo.github.io/animusic/** — la page
[*Comment ça marche*](https://drschizzo.github.io/animusic/fonctionnement.html), accessible depuis
l'application (bouton **?**), explique le fonctionnement avec des schémas interactifs.

## Utilisation

- Au démarrage, l'accueil propose onze classiques, l'ambiance et l'organisation des instruments (machine
  unique, ou orchestre et sa disposition), puis **Jouer**. **Morceaux** redonne la liste et permet d'ouvrir un ou
  plusieurs fichiers `.mid` (ou de les glisser sur la page) ; plusieurs fichiers forment une playlist.
- **Pistes et instruments** : chaque piste reçoit automatiquement un instrument, qu'on peut changer. Une
  piste peut aussi être *Masquée* ou en *Son seul* (entendue, sans instrument à l'écran) ; c'est le
  réglage par défaut des pistes presque inaudibles.
- **Caméra** : *Réalisateur* (plans choisis automatiquement), *Bille* (à bord d’une bille qui va d’instrument en instrument, sans coupe ; la lecture saute à son départ si elle ne roule pas encore), *Orbite* ou *Libre* (à la première personne, comme dans un jeu : ZQSD en AZERTY, WASD en QWERTY, la souris pour regarder, R et C pour monter et descendre, Maj pour aller plus vite, molette pour avancer ; Échap rend la souris, on regarde alors en glissant). Un clic sur la scène met en pause ou relance ; la faire glisser ou zoomer passe en vue libre.
- **Éditeur** (crayon, ou touche `E`) : déplacer, tourner et élever les instruments de l'orchestre, ou les changer de place dans la
  machine ; tirer un trajet de billes pour le faire passer ailleurs, choisir ses obstacles ou la hauteur du grand saut ; doubler,
  séparer ou retirer un instrument, en ajouter un et choisir les pistes qu'il joue ; modifier leurs notes dans une grille, ou garder et effacer un passage entier
  (bouton « Passage »). Les trajets se recalculent quand on s'arrête,
  sans bloquer l'image. `Cmd+Z` annule ; tout est gardé dans le navigateur, morceau par morceau, et le MIDI s'exporte.
- **Réglages** : qualité d'image (la résolution de calcul seule : « haute » d’origine, « maximale » pour un export ou une machine rapide), sons SoundFont ou synthèse, mix équilibré, retard de l'image (pour
  un casque Bluetooth), export vidéo (MP4 ou WebM) et export glTF pour Blender.

### Scène Blender

L'export glTF (`.glb`) contient la géométrie, les matériaux, toutes les billes et tous les mouvements,
lisibles par n'importe quel logiciel 3D. Il porte aussi une description de ce que le glTF ne sait pas
animer (lumières, lueurs, optique de la caméra, exposition, brume). Pour en faire une scène Blender
complète (lumières, poursuites à gobo en Cycles, lueurs animées, brume et halo au compositeur,
profondeur de champ), avec Blender 4.4 ou plus récent :

```bash
npm run blend -- morceau.glb [morceau.blend] [--cycles] [--audio musique.wav]
```

Blender est cherché dans `$BLENDER`, puis dans `/Applications`. Le script
(`tools/blender/animusic.py`) peut aussi se lancer depuis l'éditeur de texte de Blender.

L'import d'enregistrements audio (mp3, wav…) existe dans le code mais est désactivé (`AUDIO_IMPORT` dans
`src/main.js`) : la transcription est trop lente et pas encore assez fiable.

## Principe

Rien n'est simulé. Comme la partition est connue d'avance, tout est calculé au chargement : pour chaque
note, l'instant et la vitesse du tir, la trajectoire de la bille, son trajet sur les tapis, la course
des pièces mobiles et les plans de la caméra. À chaque image, la scène est posée dans l'état qui
correspond à l'instant lu sur l'horloge audio. On peut donc sauter n'importe où dans le morceau,
l'exporter image par image ou le rejouer à l'identique.

Les grandes étapes :

1. **Lecture** du fichier MIDI : pistes, notes, programme General MIDI (`src/core/midi.js`).
2. **Répartition** : chaque piste devient un instrument selon son programme et ses notes (graves,
   tenues, accords…), puis les instruments sont placés sur des estrades (`src/core/arranger.js`), selon le plan du morceau (`src/core/stagePlans.js`).
3. **Chorégraphie** : les mouvements de chaque instrument et de chaque bille, calculés en fonction du
   temps, sans Three.js (`src/models/`).
4. **Mise en scène** : sections du morceau et éclairage (`src/core/sections.js`), scénario de couleurs
   (`src/core/colorScript.js` : un passage qui revient retrouve sa couleur, la plus vive est gardée
   pour le sommet), voix des pistes (`src/core/voices.js` : rails et billes en attente restent
   sourds tant que leur piste se tait), conduite lumière
   (`src/core/show.js` : allumage de la salle avant la première note, montées et coups de lumière
   sur les sections les plus intenses, extinction après la dernière note), plans de caméra
   (`src/core/director.js`).
5. **Rendu** avec Three.js (WebGPURenderer : WebGPU, ou WebGL 2 en secours, avec les mêmes matériaux
   et effets en nœuds TSL), et **son** avec un lecteur SoundFont (SpessaSynth, banque
   *MuseScore General*) piloté par l'horloge de Tone.js.

## Organisation du code

| Dossier | Rôle |
|---|---|
| `src/main.js` | Chargement d'un morceau, file de construction, lecture, boucle de rendu |
| `src/core/` | Lecture MIDI, registre des instruments (`instruments.js`), arrangement et placement, structure du morceau, plans de caméra (pur) |
| `src/models/` | Mouvements de chaque instrument et des billes : tirs, rangées de buses, machines, réseau de tapis, passes (pur) |
| `src/views/` | Construction Three.js de chaque instrument (`instrumentViews.js` : la vue de chaque genre) et des machines |
| `src/stage/` | Scène (`scene.js`), décor, fusion des pièces (`freeze.js`), export glTF et sa description pour Blender |
| `src/render/` | Moteur de rendu (WebGPU ou WebGL 2), matériaux et effets en nœuds TSL, `vendor/` |
| `src/audio/` | Horloge, lecteur SoundFont, synthèse de secours |
| `src/ui/` | Habillage, réglages mémorisés, playlist, vidéo et glTF, qualité, outils de mesure (développement) |
| `src/transcription/` | Import audio (désactivé) |
| `fonctionnement.html`, `src/fonctionnement.*` | Page explicative |

Les retouches de l'éditeur (`src/core/edits.js`, `src/core/trackEdits.js`) sont de simples données, que l'arrangeur reçoit avec le
morceau ; `src/ui/editor.js` les fabrique, `src/stage/editPose.js` les montre avant que les trajets soient refaits.
`EDITS=1 node tools/collide.mjs …` contrôle une scène retouchée au hasard (graine 1).

Les modules purs (`core/`, `models/`) ne dépendent ni de Three.js ni d'une couche d'affichage
(vérifié par `test/architecture.test.js`) : ils sont testés sous Node et réutilisés par l'export et par
les outils.

Ajouter un genre d'instrument : l'inscrire dans `src/core/instruments.js` (nom, voix de synthèse, état
pour les outils), lui donner une fabrique et une place dans `src/core/arranger.js`, ses mouvements dans
`src/models/` et sa vue dans `src/views/` (inscrite dans `instrumentViews.js`, en général dérivée de
`InstrumentView`).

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

Le coût d'une image tient surtout au nombre d'appels de rendu (chaque objet, à chaque passe : image,
ombres, sonde de reflets). Les pièces de même apparence sont donc fusionnées pour tout le plateau
(`src/stage/freeze.js`), et leurs sommets en double soudés (`src/views/weld.js`). En développement, la console donne les mesures (lecture en pause, son coupé) :
`await animusic.measure()` (appels de rendu, temps processeur et intervalle entre images, sur un plan
large fixe) et `await animusic.drawsByOwner()` (appels d'une image, par instrument et par passe). Mesurer
la fenêtre visible : un onglet en arrière-plan est bridé.

**Déploiement** : à chaque push sur la branche par défaut, `.github/workflows/deploy.yml` lance les
tests et `collide`, construit le site et le publie sur GitHub Pages. Le test de fumée n'y tourne pas
(trop lent sans GPU) : il faut le lancer à la main avant de pousser.

## Licence

Le code du projet est distribué sous licence MIT (voir `LICENSE`). Les ressources tierces gardent leur
propre licence, détaillée ci-dessous.

## Licences des ressources

- Banque de sons `public/soundfonts/MuseScore_General.sf3` : MuseScore General, dérivée de *Fluid (R3)
  General MIDI* de Frank Wen, licence MIT (voir `public/soundfonts/LICENSE.md`).
- Lecteur SoundFont : SpessaSynth, licence Apache-2.0.
- Modèle de transcription `public/models/basic-pitch/` : Basic Pitch (Spotify), licence Apache-2.0.
- `src/render/vendor/three-advanced-techniques/` : modules de rendu copiés du projet de Marco Fugaro, licence
  MIT (voir le dossier).
