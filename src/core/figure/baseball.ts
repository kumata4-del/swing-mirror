import type { Ctx } from '../../types.ts'
import { project } from './motion.ts'
import type { Axes, Shot } from './motion.ts'
import { hoop, loft } from './solid.ts'
import type { Solid } from './solid.ts'
import { add, cross, mul, sub, unit } from './vec.ts'
import type { V } from './vec.ts'

/** Its radius in metres. */
export const BALL = 0.0365
/** The seam of a ball of radius 1: four times over the middle, which is where the fingers lie. */
const STITCHES = Array.from({ length: 81 }, (_, i): V => {
  const t = (i % 80) * Math.PI / 20, up = (Math.PI / 2 - 0.44) * Math.cos(t), around = t / 2 + 0.44 * Math.sin(2 * t)
  return [Math.cos(up) * Math.sin(around), Math.sin(up), Math.cos(up) * Math.cos(around)]
})
/** Turns per second in flight. A real one turns three times as fast, which looks like flicker in so few pictures. */
const SPIN = 12

/** A baseball with raised dark seams, t seconds into its flight with the fingers' backspin around the axis that points up. */
export function baseball(c: V, { side, up, front }: Axes, t = 0): Solid[] {
  // The fingers lie across the seam.
  const spin = 0.3 - 2 * Math.PI * SPIN * t, x = add(mul(side, Math.cos(spin)), mul(front, -Math.sin(spin))), z = cross(x, up)
  const rings = Array.from({ length: 10 }, (_, i) => { const w = (i + 0.4) / 9.8 * Math.PI; return hoop(add(c, mul(up, -BALL * Math.cos(w))), up, x, BALL * Math.sin(w)) })
  const line = STITCHES.map(v => add(add(mul(x, v[0]), mul(up, v[1])), mul(z, v[2])))
  return [loft(rings, 16), loft(line.map((v, i) => hoop(add(c, mul(v, BALL)), unit(sub(line[i % 80 + 1], line[(i + 79) % 80])), v, 0.028 * BALL, 0.085 * BALL)), 5, 0.12)]
}

/** The streak of a fast ball, back to where it was a moment ago. */
export function drawStreak(ctx: Ctx, shot: Shot, now: V, before: V) {
  const at = project(shot, now), tail = project(shot, before), r = BALL * shot.zoom / (shot.away - now[2])
  const dx = tail.x - at.x, dy = tail.y - at.y, far = Math.hypot(dx, dy)
  if (far <= 1) return
  const streak = ctx.createLinearGradient(at.x, at.y, tail.x, tail.y)
  streak.addColorStop(0, 'rgba(255,255,255,0.45)')
  streak.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.beginPath()
  ctx.moveTo(at.x - (dy / far) * r, at.y + (dx / far) * r)
  ctx.lineTo(tail.x, tail.y)
  ctx.lineTo(at.x + (dy / far) * r, at.y - (dx / far) * r)
  ctx.fillStyle = streak
  ctx.fill()
}
