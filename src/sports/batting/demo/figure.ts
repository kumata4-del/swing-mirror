import { athlete } from '../../../core/figure/athlete.ts'
import { BALL, baseball } from '../../../core/figure/baseball.ts'
import { project } from '../../../core/figure/motion.ts'
import type { Axes, Shot } from '../../../core/figure/motion.ts'
import { hoop, loft } from '../../../core/figure/solid.ts'
import type { Solid } from '../../../core/figure/solid.ts'
import { add, cross, mul } from '../../../core/figure/vec.ts'
import { flight } from './studio.ts'
import { PICTURE, pose } from './swing.ts'
import type { Style } from './swing.ts'

/** Metres from the knob, radius. */
const HANDLE = [[0, 0.018], [0.003, 0.0235], [0.011, 0.0255], [0.019, 0.0225], [0.03, 0.0155], [0.045, 0.0136], [0.09, 0.0135], [0.135, 0.0134], [0.18, 0.0136], [0.225, 0.0139], [0.27, 0.0142]]
const BARREL = [[0.268, 0.0126], [0.31, 0.0132], [0.35, 0.0141], [0.39, 0.0156], [0.43, 0.0176], [0.47, 0.0202], [0.51, 0.0229], [0.55, 0.0259], [0.59, 0.0287], [0.63, 0.0309], [0.67, 0.0323], [0.71, 0.0331], [0.75, 0.0331], [0.785, 0.0326], [0.81, 0.0306], [0.827, 0.0262], [0.836, 0.019], [0.84, 0.009]]

/** The batter, the bat and the ball at time t, all in metres. */
export function batter(shot: Shot, style: Style, t: number): Solid[] {
  const p = pose(style, t, shot.size), hands = p.knuckles.map((front): Axes => ({ side: cross(p.bat, front), up: p.bat, front })) as [Axes, Axes]
  const rod = (rows: number[][]) => loft(rows.map(([at, r]) => hoop(add(p.knob, mul(p.bat, at)), p.bat, hands[0].front, r)), 12)
  const solids = [athlete(p, shot.size, hands), rod(BARREL), rod(HANDLE)], at = flight(shot, style, t), { x } = project(shot, at)
  // A pane can show more than the picture. The ball has to be out of it before it goes.
  return x > -BALL * shot.zoom && x < 2.5 * PICTURE.width ? [...solids, ...baseball(at, { side: [-1, 0, 0], up: [0, 0, 1], front: [0, 1, 0] }, t)] : solids
}
