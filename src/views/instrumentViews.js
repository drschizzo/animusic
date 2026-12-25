// Vue Three.js de chaque genre d'instrument (voir instruments.js pour le reste du registre).

import { BallsView } from './ballsView.js';
import { DrumKitView } from './drumsView.js';
import { StringsView } from './stringsView.js';
import { StringTowerView } from './stringTowerView.js';
import { PipesView } from './pipesView.js';
import { BellsView } from './bellsView.js';
import { LaserView } from './laserView.js';
import { KeysView } from './keysView.js';
import { BowedView } from './bowedView.js';
import { ConsortView } from './consortView.js';
import { WindsView } from './windsView.js';
import { WindTowerView } from './windTowerView.js';
import { GlassView } from './glassView.js';
import { ChoirView } from './choirView.js';
import { TeslaView } from './teslaView.js';
import { SteelpanView } from './steelpanView.js';
import { KalimbaView } from './kalimbaView.js';
import { MarimbaView } from './marimbaView.js';
import { FoleyView } from './foleyView.js';

/** Une rangée, ou une machine à étages quand plusieurs instruments jouent la même ligne (voir doublings.js). */
const tiered = (Row, Tower) =>
  function (model, ...rest) {
    return new (model.tiers ? Tower : Row)(model, ...rest);
  };
const Winds = tiered(WindsView, WindTowerView);
const Strings = tiered(StringsView, StringTowerView);

export const VIEWS = { balls: BallsView, drums: DrumKitView, bass: Strings, plucked: Strings, pads: PipesView, bells: BellsView, laser: LaserView, bowed: function (model, ...rest) {
  return new (model.bows ? BowedView : ConsortView)(model, ...rest); // (consort de la machine unique)
}, winds: Winds, keys: KeysView, glass: GlassView, choir: ChoirView, tesla: TeslaView, steelpan: SteelpanView, kalimba: KalimbaView, marimba: MarimbaView, foley: FoleyView };
