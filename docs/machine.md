# La machine : conception d'ensemble

Ce document fixe ce que la machine *fait*, avant ce à quoi elle ressemble. Règle de base :
**chaque pièce visible a une fonction, et chaque fonction n'est assurée que par une seule
pièce.** Une pièce sans fonction lisible (un engrenage qui tourne « en rythme », un tuyau qui
commence au milieu d'un mur) affaiblit la machine au lieu de l'enrichir. Inversement, deux
mécanismes qui font la même chose (une buse *et* un tube qui tirent sur la même corde) font
douter de l'utilité de l'un des deux.

> **Depuis décembre 2026, plus de grand marimba au centre.** Là où ce document parle de « la couronne
> autour du marimba », du « fer à cheval » ou de la tourelle, il décrit l'ancienne scène, qu'on ne
> retrouve que si l'on donne à la main le rôle « Grande tourelle » à une piste. Les instruments sont
> désormais placés par l'un des sept plans de `src/core/stagePlans.js`, choisi par le morceau ; ceux
> perchés à plus de 1,2 m sont joués de loin. Les règles sur les circuits (billes, air, mouvement)
> restent valables.

## 1. Trois circuits, et un seul

La machine fait circuler trois choses. Tout ce qu'on voit appartient à l'un de ces circuits.

```
                 ┌──────────────── MUR MACHINE (derrière le fer à cheval) ─────────────────┐
                 │   collecteur d'AIR (grosse conduite)  ◄── compresseurs ◄── vapeur       │
                 └────┬────────────────────┬────────────────────┬─────────────────────┘
                      │ descente           │                    │   (une par zone)
                      ▼                    ▼                    ▼
                 cuve de jardin       cuve du centre       cuve de cour   (au pied du mur)
                      └── rainures sous le plancher ──► soupapes + manomètre ──► TIRS
   SALLE DES                                                             │
   MACHINES                                                              │
   (vapeur)  ──► arbres ──► tapis (BILLES) ──► élévateur ou batterie ────┘
      ▲                                                                  │ frappe
      └──── bac de décapage ◄── tapis de retour ◄── collecteur ◄── cornets
```

1. **Les billes (la matière).** Elles naissent brutes au dépôt (salle des machines), passent
   à la calibreuse et à la cabine de peinture (couleur de la piste), voyagent sur les tapis,
   sont tirées, frappent, tombent dans un cornet, rentrent par le tapis de retour, sont
   décapées et reviennent dans la réserve. *Ce circuit existe déjà et il est juste.*
2. **L'air comprimé (l'énergie du tir).** Toute bille est tirée par une bouffée d'air. L'air
   vient des compresseurs entraînés par les machines à vapeur, remplit un gros collecteur le
   long du mur du fond, descend dans trois cuves de zone au pied du mur, file sous le plancher
   jusqu'au bloc de soupapes de chaque instrument, et chaque tir en consomme un peu. *Aujourd'hui, seule la tourelle du marimba « puise
   dans le réservoir d'air » ; le reste n'a pas de source d'énergie visible.*
3. **Le mouvement (la mécanique).** Les machines à vapeur font tourner des arbres ; les arbres,
   par courroies et engrenages, entraînent ce qui bouge en continu : tapis, vis d'Archimède des
   élévateurs, compresseurs. *Un engrenage n'existe que là où un arbre entraîne quelque chose.*

Ce que le spectateur doit pouvoir suivre, d'un plan à l'autre, c'est **une bille** (d'où elle
vient, où elle va) et **une note** (quelle bouffée d'air l'a lancée).

## 2. Ce que ça change pour chaque idée déjà en place

### Les tubes qui tirent de loin : un seul mode de jeu par instrument

Le reproche : l'instrument a déjà ses buses, les tubes du champ font la même chose. Réponse :
**un instrument est joué soit de près (buses), soit de loin (batterie), jamais les deux.**

- **Premier rang** (près du marimba) : joué de près, par sa rampe de buses, comme aujourd'hui.
- **Rangs du fond** : *trop loin et trop haut pour leurs propres buses* — ils n'en ont plus. Pas
  de rampe, pas d'élévateur d'alimentation : seulement les cibles, les cornets et le collecteur.
  Ils sont joués **par-dessus le premier rang** par une **batterie de tubes posée au sol devant
  le premier rang**, dans la couronne autour du marimba.
- **Une batterie = un tube par note**, alignés comme les cibles qu'ils visent : le tube n° 5
  tire toujours sur la corde n° 5 (comme chaque tuyau d'orgue a sa note). On voit donc la
  correspondance : la batterie est une image « au sol » de l'instrument, et les lobs partent
  en plans parallèles, sans se croiser. Chaque tube a les mêmes contraintes de cadence que la
  buse qu'il remplace, si bien que toutes les notes doivent rester jouables. Point à vérifier
  à la réalisation : que chaque cible soit atteignable par-dessus le premier rang ; sinon,
  l'instrument garde ses buses (et n'a pas de batterie).
- **La batterie est alimentée par le tapis** de l'instrument : la ligne du réseau aboutit
  sous la batterie (et non plus sous l'estrade). Le circuit des billes reste fermé : dépôt →
  tapis → batterie → lob → cible → cornet → collecteur → tapis de retour.
- Elle sort du sol **avec son instrument** (même entrée en scène), pas section par section.
- Toute la couronne autour du marimba devient une **forêt de tubes** — 40 à 80 tubes selon le
  morceau — dont les lobs passent au-dessus du premier rang : c'est l'image de *Pipe Dream*.
- **Pas de mur** : alignés au sol sur leurs propres tiges, 50 tubes à 17 cm d'écart faisaient
  une palissade. Les tubes sont groupés en **gerbes** de 3 à 5 : un mât planté dans le
  plancher, un nœud en tambour, et de là une tige courbe par tube, qui s'écarte puis se
  redresse sous sa rotule. Dans une gerbe, les tubes sont en quinconce (le fond plus haut que
  le devant, ses lobs passent au-dessus), et la ligne des mâts ondule. Un tube que sa place
  prévue empêche d'atteindre sa cible passe de l'autre côté du mât, ou droit au-dessus.
- **Passerelle suspendue** : une batterie sur trois est une poutre en treillis pendue au gril, à 4–5 m, parallèle à la rangée.
  Sous elle, dans l'axe de chaque cible, un tube pend au bout d'une tige dont la longueur
  ondule (un mobile, pas une rangée) ; la tige descend derrière la rotule, un bras coudé l'y
  relie, si bien que le fût peut viser haut. Une colonne de service, à un bout, descend au
  plancher : le tapis et la conduite d'air y arrivent, c'est la seule emprise au sol. Les
  suspentes évitent le pont des projecteurs et les conduites d'air ; les branches d'air
  passent au-dessus de la poutre, leurs descentes à l'écart.
- **Tourelles à barillet** : les cibles groupées par voisines (10, sinon 7, sinon 5), une
  tourelle par groupe, plantée devant lui ; elle vise chaque note tour à tour (cap sur une
  platine tournante, site sur une fourche) et tire par un fût unique ; derrière, le barillet
  de six chambres tourne d'un cran à chaque coup. Le temps de se retourner dépend de l'angle
  (une corde voisine : presque rien). Une tourelle ne tire qu'une bille à la fois : refusée
  si plus de 3 % des notes de son groupe tombent ensemble (accords), un autre mécanisme
  prend alors la batterie.
- **Tremplins** (`rampGeometry.js`) : un ascenseur de verre monte les billes à 3,6–4,8 m, en
  haut d'un rail de distribution qui longe la rangée, derrière ses pistes. Sous chaque cible,
  une aiguille s'ouvre au passage de sa bille et la lâche dans sa piste : virage à plat, palier,
  bosse, descente à 60°, puis remontée en tremplin vers la cible, où une molette pinceuse lui
  donne sa vitesse de tir. Les pistes sont de deux fils sous la bille, coupés là où passe une
  autre bille (aux aiguillages) ; une quille, sous les points bas, les porte sur trois poteaux.
  Les lèvres ondulent en hauteur et un peu en plan. Toutes les billes partagent l'ascenseur et
  le rail, à la même vitesse : une bille qui suivrait la précédente de trop près n'est pas
  tirée (au plus 3 % des notes, sinon un autre mécanisme). La bille est visible tout du long :
  le trajet de sa station a un horaire (lente dans l'ascenseur, accélérée par la chute).
  Le tremplin ne tient que devant une rangée dégagée (ses lèvres sont à 1–3 m) : basses de la
  démo et d'Africa, par exemple.
- **Relais en vol** (`relay.js`) : les cibles groupées par voisines (8, sinon 6, sinon 4) ;
  pour chaque groupe, un lustre pend au bras d'une potence, son moyeu à 3,8–5 m, et de lui une
  palette par cible, en couronne face à la rangée, à des hauteurs qui ondulent. Devant le
  lustre, une tourelle à barillet tire chaque bille presque à la verticale vers sa palette, qui
  la renvoie (choc élastique : même vitesse, loi de la réflexion) vers sa cible ; le liseré de
  la palette s'allume au choc. Un seul relais par trajectoire. La montée et le lob évitent
  toutes les autres pièces (rayons, tiges, palettes) des lustres de la batterie. Mêmes règles
  de cadence que le barillet.

  Les mécanismes tournent d'une batterie à l'autre (tremplin, passerelle, relais, barillet, gerbes),
  ceux que le morceau n'a pas encore d'abord ; les autres en repli.
- **Les canons « voisins » disparaissent** : ils font aussi double emploi avec les buses.

### Les engrenages et cadrans : peu, et branchés sur quelque chose

On retire la bande de mécanismes posée sur les faces des estrades. À la place, sur chaque
instrument, **trois organes et pas plus**, chacun relié à ce qu'il sert :

- **Le bloc de soupapes et son manomètre**, contre l'estrade, au bout de la rainure d'air qui
  vient de la cuve de zone : une petite soupape claque à chaque tir, l'aiguille baisse d'un cran
  (l'air consommé) et remonte quand l'onde arrive. Les notes rapides la font chuter ; un silence
  la laisse remonter. C'est le lien visible entre l'air et la bille.
- **Le moteur de l'élévateur** au pied de la vis d'Archimède : un engrenage conique entraîné
  par un petit arbre, qui tourne seulement quand l'élévateur monte des billes.

### Les tuyaux du mur : un réseau qui a deux bouts

On retire les conduites tracées au hasard. Le mur porte **le réseau d'air**, et rien d'autre :

- deux **colonnes montantes**, depuis les compresseurs des salles des machines, de chaque côté ;
- un **collecteur** horizontal (grosse conduite, avec brides et purges) qui court le long du
  mur et rejoint les deux colonnes ;
- **trois descentes**, une par zone (jardin, centre, cour), chacune avec sa vanne, dans une
  grosse cuve à manomètre posée au pied du mur, derrière le bord du plateau. De chaque cuve,
  une **rainure vitrée** bordée de laiton file au ras du plancher jusqu'à chaque instrument de
  sa zone. À chaque tir, une lueur de la couleur de l'instrument file dans la rainure, de la
  cuve vers l'instrument, et une onde descend du collecteur dans la cuve. (Jusqu'au 05/12/2026,
  chaque instrument avait sa cuve et sa branche suspendue au gril : trop de colonnes, et autant
  d'obstacles pour le placement.)
- Les colonnes de verre du milieu deviennent inutiles (l'onde dans chaque descente joue leur
  rôle, et au bon endroit) : on les retire.


## 3. La densité

Ce qui fait encore « vide », et la réponse :

| Vide | Réponse |
|---|---|
| Le mur du fond est à 5 m du bord de la scène, lui-même à 2 m du dernier gradin | **Mur machine** juste derrière le dernier gradin (1 m), qui porte le réseau d'air ; la conque recule derrière lui ou disparaît |
| Allées entre gradins (1 m) et entre estrades (0,8 m) vides au-dessus du sol | Les descentes d'air et leurs potences passent au-dessus ; les tapis restent au sol |
| Marge de 2,2 m autour du dernier gradin (pour les tapis qui servaient les estrades du fond par l'arrière) | Les rangs du fond étant servis par leur batterie, plus besoin de tourner autour : marge réduite à ~0,8 m |
| Couronne autour du marimba presque vide | Forêt de batteries |
| Salles des machines isolées devant les ailes | Rapprochées, adossées aux ailes ; leurs compresseurs et colonnes montantes les relient au mur |

## 4. Réalisation

Les quatre étapes sont en place :

1. **Batteries** (`src/models/passes.js`, `src/views/passesView.js`) : un instrument est « au
   fond » s'il a un gradin occupé devant lui. Sa batterie est cherchée sur une ligne parallèle à
   sa rangée, du plus loin (lobs les plus longs) au plus près ; s'il n'y en a pas où toutes les
   cibles sont atteignables, il garde ses buses. Les tubes montent du grave à l'aigu.
2. **Réseau d'air** (`src/models/air.js`, `src/views/airView.js`) : écart avec le plan, les
   trois cuves de zone au pied du mur, hors du plateau (une descente chacune, décalée si une
   trajectoire la frôle) ; chaque consommateur va à la cuve la plus proche en angle, par une
   rainure droite au ras du plancher. Seuls les blocs de soupapes, contre les estrades, sont des
   obstacles au sol (le réseau de tapis les contourne).
3. **Resserrage** (`src/core/arranger.js`, `src/models/choreography.js`) : mur à 1 m du bord
   de la scène, arc de lames de 5 m de rayon au moins (au lieu de 6 : tout le fer à cheval se
   rapproche), allées de 0,45 m, écarts de 0,3 m, débord d'estrade de 0,3 m, couronne de
   1,5 m (les tubes des batteries ne se plantent jamais sur la gouttière du marimba) ; le collecteur passe 0,5 m au-dessus du plus haut instrument. Le tracé du réseau a droit à 4 s pour que toutes les lignes arrivent (au chargement suivant du même morceau, l’essai gagnant est rejoué d’abord). Une estrade cernée par d’autres gradins voit son tour élargi jusqu’à un bord libre : sa ligne y plonge et la bille file à couvert sous l’estrade voisine.
4. **Élévateurs** (`src/views/circuitView.js`, `riserDuty` dans `src/models/trunks.js`) : vis,
   roues et couronne du moteur ne tournent que pendant qu'une bille passe dans la machine.

### Chargement

- Les essais de tracé du réseau de tapis tournent en parallèle (`src/core/trunkPool.js`, jusqu'à 8
  fils) ; le gagnant est le premier rang qui fait arriver toutes les lignes, donc toujours le même.
- La clé d'un programme de rendu comprend la liste des attributs et la réception des ombres : on retire
  les `uv` que personne ne lit et toute pièce opaque reçoit les ombres (`src/stage/freeze.js`), ce qui
  fusionne plus de pièces ; les ombres des matières opaques partagent un programme (`plainShadows`).
- À l'accueil, le morceau coché est composé et monté d'avance (`src/ui/preparation.js`) ; un autre choix
  abandonne la construction en cours (`check()` entre deux tranches), qui rend la place avant la suivante.
- Les pipelines compilés survivent au changement de morceau (`keepPrograms`).
- Les grosses géométries sont soudées par des fils de calcul (`src/views/weldWorker.js`).
- Les repères `performance.mark('charge:…')` donnent la durée de chaque étape.

### Choix du sujet et variété des plans

Le code est dans `src/core/director.js` ; les plans qui collent au geste, dans `src/core/shots.js`.

- **Écoute** (`src/core/listen.js`) : avant tout, on cherche ce que l'oreille distingue. Chaque note
  reçoit `heard` (0..1) : sa sonie, contre celles qui sonnent dans le même registre ; la voix du dessus
  passe devant, la batterie lasse vite. La grille des temps du fichier (`meter`) ne sert que si le
  morceau la suit. L'intensité est le rang de l'instant dans le morceau.
- **Sujet** : la présence à l'oreille (`audible`) et le volume (`loudness`), corrigés par le temps
  d'écran déjà reçu et la lassitude. On ne coupe pas vers un instrument qui se tait, et une première
  note inaudible n'est pas une entrée. Une voix discrète mais audible a son plan après une minute
  hors champ (`missed`).
- **Rythme** : un plan dure `maxShot` s dans les passages calmes, `minShot` au plus fort ; il finit sur
  l'accent le plus marqué du voisinage, premier temps de mesure d'abord (`bestAccent`). Calme, on
  glisse volontiers ; intense, on coupe. Le mouvement avance avec la musique (`swellAt`).
- **Grosseurs** (`size`) : du large au serré. Un instrument pas vu en entier depuis `wholeEvery` s l'est
  d'abord ; les plans suivants se resserrent sur la zone jouée, sans jamais descendre sous `part` de sa
  largeur. Le cadre penche vers les frappes audibles (`lean`), à peine dans un plan entier.
- **Opérateur** (`operate`) : temps de retard, tolérance au milieu de l'image, puis correction amortie
  d'un seul geste, sans filer ; il anticipe une bille dont il connaît le parcours. Par-dessus, un corps :
  respiration, changements d'appui, tremblement à l'échelle de la focale (`handheld`).
- **Échelles** : du gros plan au téléobjectif (`detail`, là où les billes frappent, la visée suit la
  mélodie) au plan au ras de l'estrade (`hero`, grand-angle). Pas deux fois de suite le même type.
  Le gros plan est réservé aux solos et aux moments forts (`detailHeat`), jamais à moins de 2,5 m de
  large ; il faut que l'instrument joue dès la coupe et sans trou (`strikeSpot`), et on se place du côté
  où ses propres tuyaux le masquent le moins (`veil`).
- **Vue dégagée** (`clearAngle`) : l'angle le plus proche de celui voulu où rien ne cache le centre du
  sujet, puis ses bords ; si aucun n'est parfait, le moins gêné.
- **Plans d'ensemble** : six places à tour de rôle (`WIDES`) : balcon, parterre, cintres, côté, et le
  quartier de la scène où ça joue le plus fort (deux fois sur six).
- **Rendez-vous** (`nextShow`) : on coupe juste avant qu'un spectacle de billes commence (gong),
  le moins montré d'abord, à `showGap` s au moins d'intervalle ; le même parcours ne
  revient pas avant `rideRest` s.
- **Bille suivie jusqu'à sa note** (`flightsOf`, `planFlight`, `flightPose`) : le plan se construit à
  rebours, depuis une note jouée par une bille lancée à plus de 3 m. On choisit la note qu'on entend le
  mieux, sur un accent, après un silence, avec peu d'autres billes en l'air. Le plan s'ouvre
  `flightLead` s avant le départ, le cadre s'élargit pour que l'instrument y entre avant l'impact, et on
  reste au moins `flightHold` s sur lui. Les échanges et les voies, dont les billes ne jouent que bien
  plus tard, ne sont plus suivis : ce sont de brefs plans de décor. Au-dessus de la batterie, trop de
  billes pareilles se croisent : on ne les suit pas non plus.

### Raccords

Aucune pièce ne doit finir dans le vide :
- la rainure d'un instrument finit au pied de son bloc de soupapes, plaqué contre la face réelle
  de l'estrade tournée vers la cuve ; une courte colonne monte du plancher au bloc ;
- celle d'une batterie finit sous un piquage qui monte à la rampe d'air au pied de ses mâts ;
- celle du marimba passe sous le plateau de la tourelle jusqu'au moyeu central, d'où un rayon
  va au pied de chaque canon ;
- les compresseurs soufflent par le flanc de leur culasse, et les conduites suspendues sont
  accrochées aux perches du gril, à leur croisement.

### Arrivée des billes à l'estrade : rigoles vitrées

Une fois les tapis posés, chaque ligne arrivée au pied de son estrade reçoit une **colonne de
montée** (`climbOf`, `channelOf` dans trunks.js, dessin dans `buildChannel` de trunksView.js) :
- une colonne de verre à vis d'Archimède, plaquée contre une face de l'estrade par des colliers
  (à 6 cm de la face), là où il reste de la place entre les tapis ; quand un faisceau de tapis
  longe la face, la colonne se dresse près du bout du tapis, sur trois jambes de force, et son
  tube du haut enjambe les tapis voisins (seulement si l'estrade est assez haute) ;
- du bord du capot ouvert au bout du tapis (le verre ne recouvre pas le tapis) au pied de la
  colonne, une **rigole vitrée** au sol, posée sur des selles, tracée sur la grille entre les autres lignes (4 m au plus,
  `channelMax`) ;
- en haut, la bille entre dans l'estrade par une bague de laiton dans la face, 7 cm sous le
  plateau, et file tout droit à couvert jusqu'au pied de la colonne de sa rangée (ou jusqu'à
  sa réserve, où elle tombe par le haut). L'emprise du modèle déborde parfois l'estrade : la
  scène passe les volumes réels des estrades à la vue, qui coupe le verre à la vraie face et
  cache la bille dès qu'elle y entre (`inEstrade`). Une réserve à moins de 0,8 m du bord est
  servie par un tube au-dessus du plateau (un tube plus long croisait les pièces et les
  trajectoires de l'instrument).

La bille est visible du tapis jusqu'à l'entrée dans l'estrade ; la vis ne tourne qu'à son
passage (`channelDuty`). Une ligne sans place pour sa colonne plonge encore dans le plancher
par une goulotte au bout du tapis. Mesure (lignes arrivées, rigoles, longueurs au sol) : voir
les contrôles de `tools/collide.mjs` (rigoles contre instruments et contre le réseau).

### Ponts en dos d'âne

Quand une ligne ne peut arriver qu'en coupant une autre, elle la franchit par un pont : le
tracé (`route`, `bridgeAt`) accepte d'enjamber 1 à 3 cases de tapis, avec 5 cases libres de
rampe de chaque côté, au prix de 40 cases de détour (`bridgeCost`) ; le tapis monte de 34 cm
(`bridgeRise`), le bâti suit, des chevalets le portent sur les rampes, jamais posés sur la
ligne franchie. Un bout de tapis, une boîte de renvoi ou un pont ne se pose pas sur un pont.

### Gradins superposés

Derrière un gradin occupé, l'estrade avance de 45 % de la profondeur de celui-ci : un massif
à l'arrière, posé au sol (il cache les colonnes du réseau), et le devant du plateau en
console au-dessus de l'arrière du gradin de devant. La console ne passe qu'au-dessus du
plancher vide derrière les instruments qu'elle surplombe (l'estrade recule d'autant s'il le
faut) : le plateau descend alors aux deux tiers de leur hauteur, juste assez pour que les
lobs des batteries passent encore par-dessus le premier rang (environ 2,5 m au lieu de 5). Deux niveaux. Les batteries qui jouent le gradin haut sont en
quinconce : chaque tube reste dans l'axe de sa cible, mais peut avancer ou reculer d'un pas.

### Variété des instruments

- Cordes (basses et cordes pincées confondues) : harpe, éventail (cordes convergeant vers le
  haut depuis un chevalet sous la frappe), lyre (la plus grave au milieu). Cordes debout :
  la frappe est commune, mais chaque corde est placée pour être frappée vers 40 % de sa
  longueur (`STRIKE_AT`) : leurs pieds suivent en biais une table d'harmonie, comme sur une
  harpe, au lieu de partir tous du chevalet bas (frappées tout en bas, elles semblaient
  touchées par en dessous). Leurs buses tirent en cloche : la palette de renvoi est à ~40 cm
  sous la frappe et ~80 cm devant, la bille remonte en arc et retombe sur la corde ; tirée
  presque à plat depuis la hauteur de la frappe, la palette masquait le point d'impact.
- Claviers : piano à queue (cornets en deux rangées) ou piano droit (caisse haute, cadre doré,
  et un bac commun où les billes tombent avant de filer par le trou de leur touche).

### Des formes qui se tiennent

- **Étagement des tailles** (`sizeSpread` dans `util.js`) : avec deux ou trois notes, les tailles
  restent voisines ; l'écart complet n'apparaît qu'à partir de neuf voix.
- **Cadres** : la console d'une harpe et la crête d'un orgue suivent une courbe lissée sans
  dépassement (`smoothLine`, `harpFrame`, `pipeCrest`), au-dessus de toutes les têtes. Les
  cadres des cordes ne sont pas des tubes mais des lames moulurées à filets dorés, terminées en
  volute, sur des colonnes cannelées (`luthier.js`).

### Grand huit du marimba

`coaster.js`, dessiné par `ballsView.js`. Le retour des billes, de chaque côté de l'arc :
gouttière → **vasque à vortex** (`vortex.js` : la paroi est la courbe du centre de la bille,
décalée de son rayon) → **colonne de verre soufflée** par une turbine → crête à 3 m →
**descente sur rails** → **looping** → chargeur de la tourelle.
- Sur les rails, la vitesse vient de la hauteur perdue ; en haut du looping, la bille va assez
  vite pour rester plaquée (vérifié par un test).
- Les billes ne se chevauchent pas : le rebond de chacune, de la lame à la gouttière, dure ce
  qu'il faut pour tomber dans un créneau libre. Dès qu'un côté est à moitié plein pendant trois
  secondes, le morceau entier passe à la cadence rapide (`COASTER_FAST`) : c'est le cas courant. Dans les passages saturés, la vasque peut encore être trop pleine.
- Le réseau de tapis ne monte ni pont ni machine sous les lames et la voie (`grid.low`).

### Parcours de retour des instruments

`ride.js` : derrière chaque rangée, la bille qui a joué est soufflée en haut d'une colonne de verre
puis dévale une voie à sa taille : slaloms, ricochets sur des tambours, sauts, vrilles, un looping au plus,
vasques en escalier (`RIDES`), choisis selon la largeur libre et le morceau. La batterie a son grand huit (`planKitRide`), les cordes frottées une
couronne enroulée autour de leur cage (`planCrown`). La peinture est la couleur de la piste.

### Batterie : bouquet et collerette

Rien ne passe devant ni autour du kit : tout vient de derrière et repart au ras du plancher.

- **Bouquet** (`plantJets` dans `drums.js`) : à la place du batteur, un sommier d'érable d'où sortent
  des trompes de laiton, une par élément, rangées comme leurs cibles (deux jets ne se croisent jamais).
  Chaque bille part environ une seconde avant sa note, passe en cloche au-dessus du kit et tombe de haut
  sur la peau. La vitesse horizontale (`JETS`) fixe l'écart le plus court entre deux notes.
- **Grosse caisse** : une trompe courte devant elle, presque à l'horizontale. Sa bille et celle du bloc
  tombent dans une cuvette du plancher.
- **Collerette** (`kitLane.js`) : les autres billes rebondissent dans un cornet posé au-dessus d'une
  voie de rails, qui fait le tour du kit et rentre dans le sommier. Toutes y roulent à la même vitesse :
  chaque cornet garde sa bille jusqu'au prochain créneau libre, et deux billes ne se touchent jamais.

### Billotes

Réglage « Billes » (chrome par défaut) : toutes les billes de la machine deviennent de petites créatures un peu nigaudes. Trajectoires et instants de frappe sont ceux des billes de chrome.

- **Humeur** (`models/creature.js`, pur) : lue dans la chorégraphie, elle voit venir sa note, ferme
  les yeux au choc, puis réagit. Un même instant donne toujours la même mine.
- **Troupe** (`TROUPE`, `castOf`) : huit personnages, chacun sa coiffure, sa tête, sa carrure et son jeu
  (`PLAY`). L'identité tient à la note : une billote garde le sien du tapis au cornet.

  | Personnage | Allure | Jeu |
  | --- | --- | --- |
  | nigaud | trois cheveux, yeux inégaux, deux dents | mouline des bras, finit sonné |
  | trouillard | cheveux dressés, petites pupilles, sourcils inquiets | tremble, se cache les yeux, risque un œil après |
  | casse-cou | crête, bande de course, une dent | fonce bras levés, salto |
  | dormeur | bonnet de nuit, rayures | se réveille au dernier moment, bâille, se rendort |
  | vedette | banane, grain de beauté, sourcil levé | poings sur les hanches, clin d'œil et salut |
  | danseur | couettes, joues roses | ondule, pirouette |
  | curieux | un seul œil, antenne, petits crocs | regarde partout, main en visière |
  | farceur | calotte à hélice, pois | tire la langue, court dans le vide, éclate de rire |

  Saltos et pirouettes tiennent dans un arc en l'air et finissent 0,3 s avant la note, face à elle.
- **Sur le réseau** : la bille brute dort, grise, dans sa colonne ; la cabine de peinture la réveille en
  sursaut ; après la note elle rentre avec le sourire, et se rendort quand le bac la décape.
- **Apparence** (`views/creatureSkin.js`, `nodes.creature`) : un seul maillage instancié par réservoir,
  sans appel de rendu de plus. Le shader tourne le corps vers la caméra et y dessine le visage. Sur les tapis (plus de mille billotes), le corps seul, sans membres.
  Toutes les coiffures sont dans le maillage ; le shader ne garde que celle du personnage.
  WebGL 2 n'accepte que seize attributs de sommets : la matière en lit onze, et la matrice d'instance
  quatre de plus dans les grands réservoirs. Il en reste un.
- **Contacts** : coiffure, bras et pieds rentrent dans le corps dans les tuyaux, sur les voies, juste
  avant un choc et à l'approche d'une autre billote ; les bras ne s'ouvrent qu'à distance de la buse, de
  la pièce frappée et du cornet, et la coiffure s'aplatit sous la palette de renvoi. `npm run collide`
  essaie mains et coiffures tout autour du corps, et le salto du casse-cou dans toutes les directions.

### Voies aériennes et tresses

`skyway.js` : sur les lignes droites du réseau, la bande monte une côte et la bille finit seule, sur
des rails : montagnes russes, puits à travers des anneaux, lacets, ricochets, saut, escalier de
rebonds, loopings (`STYLES`). Chaque endroit prend la figure la moins vue jusque-là, et un faisceau
de lignes parallèles garde la même. Les obstacles sont communs aux voies, aux parcours de retour et aux
voies directes (`figures.js`). Deux lignes voisines
s'enroulent l'une autour de l'autre en double hélice (« tresse »), même si leurs billes se croisent.
Dans la portion modifiée, l'abscisse de la ligne vaut temps × vitesse du tapis : les horaires (portes,
files, peinture) n'en savent rien. Chaque figure est vérifiée avant d'être posée : ciel libre
(`skyIndex`), zones interdites (`noGo`), colonnes des poteaux, tapis voisins.

Les plots d'escalier sont des **culbuteurs** : un fléau à contrepoids qui bascule sous la bille.

### Échanges de billes et tremplins

`exchange.js` : une bille usée chez A est tirée au mortier par-dessus l'orchestre, retombe dans une
vasque chez B, y change de couleur et prend la place d'une bille du dépôt. Rien n'est ajouté : la même
bille joue une note chez A puis une note chez B, à l'heure.

Quand le plancher le permet, elle rebondit sur un ou deux **tremplins**. Une toile sans frottement ne
rend que la vitesse normale : la normale du tremplin est la direction de (vitesse de sortie − vitesse
d'entrée), ce qui fixe son inclinaison. Il ne rend jamais plus qu'il n'a reçu.

### Voies directes

`link.js` : au sommet du parcours de retour de A, une **aiguille** se couche juste avant la bille et la
dérive sur sa propre voie, un propulseur à galets la lance, et elle descend d'obstacle en obstacle
(tornade, puits, ricochets, bosses, lacets, slalom, looping) jusqu'à la vasque de B. La voie est construite
« déroulée », puis posée sur son tracé au sol : un obstacle est toujours sur une droite, donc ses
paraboles restent exactes ; les virages se penchent selon la vitesse. Elle tient sur des poteaux
plantés là où le plancher est libre, sinon sur des suspentes du gril. Peu de paires d'instruments
en ont la place : les autres se passent leurs billes par un ascenseur, ou au mortier.

**Ascenseurs** (`kind: 'lift'`) : tout instrument n'a pas de crête d'où partir. Une tour de verre soufflée,
plantée à côté de l'estrade de A, monte la bille à 4 ou 5 m, d'où la même voie à obstacles la mène à B.

### Rien ne disparaît sous le plancher

`trench.js` : là où une bille doit passer sous le plancher (d'une estrade au mortier ou à l'ascenseur, d'une
vasque à la colonne de B, du bout d'un tapis coincé entre ses voisins à son estrade), elle roule dans une
**tranchée** éclairée, couverte d'une vitre affleurante. Le terrassier (`digger`) les trace d'équerre,
contourne les pieds de tout le monde, évite les estrades, et creuse plus profond quand deux tranchées se
croisent. `trenchView.js` perce vraiment le plancher et le dessus des estrades (dans une estrade : le
caniveau qui va de sa face au pied de la machine, et celui du grand huit de la batterie à son sommier).
Tout tube de verre qui traverse un plateau a son ouverture : une embase de laiton (`mouthMeshes`, scene.js), et
dessous un caniveau ou, à défaut, un puits (`PIT`). Un instrument sans rigole à lui fait sortir ses billes échangées
par un caniveau et un tube en façade (`deckExit`, exchange.js).

- Rampes, collecteurs et tuyaux d'arrivée des réserves sont en verre : la bille y est dessinée tout du long.
- Un tapis dont le bout n'a pas de place pour plonger est raccourci case par case (`shorten`).
- Il reste une demi-seconde à une seconde et demie à couvert à l'entrée des batteries de lanceurs, qui n'ont
  pas de colonne de montée, et un tiers de seconde dans le sommier de la batterie.

### La tournée, et la vue « Bille »

`tour.js` cherche l'ordre des visites qui fait passer **une seule bille** par le plus d'instruments
possible, une vraie note à chaque fois : c'est un problème d'horaire (recherche en faisceau sur
l'ensemble visité et l'instrument courant). Les mortiers possibles sont tous calculés d'avance, les
voies directes et les ascenseurs à mesure (`TOUR.rails` et `TOUR.lifts` essais au plus) ; une voie à
obstacles est préférée à un tir tant qu'elle ne coûte pas plus de `TOUR.gift` secondes ; une liaison qui ne tient pas est écartée et l'ordre
recalculé. Tous les instruments n'y sont pas toujours : cela dépend du morceau (qui joue quand) et de
la place. À couvert, entre la rampe et la cible, les billes se valent : celle de la tournée joue la
première note qu'elle peut atteindre, au lieu de faire la queue.

`pov.js` relève ce trajet d'avance et en tire une caméra embarquée, sans coupe : cap sur une fenêtre
plus longue qu'un tour de tornade. À la frappe, elle passe du côté du public, de trois quarts, par-dessus la
mécanique. Quand la bille est à couvert, elle va de l'endroit où celle-ci disparaît à celui où elle ressort.

### Réaction en chaîne

`chain.js` : balancier → vingt-deux dominos de plus en plus grands → bascule → bille catapultée dans un
anneau → gong → entonnoir, puis réarmement (le grand domino relève les autres, un treuil remonte le
balancier). Une ou deux machines, au premier plan, là où le plancher est libre.

- Calcul à rebours : le gong sonne (en image, sans son ajouté) sur l'attaque la plus forte de chaque
  tranche de 24 s (`accents`) ; le balancier part donc quatre secondes avant.
- L'état ne dépend que de t. L'angle d'un domino est borné par celui du suivant : jamais d'interpénétration.
- Le réalisateur coupe sur elle 2,4 s avant le coup de gong (`chainLead`), au plus toutes les 50 s.

### Coût du rendu

Les peintures de piste (`ridePaint`) fusionnent quelle que soit leur couleur, écrite par sommet
(`freeze.js`). Cercles de lumière, toiles et billes d'échange : un appel par sorte (`Shared`).
`sweepGeometry` retire les points à moins de 0,6 mm de la corde.

### Gradins hauts ouverts

Sous une estrade haute, plus de massif : une charpente sur pieds contreventés (pas de croix sur
la face avant). Les colonnes de montée du réseau se plaquent contre le plateau, côté extérieur.

### Instruments mêlés

Une rangée peut porter des cibles de deux familles, frappées de la même façon (mêmes buses,
même collecteur, mêmes machines) : harpe-carillon (cordes dans le grave, cloches tubulaires
dans l'aigu, leur face avant dans le plan des cordes), vents mêlés (cuivres dans le grave,
anches dans l'aigu), seulement quand deux pistes de timbres différents se partagent la partie
(voir plus bas).

### Machines fusionnées

Plus loin que l'hybride : deux ou trois parties de familles différentes (basse, cordes
pincées, cloches) peuvent partager **une seule machine** quand leurs notes tiennent sur une
rangée (56 cibles au plus). La machine est découpée en sections, du grave à l'aigu, séparées
par un montant doré : longues cordes de basse, cordes pincées plus courtes, puis cloches
suspendues au joug. Toutes sont frappées à la même hauteur relative, par la même rampe de
buses, et les billes tombent dans le même collecteur. Le choix est tiré d'après le morceau
(environ deux fois sur trois quand c'est possible) : une machine de moins sur scène, mais une
machine plus longue et plus riche.

Les sections ne se ressemblent pas : une seule sort de l'ordinaire, tirée d'après le morceau
parmi celles qui le peuvent, les autres restent debout (cordes) ou pendues (cloches) :
- **cordes couchées** : horizontales, empilées en triangle (la plus grave en bas, la plus
  longue), tenues à gauche par un chevalet en biais et à droite par le montant ;
- **cloches couchées** : tubes dorés horizontaux empilés de même ;
- **éventail** : les cordes de la section convergent vers une couronne au-dessus de son milieu,
  à côté d'une harpe aux cordes droites.

Les billes d'une section couchée frappent chacune sa corde (ou sa cloche) à sa hauteur, sur une
diagonale : leurs buses partent de la même rampe mais s'orientent et s'allongent chacune à sa
façon, et leurs cornets versent au même collecteur (`offHeight` dans `ballRow.js`). Seule une
section d'au plus onze notes peut se coucher (elles tiennent sur 80 cm de haut).

Quelle que soit la forme, la longueur *réelle* d'une corde suit sa note : dans un éventail, les
cordes les plus inclinées seraient plus longues que leur note ; la hauteur de leur tête est
réglée en conséquence (`fanStrings`).

Un instrument mêlé doit avoir un sens musical : la harpe-carillon et les vents mêlés ne
viennent que d'une partie qui réunit deux pistes de timbres différents, l'une dans le grave,
l'autre dans l'aigu (`trackSplit` dans l'arrangeur). Chaque élément de la rangée a alors son
propre son ; la coupure suit les hauteurs jouées par chaque piste. Une machine fusionnée réunit
toujours deux parties distinctes.

Même idée pour les vents mêlés : les cuivres pointent leur pavillon vers le public, les anches
se dressent presque à la verticale.

### Vents à étages

Quand plusieurs vents jouent la même ligne (à l'unisson ou à l'octave, au même instant, pour au
moins 70 % des notes du moins fourni : `doublings.js`), ils ne font qu'**une machine**
(`windTower.js`) : un étage par instrument, du plus grave au plus aigu, et une colonne par note.
Chaque étage a sa rampe, ses billes et sa couleur ; une note doublée allume toute sa colonne, un
solo n'anime que son étage. Quatre étages au plus par tour, deux tours au plus par morceau.

- Un étage est à 30 cm en retrait de celui d'en dessous, et posé juste au-dessus du vol de ses
  billes : sa hauteur est calculée, pas choisie.
- Un seul circuit : une alimentation, un retour, et deux colonnes montantes qui relient rampes
  et collecteurs (`buildTieredRow`). La tour n'est donc jamais jouée de loin.
- Le réalisateur la montre entière dès que deux voix jouent ; en solo, il vise l'étage qui joue.

### Cordes en gradins, harpe laser à deux rangs

La même règle de doublure vaut pour deux autres familles (`STACKS` dans l'arrangeur) :

- **basses et cordes pincées** (`stringTower.js`) : une harpe par instrument, les grosses cordes
  devant et en bas, les autres au-dessus et en retrait. La rampe d'un gradin passe derrière les
  cordes de celui de devant. Quand une partie réunit plusieurs pistes et qu'une seule double un
  autre instrument, cette piste le rejoint et les autres gardent leur machine ;
- **harpes laser** (`buildDoubleLaser`) : deux rangs d'émetteurs dos à dos et un seul cristal ;
  une note doublée y envoie deux rayons, un de chaque couleur.

### Même niveau de détail partout

Chaque instrument montre le chemin de la bille jusqu'au son, avec au moins une étape
intermédiaire visible :
- **Palette de renvoi** (toutes les rangées de buses : cordes, cloches, coupelles des vents,
  de l'orgue et du laser) : la buse tire la bille à la verticale ; une palette de laiton,
  portée par une fourche plantée sur la buse et articulée sur une broche, la renvoie vers sa
  cible, bascule sous le choc et s'allume dans la couleur de la piste (`withKick`,
  `ballistics.js`). La trajectoire vers la cible est inchangée. Les claviers gardent leur tir
  direct (leurs deux rampes sont l'une au-dessus de l'autre) : la touche et le marteau y sont
  déjà l'étape intermédiaire.
- **Vergettes** (coupelles des notes tenues) : la bille posée enfonce le poussoir de sa
  coupelle, qui tire une vergette jusqu'à l'organe qui sonne : la soupape de son tuyau sur le
  sommier (orgue), le déclencheur de son émetteur
  (laser), le levier du doigt de feutre (harmonica de verre, vergettes en éventail : ses lèvres
  sont plus serrées que les coupelles).
- **Vents** (`winds.js`, `columnPose`) : buses et cornets sont derrière, en métal sombre. Les
  cuvettes sont sur une même ligne, au-dessus de tous les pavillons et tuyaux : de face, rien ne
  cache la bille. Sous son poids, une colonne de verre s'emplit de lumière jusqu'au tuyau, qui
  sonne.
- **Orgue** : sommier de bois cerclé de laiton, soupapes qui s'ouvrent sur sa face, tuyaux à
  pied conique, bouche à lèvres dorées, coulisse d'accord, planche de maintien et corniche.
- **Harmonica de verre** (nappes de synthé, `glass.js`) : l'armonica de Franklin. Bols de verre
  emboîtés à lèvre dorée sur un axe qui tourne sans arrêt (moteur, courroie, poulie au bout
  grave), dans une caisse de bois. Un levier par bol, articulé sur une barre à l'avant, porte un
  doigt de feutre au-dessus de la lèvre ; la vergette tire son bout arrière, le feutre se pose
  sur le verre (il s'écrase un peu sans jamais le traverser) et le bol s'allume tant qu'il
  chante. L'instrument est bas : sa rangée de coupelles est derrière lui.
- **Chœur de pavillons** (voix, `choir.js`) : deux rangs de gorges, comme un chœur sur ses
  gradins (le second plus haut et en retrait). Chaque gorge monte d'une boîte d'anche posée sur
  le sommier, se coude vers le public et s'évase en pavillon fermé par deux lèvres dorées,
  articulées en haut et en bas du bord. La soupape s'ouvre au dos du sommier (vergette de la
  coupelle, rangée derrière l'instrument), l'air écarte les lèvres et le fond du pavillon
  s'allume : grande ouverture pour « aah » (laiton), entrouverte pour « ooh » (cuivre).
- **Bobines Tesla** (effets de synthé, `tesla.js`) : une bobine par hauteur sur un banc de
  condensateurs émaillé (une bouteille de Leyde devant chacune) : primaire en hélice de tube de
  cuivre, secondaire entre deux flasques, tore de décharge et pointe. Une barre de terre passe
  au-dessus de la rangée. La vergette ferme l'interrupteur à couteau de la bobine, au dos du
  banc ; tant que dure la note, un arc (cœur blanc, halo de la couleur de la piste) zigzague de
  la pointe à la barre, nouveau trente fois par seconde, sans quitter la colonne de sa bobine.
- **Steelpans** (percussions 113–118, `steelpan.js`) : une ligne de pans suspendus face au
  public à un portique, quatre zones de note au plus par pan, en zigzag, à des abscisses toutes
  distinctes (une buse par zone). Table d'acier en cuvette, bosses polies cerclées d'une
  rainure, sommets dans le plan frappé. Les billes montent frapper les zones par en dessous :
  buses, palettes et cornets restent sous les pans.
- **Kalimba** (programme 108, `kalimba.js`) : un lamellophone dressé face au public, caisse de
  résonance cintrée (son arche suit le V des lames, panneau de façade incrusté) sur un pied à
  traverse et jambes de force, rosace, barre de pression boulonnée devant les lames, chevalet
  (tige de laiton sur sabot de bois) derrière. Bouts de lame arrondis, repère gravé sur les Do ;
  sous la rosace, des grelots de mbira (anneaux sur une tige) frémissent à chaque note. Lames en V comme sur un vrai kalimba (la plus grave, la plus longue, au centre).
  Toutes sont frappées par en dessous à la même hauteur, sous le bout de la plus courte : à des
  hauteurs différentes, rebonds et cornets voisins se croisaient. La partie libre de la lame
  vibre ensuite, amortie.
- **Cabinet de bruitage** (bruitages 120–127, `foley.js`) : un meuble de théâtre à casiers
  ouverts, une ampoule au plafond de chacun (allumée tant que la machine joue), une soupape par
  casier au dos. Dans chaque casier, la machine du programme : corde et bottleneck (120),
  soufflet (121), tambour océan à perles (122), appeau en oiseau (123), sonnerie à deux timbres
  (124), machine à vent (125), claquoirs (126), planche à claquer (127). Les mouvements suivent
  le temps de jeu cumulé : la même image au même instant.
- **Placement** : harmonica, chœur, bobines et cabinet de bruitage ont leurs coupelles derrière eux ; une batterie ne peut pas
  les jouer de loin, ils passent donc en tête du premier gradin. Au-delà de seize parties (les
  canaux d'un fichier MIDI : chaque famille General MIDI a sa machine), une petite partie rejoint
  la plus grosse de même type, ou une petite voix tenue une autre voix tenue (l'orgue d'abord).
- **Cloches** : couronnes bombées et crochets, bague de frappe, double traverse à balustres et
  fronton doré.
- **Cordes debout** : table d'harmonie à ouïes cerclées sous le pied des cordes,
  œillets, chevilles d'accord à travers la console ; cordes pincées marquées comme sur une
  harpe (Do rouges, Fa bleu nuit). Derrière les cordes, une barre d'étouffoirs : le feutre de
  chaque levier appuie au dos de sa corde, se lève juste avant la frappe et retombe à la fin
  de la note (`damperLift`) : on voit combien de temps la note sonne.

### Arrivée des lobs

Le cornet d'une cible est fait pour sa buse, qui tire presque à plat : il ne reçoit le rebond
que d'une bille arrivée à 35° environ, et les lobs des batteries arrivaient trop à plat pour
une bille tombée de si haut. Une fois une batterie posée, chaque cible jouée de loin reçoit
un cornet plus proche sous elle, versant au même point du collecteur (`steeperStation` dans
`passes.js`) : les lobs arrivent vers 50°. Le cornet est choisi pendant la recherche de la
batterie : un tube n'est retenu que si l'un des cornets essayés reçoit le rebond de son lob.

### Insert sur le grand huit

Le réalisateur prend la première occasion où trois billes au moins dévalent la voie, du côté du
public (de l'autre, le fond est vide). Vue bouchée : une autre machine, à la fréquence ordinaire.

### Caméra et tuyaux verticaux

Les descentes d'air, cuves de zone, montées des compresseurs, colonnes de verre et colonnes de montée du réseau sont
des obstacles de la caméra (`pillarsOf` dans `director.js`). Trop fins pour être survolés
comme une estrade, ils sont contournés : un plan dont l'objectif serait à moins de 1,5 m
d'un tuyau, ou dont un tuyau proche barrerait l'axe, est écarté ; à la lecture, l'objectif
s'écarte encore de tout tuyau (`clearOfPillars`). Un tuyau peut passer dans le champ, pas
contre l'objectif. Mesure : `node tools/pillars.mjs [morceau.mid]`.

### La rosace : le morceau gravé en billes

Derrière la machine unique, une grande roue fait un seul tour pendant tout le morceau (`models/rosace.js`,
`views/rosaceView.js`). Chaque note y pose une bille de verre, à l'instant où elle sonne : la bille monte du coffre par un
tube, descend sur le bras et tombe dans son alvéole. Chaque voix a sa bande, plus large quand elle joue davantage ;
la batterie est au bord. À la fin, le disque plein est la partition entière.

Une lampe placée derrière la traverse. Son image, reprise à chaque image par `render/rosaceSlide.js`, colore ses
rayons : dans l'air, la couleur vient des billes réellement posées. Rien n'est projeté sur le sol ni sur les instruments, que ces
taches surchargeaient : la couleur n'y arrive qu'avec la chute des billes. Le réalisateur la montre
(plans `rose`, `arm`, `finale` de `core/towerShots.js`) et finit toujours sur elle.

Pendant le jeu, ses rayons restent discrets : ils voileraient la machine. À la dernière note, la halle s'éteint, un obturateur
ferme la lampe, puis découvre les billes dans l'ordre où elles sont tombées : le morceau entier est rejoué en lumière en cinq
secondes, pendant que la caméra recule et découvre la machine. Il s'éteint dans le même ordre (`replayAt` dans `core/show.js`).

Le rappel (`stage/encore.js`) : pendant ce balayage, chaque instrument se rallume à la couleur de sa voix quand passent ses
propres billes, et ses dernières notes y courent là où elles ont été frappées. Chaque anneau du vitrail se lit alors comme
un instrument. La brume des rayons reste derrière la machine (`beamFront`, `render/postfxNodes.js`) : devant, elle la voilait.

En orchestre, la roue se tient derrière le plateau, au pied de la conque, qui recule pour elle (`rosaceNiche`) ; son chevalet
et son coffre évitent les rainures des conduites d'air, telles que la vue les a tracées. La finale se filme du côté de la
roue (`director.js`, choix du point de vue le moins masqué).

L'étagement des plans larges et la brume se calculent avant l'anticrénelage temporel : ils se décident sur une profondeur en
escalier, et posés après ils recréaient les marches que le lissage venait d'effacer.

`tools/collide.mjs` contrôle ses billes dans les tubes et sur le bras, et ses pièces contre toute la scène.
