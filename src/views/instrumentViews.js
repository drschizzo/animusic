// Vue Three.js de chaque genre d'instrument (voir instruments.js pour le reste du registre).

import { BallsView } from './ballsView.js';
import { DrumKitView } from './drumsView.js';
import { StringsView } from './stringsView.js';
import { PipesView } from './pipesView.js';
import { BellsView } from './bellsView.js';
import { LaserView } from './laserView.js';
import { KeysView } from './keysView.js';
import { BowedView } from './bowedView.js';
import { WindsView } from './windsView.js';
import { WindTowerView } from './windTowerView.js';
import { GlassView } from './glassView.js';
import { ChoirView } from './choirView.js';
import { TeslaView } from './teslaView.js';
import { SteelpanView } from './steelpanView.js';
import { KalimbaView } from './kalimbaView.js';
import { FoleyView } from './foleyView.js';

/** Vents : une rangée, ou une tour quand plusieurs jouent la même ligne (voir windTower.js). */
const Winds = function (model, ...rest) {
  return new (model.tiers ? WindTowerView : WindsView)(model, ...rest);
};

export const VIEWS = { balls: BallsView, drums: DrumKitView, bass: StringsView, plucked: StringsView, pads: PipesView, bells: BellsView, laser: LaserView, bowed: BowedView, winds: Winds, keys: KeysView, glass: GlassView, choir: ChoirView, tesla: TeslaView, steelpan: SteelpanView, kalimba: KalimbaView, foley: FoleyView };
