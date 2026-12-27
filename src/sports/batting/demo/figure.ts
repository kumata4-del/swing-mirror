import { COLORS, athlete, clamp, curveTo, DARK, egg, HAND, limb, shape, tone } from '../../../core/figure/paint.ts'
import type { Kit, P } from '../../../core/figure/paint.ts'
import { project } from '../../../core/figure/motion.ts'
import type { Shot } from '../../../core/figure/motion.ts'
import { add, cross, flat, mix, mul, sub, unit } from '../../../core/figure/vec.ts'
import type { Ctx } from '../../../types.ts'
import { landmarks, pose } from './swing.ts'
import type { Style } from './swing.ts'

const WOOD = tone(6, '#573817', '#855c2c', '#b98a4d', '#dcb378', '#f0d3a2', '#fff0d2')
export const KIT: Record<'ideal' | 'self', Kit> = { ideal: { ...COLORS.ideal, number: '7', flaps: true }, self: { ...COLORS.self, number: '25', flaps: true } }

/** Metres from the knob, radius, lean. */
const BAT = [[0.26, 0.013, 0], [0.34, 0.0142, 0], [0.42, 0.0175, 0], [0.52, 0.024, 0], [0.62, 0.0305, 0], [0.72, 0.0335, 0], [0.79, 0.033, 0.05], [0.818, 0.029, 0.4], [0.834, 0.019, 0.75], [0.84, 0.002, 0.99]]
const GRIP = [[0, 0.018, -0.8], [0.008, 0.025, -0.2], [0.02, 0.021, 0.5], [0.035, 0.0145, 0.1], [0.12, 0.0138, 0], [0.27, 0.0142, 0]]

/** The sweep behind the barrel: how many seconds long, in how many steps it fades. */
const BLUR = 0.026, SLICES = 14

/** Left, top, right and bottom of everything drawFigure paints, in picture points. */
export function reach(shot: Shot, style: Style, t: number): [number, number, number, number] {
  const now = pose(style, t, shot.size), sweep = [0, 0.5, 1].map(u => pose(style, t - u * BLUR, shot.size).tip)
  const all = [...landmarks(now, shot.size), now.knob, ...sweep].map(v => project(shot, v)), xs = all.map(p => p.x), ys = all.map(p => p.y)
  const room = 0.09 * shot.size * (shot.zoom / shot.away)
  return [Math.min(...xs) - room, Math.min(...ys) - room, Math.max(...xs) + room, Math.max(...ys) + room]
}

/** Paints the batter at time t, from the shoes to the bat. */
export function drawFigure(ctx: Ctx, shot: Shot, kit: Kit, style: Style, t: number) {
  const p = pose(style, t, shot.size), { put, legs, trunk, neck, head, upperArm, foreArm, depth, k, px } = athlete(ctx, shot, kit, p)
  const hand = (i: number) => {
    const back = unit(flat(sub(p.wrist[i], p.hand[i]), p.bat)), across = cross(p.bat, back), palm = add(p.hand[i], mul(back, 0.4 * k))
    put(kit.trim, { rings: limb(p.wrist[i], p.hand[i], across, HAND, k) }, { rings: egg(palm, p.bat, across, 2.7 * k, 2.5 * k, 2.3 * k), from: 7 })
    ctx.strokeStyle = 'rgba(8,14,22,0.4)'
    ctx.lineWidth = 0.25 * px
    ctx.beginPath()
    for (const along of [-1.25, 0, 1.25]) for (let q = 0; q <= 8; q++) {
      const w = Math.PI * (0.55 + (q / 8) * 0.9), dir = add(mul(back, Math.cos(w)), mul(across, Math.sin(w)))
      const at = project(shot, add(palm, add(mul(p.bat, along * k), mul(dir, 2.2 * k))))
      if (q && dir[2] > 0.25) ctx.lineTo(at.x, at.y)
      else ctx.moveTo(at.x, at.y)
    }
    ctx.stroke()
  }

  const bat = () => {
    // The sweep of the barrel over the last moments, fading toward the past.
    const past = Array.from({ length: SLICES + 1 }, (_, i) => pose(style, t - (i * BLUR) / SLICES, shot.size))
    const rim = (q: number) => past.map(b => project(shot, add(b.knob, mul(b.bat, q)))), [outer, inner] = [rim(0.83), rim(0.3)]
    ctx.fillStyle = 'rgba(240,211,162,0.045)'
    for (let n = SLICES + 1; n > 1; n--) {
      ctx.beginPath()
      ctx.moveTo(outer[0].x, outer[0].y)
      curveTo(ctx, outer.slice(0, n))
      ctx.lineTo(inner[n - 1].x, inner[n - 1].y)
      curveTo(ctx, inner.slice(0, n).reverse())
      ctx.fill()
    }
    const f = unit(flat([0, 1, 0.3], p.bat)), s = cross(p.bat, f)
    const rod = (rows: number[][]) => rows.map(([at, r, lean]) => ({ c: add(p.knob, mul(p.bat, at)), a: mul(s, r), b: mul(f, r), lean }))
    put(WOOD, { rings: rod(BAT) })
    put(DARK, { rings: rod(GRIP) })
  }

  // Far to near. Side by side both legs melt into the hips, seen from the side one covers the other.
  const near = depth(p.knee[1], p.hip[1]) >= depth(p.knee[0], p.hip[0]) ? 1 : 0
  const parts: [number, () => void][] = [[-9, () => legs(near, p.pelvis.front[2] > 0.6)], [-0.1, neck], [0, trunk], [0.1, head]]
  // The swing carries the hands past the front of the body and on behind the head, and the rear forearm from behind the front hand to before it.
  const grip = depth(p.knob, p.knob, p.tip) < 0 ? -1 : 9
  parts.push([grip, bat], [grip + 0.1, () => hand(0)], [grip + 0.3, () => hand(1)], [1 + depth(p.shoulder[1]) / 100, () => upperArm(1)])
  for (const i of [0, 1]) {
    const fore = depth(p.elbow[i], p.wrist[i])
    parts.push([i && p.elbow[1][2] > p.hand[0][2] ? grip + 0.2 : (fore < 0 ? -2 : 1) + fore / 100, () => foreArm(i)])
  }
  // The front upper arm covers the chest as long as its elbow does. As it swings out, the outline of the chest glides over it from the inside.
  const elbow = sub(p.elbow[0], mix(p.hips, p.neck, 0.6)), out = elbow[2] > 0 ? clamp((elbow[0] / k - 9) / 6, 0, 1) : 1
  if (out > 0) parts.push([-0.6, () => upperArm(0)])
  if (out < 1) parts.push([0.05, () => {
    const a = project(shot, p.shoulder[0]), b = project(shot, p.elbow[0]), step = px / Math.hypot(b.x - a.x, b.y - a.y), x = (b.x - a.x) * step, y = (b.y - a.y) * step
    const at = (along: number, inward: number): P => ({ x: a.x + x * along - y * inward, y: a.y + y * along + x * inward }), edge = 5.5 - 11 * out
    ctx.save()
    ctx.beginPath()
    shape(ctx, [at(-20, edge), at(40, edge), at(40, -20), at(-20, -20)])
    ctx.clip()
    upperArm(0)
    ctx.restore()
  }])
  ctx.save()
  ctx.lineCap = ctx.lineJoin = 'round'
  parts.sort((a, b) => a[0] - b[0]).forEach(([, draw]) => draw())
  ctx.restore()
}
