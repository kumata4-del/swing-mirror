import { COLORS, athlete, DARK, egg, HAND, limb, SKIN, tone } from '../../../core/figure/paint.ts'
import type { Kit, Part } from '../../../core/figure/paint.ts'
import { project } from '../../../core/figure/motion.ts'
import type { Shot } from '../../../core/figure/motion.ts'
import { drawBaseball } from '../../../core/figure/room.ts'
import { add, cross, flat, mix, mul, unit } from '../../../core/figure/vec.ts'
import type { V } from '../../../core/figure/vec.ts'
import type { Ctx } from '../../../types.ts'
import { landmarks, pose } from './throw.ts'
import type { Style } from './throw.ts'

const WEB = tone(4, '#2a150a', '#4a2814', '#6d411f', '#8f5a2c'), LEATHER = tone(7, '#3a1f10', '#5e3419', '#8a5227', '#b27538', '#d09a5b', '#e9c592')
export const KIT: Record<'ideal' | 'self', Kit> = { ideal: { ...COLORS.ideal, number: '11' }, self: { ...COLORS.self, number: '21' } }

/** Left, top, right and bottom of everything drawFigure paints, in picture points. */
export function reach(shot: Shot, style: Style, t: number): [number, number, number, number] {
  const all = landmarks(pose(style, t, shot.size), shot.size).map(v => project(shot, v)), xs = all.map(p => p.x), ys = all.map(p => p.y)
  const room = 0.1 * shot.size * (shot.zoom / shot.away)
  return [Math.min(...xs) - room, Math.min(...ys) - room, Math.max(...xs) + room, Math.max(...ys) + room]
}

/** Paints the pitcher at time t, from the shoes to the glove. */
export function drawFigure(ctx: Ctx, shot: Shot, kit: Kit, style: Style, t: number) {
  const p = pose(style, t, shot.size), { put, leg, legs, trunk, neck, head, upperArm, foreArm, depth, k, px } = athlete(ctx, shot, kit, p)

  /** The bare hand, and the ball in its fingers until it is let go. */
  const hand = () => {
    const across = unit(flat(p.chest.up, p.fingers[1]))
    put(SKIN, { rings: limb(p.wrist[1], p.hand[1], across, HAND.map(([at, w, d]) => [at, w * 0.92, d * 0.8]), k) }, { rings: egg(p.hand[1], p.fingers[1], across, 2.6 * k, 1.9 * k, 1.6 * k), from: 7 })
    if (t < 0) drawBaseball(ctx, shot, p.held)
    const finger = add(p.held, mul(p.fingers[1], -0.4 * k))
    if (t < 0) put(SKIN, { rings: egg(add(finger, mul(across, 0.5 * k)), p.fingers[1], across, 1.9 * k, 0.65 * k, 0.6 * k), from: 7 })
    else put(SKIN, { rings: egg(finger, p.fingers[1], across, 2.6 * k, 1.5 * k, 0.9 * k), from: 7 })
  }
  const glove = () => {
    const out = p.fingers[0], across = unit(flat(add(p.chest.up, mul(p.chest.front, 0.4)), out)), palm = cross(out, across), c = add(p.hand[0], mul(out, k))
    /** A finger of the glove, turned from the middle one toward the thumb. */
    const finger = (turn: number, along: number, long: number, w: number, d: number): Part => {
      const dir = add(mul(out, Math.cos(turn)), mul(across, Math.sin(turn)))
      return { rings: egg(add(c, mul(dir, along * k)), dir, palm, long * k, w * k, d * k), from: 7 }
    }
    put(DARK, { rings: limb(p.wrist[0], p.hand[0], across, HAND, k) })
    put(WEB, finger(0.72, 4.2, 2.6, 1.9, 0.6))
    put(LEATHER, finger(-0.5, 3.4, 3.6, 1.4, 1.5), finger(-0.18, 3.9, 3.8, 1.4, 1.5), finger(0.13, 3.9, 3.8, 1.4, 1.5), finger(0.42, 3.6, 3.6, 1.4, 1.5), finger(1.12, 3.1, 3.6, 1.5, 1.6), { rings: egg(add(c, mul(out, 0.8 * k)), out, across, 4 * k, 3.6 * k, 2 * k), from: 7 })
    ctx.strokeStyle = 'rgba(40,20,8,0.55)'
    ctx.lineWidth = 0.28 * px
    ctx.beginPath()
    for (const turn of [-0.34, -0.02, 0.28]) for (const along of [3, 6.4]) {
      const at = project(shot, add(c, add(mul(add(mul(out, Math.cos(turn)), mul(across, Math.sin(turn))), along * k), mul(palm, (palm[2] < 0 ? -1.2 : 1.2) * k))))
      if (along > 3) ctx.lineTo(at.x, at.y)
      else ctx.moveTo(at.x, at.y)
    }
    ctx.stroke()
  }

  const near = depth(p.knee[1], p.hip[1]) >= depth(p.knee[0], p.hip[0]) ? 1 : 0
  const parts: [number, () => void][] = [[-0.1, neck], [0, trunk], [0.1, head]]
  // The raised thigh comes to the front of the trunk.
  if (p.knee[0][1] - p.hip[0][1] > -13 * k && depth(p.knee[0]) > depth(p.hip[0]) + 8) parts.push([-9, () => leg(1, true)], [0.2, () => leg(0, false, true)])
  else parts.push([-9, () => legs(near, p.pelvis.front[2] > 0.6)])
  // What is behind the trunk is behind the legs too.
  const order = (...v: V[]) => { const d = depth(...v); return (d < 0 ? -12 : 1) + d / 100 }
  for (const i of [0, 1]) {
    parts.push([order(p.elbow[i]), () => upperArm(i)], [order(p.elbow[i], p.wrist[i]) + 0.001, () => foreArm(i)], [order(p.hand[i], mix(p.hand[i], p.wrist[i], 0.5)) + (i ? 0.002 : 0.003), i ? hand : glove])
  }
  ctx.save()
  ctx.lineCap = ctx.lineJoin = 'round'
  parts.sort((a, b) => a[0] - b[0]).forEach(([, draw]) => draw())
  ctx.restore()
}
