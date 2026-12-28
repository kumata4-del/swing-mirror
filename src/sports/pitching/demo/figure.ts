import { athlete } from '../../../core/figure/athlete.ts'
import { BALL, baseball } from '../../../core/figure/baseball.ts'
import { project } from '../../../core/figure/motion.ts'
import type { Shot } from '../../../core/figure/motion.ts'
import type { Solid } from '../../../core/figure/solid.ts'
import { flight } from './studio.ts'
import { PICTURE, pose } from './throw.ts'
import type { Style } from './throw.ts'

/** The pitcher and the ball at time t, in metres: in the hand, then on its way until it is out of a pane that is wider than the picture. */
export function pitcher(shot: Shot, style: Style, t: number): Solid[] {
  const p = pose(style, t, shot.size), [x, y, z] = t < 0 ? p.held : flight(shot, style, t), solids = [athlete(p, shot.size, p.hands, { open: p.open })]
  return project(shot, [x - BALL, y, z]).x < 2 * PICTURE.width ? [...solids, ...baseball([x, y, z], (t < 0 ? p : pose(style, 0, shot.size)).hands[1], Math.max(0, t))] : solids
}
