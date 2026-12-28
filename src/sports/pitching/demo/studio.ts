import { project } from '../../../core/figure/motion.ts'
import type { Shot } from '../../../core/figure/motion.ts'
import { drawStreak } from '../../../core/figure/baseball.ts'
import { drawPlate, drawRoom, polygon } from '../../../core/figure/room.ts'
import { add, mul } from '../../../core/figure/vec.ts'
import type { V } from '../../../core/figure/vec.ts'
import type { Ctx } from '../../../types.ts'
import { pose } from './throw.ts'
import type { Style } from './throw.ts'

/** The studio with a mound and the pitcher's plate, whose front edge the back foot touches. Metres. */
export function drawStudio(ctx: Ctx, shot: Shot) {
  drawRoom(ctx, shot)
  const S = shot.size, edge = -0.538 * S, [left, right] = [-1.5, 0.36].map(x => project(shot, [x * S, 0, 0]).x)
  // The higher, the more light it gets, but its near side hardly any. The far side is hidden behind the top.
  for (const [far, near, light] of [[-0.5, 0.5, 0.13], [0.5, 0.85, 0.06]]) {
    const earth = ctx.createLinearGradient(left, 0, right, 0)
    for (const [at, share] of [[0, 0], [0.3, 1], [0.55, 1], [1, 0]]) earth.addColorStop(at, `rgba(206,208,224,${light * share})`)
    ctx.fillStyle = earth
    ctx.beginPath()
    polygon(ctx, shot, 0, [-1.5, -0.9, -0.48, 0.36].map((x): [number, number] => [x * S, far * S]).concat([0.36, -0.48, -0.9, -1.5].map(x => [x * S, near * S])))
    ctx.fill()
  }
  drawPlate(ctx, shot, 0.025, [[edge - 0.15, -0.3], [edge, -0.3], [edge, 0.31], [edge - 0.15, 0.31]])
}

/** Leaving speed in metres per second and angle in degrees: what the body does not give is missing on the ball. */
const PITCH: Record<Style, [number, number]> = { ideal: [39, -3], elbow: [31, 2], early: [33, 3], knee: [32, -5] }

/** Where the ball is on its way to the plate. */
export function flight(shot: Shot, style: Style, t: number): V {
  const [speed, angle] = PITCH[style], way: V = [speed * Math.cos(angle * Math.PI / 180), speed * Math.sin(angle * Math.PI / 180), -1]
  return add(pose(style, 0, shot.size).held, mul(way, t))
}

export function drawFlight(ctx: Ctx, shot: Shot, style: Style, t: number) {
  if (t >= 0 && t <= 0.3) drawStreak(ctx, shot, flight(shot, style, t), flight(shot, style, Math.max(0, t - 0.012)))
}
