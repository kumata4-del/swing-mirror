import type { Shot } from '../../../core/figure/motion.ts'
import { drawBaseball, drawRoom, polygon } from '../../../core/figure/room.ts'
import { add, mul } from '../../../core/figure/vec.ts'
import type { V } from '../../../core/figure/vec.ts'
import type { Ctx } from '../../../types.ts'
import { pose } from './swing.ts'
import type { Style } from './swing.ts'

/** Metres in the room: the front edge and near side of home plate, the lines of the batter's box around it. */
const PLATE = { x: 0.1, z: 0.62, wide: 0.432 }
const BOX = { left: -1.03, right: 0.8, deep: 1.22, gap: 0.152, line: 0.1 }

/** The studio with chalk lines and home plate. */
export function drawStudio(ctx: Ctx, shot: Shot) {
  drawRoom(ctx, shot)
  const near = PLATE.z - BOX.gap, { left, right, deep, gap, line } = BOX, far = PLATE.z + PLATE.wide + gap
  ctx.beginPath()
  for (const [z0, z1] of [[near - deep, near], [far, far + deep]]) {
    polygon(ctx, shot, 0, [[left, z0], [right, z0], [right, z1], [left, z1]])
    polygon(ctx, shot, 0, [[left + line, z0 + line], [left + line, z1 - line], [right - line, z1 - line], [right - line, z0 + line]])
  }
  ctx.fillStyle = 'rgba(214,224,234,0.42)'
  ctx.fill()

  const { x, z, wide } = PLATE, half = wide / 2
  for (const [y, color] of [[0, '#5d6b79'], [0.02, '#dfe6ec']] as const) {
    ctx.beginPath()
    polygon(ctx, shot, y, [[x, z], [x, z + wide], [x - half, z + wide], [x - wide, z + half], [x - half, z]])
    ctx.fillStyle = color
    ctx.fill()
  }
}

/** Leaving speed in metres per second and angle in degrees: a bad swing does not send a line drive. */
const HIT: Record<Style, [number, number]> = { ideal: [43, 17], plain: [43, 17], lunge: [30, -9], door: [27, 34], bob: [28, 47] }

/** The ball on its way in from the pitcher and out again, with a short streak. */
export function drawBall(ctx: Ctx, shot: Shot, style: Style, t: number) {
  if (Math.abs(t) > 0.3) return
  const { knob, bat } = pose(style, 0, shot.size), [speed, angle] = HIT[style]
  const meet = add(add(knob, mul(bat, 0.7)), [0.07, 0, 0]), out: V = [speed * Math.cos(angle * Math.PI / 180), speed * Math.sin(angle * Math.PI / 180), -4]
  const where = (s: number) => add(meet, mul(s < 0 ? [-36, -3.4, 0] : out, s))
  drawBaseball(ctx, shot, where(t), where(t < 0 ? t - 0.012 : Math.max(0, t - 0.012)), meet[2])
}
