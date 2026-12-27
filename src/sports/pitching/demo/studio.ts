import type { Shot } from '../../../core/figure/motion.ts'
import { drawBaseball, drawRoom, polygon } from '../../../core/figure/room.ts'
import { add, mul } from '../../../core/figure/vec.ts'
import type { V } from '../../../core/figure/vec.ts'
import type { Ctx } from '../../../types.ts'
import { pose } from './throw.ts'
import type { Style } from './throw.ts'

/** The studio with a mound and the pitcher's plate, whose front edge the back foot touches. Metres. */
export function drawStudio(ctx: Ctx, shot: Shot) {
  drawRoom(ctx, shot)
  const edge = -0.448 * shot.size
  ctx.fillStyle = 'rgba(214,190,160,0.07)'
  for (const radius of [1.5, 1.42]) {
    ctx.beginPath()
    polygon(ctx, shot, 0, Array.from({ length: 48 }, (_, i) => [0.1 + radius * Math.cos((i * Math.PI) / 24), radius * 0.95 * Math.sin((i * Math.PI) / 24)]))
    ctx.fill()
  }
  for (const [y, color] of [[0, '#5d6b79'], [0.025, '#dfe6ec']] as const) {
    ctx.beginPath()
    polygon(ctx, shot, y, [[edge - 0.15, -0.3], [edge, -0.3], [edge, 0.31], [edge - 0.15, 0.31]])
    ctx.fillStyle = color
    ctx.fill()
  }
}

/** Leaving speed in metres per second and angle in degrees: what the body does not give is missing on the ball. */
const PITCH: Record<Style, [number, number]> = { ideal: [39, -3], elbow: [31, 2], early: [33, 3], knee: [32, -5] }

/** The ball on its way to the plate, with a short streak. */
export function drawBall(ctx: Ctx, shot: Shot, style: Style, t: number) {
  if (t < 0 || t > 0.3) return
  const [speed, angle] = PITCH[style], from = pose(style, 0, shot.size).held, way: V = [speed * Math.cos(angle * Math.PI / 180), speed * Math.sin(angle * Math.PI / 180), -1]
  drawBaseball(ctx, shot, add(from, mul(way, t)), add(from, mul(way, Math.max(0, t - 0.012))))
}
