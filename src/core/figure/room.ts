import type { Ctx } from '../../types.ts'
import { EYE, project } from './motion.ts'
import type { Body, Shot } from './motion.ts'
import type { V } from './vec.ts'

/** Where the back wall stands, in metres. */
const WALL = -3.2
/** Far beyond the picture, because a pane can be wider than it. */
const WIDE = 4000

/** A path through points on the ground or so far above it. */
export function polygon(ctx: Ctx, shot: Shot, above: number, points: [number, number][]) {
  points.forEach(([x, z], i) => {
    const p = project(shot, [x, above + (shot.floor?.(x, z) ?? 0), z])
    if (i) ctx.lineTo(p.x, p.y)
    else ctx.moveTo(p.x, p.y)
  })
  ctx.closePath()
}

/** A flat white plate on the ground, `high` metres thick. */
export function drawPlate(ctx: Ctx, shot: Shot, high: number, points: [number, number][]) {
  for (const y of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
    ctx.beginPath()
    polygon(ctx, shot, y * high, points)
    ctx.fillStyle = y < 1 ? '#75757f' : '#dcdce2'
    ctx.fill()
  }
}

/** An empty studio: slate that goes from the floor into the wall without an edge, and a grid on the floor that fades away from the athlete. */
export function drawRoom(ctx: Ctx, shot: Shot) {
  const base = project(shot, [0, 0, WALL]).y, feet = project(shot, [0.1, 0, 0]), metre = shot.zoom / shot.away
  const wall = ctx.createRadialGradient(feet.x, base - 0.9 * metre, 0, feet.x, base - 0.9 * metre, 3 * metre)
  wall.addColorStop(0, '#3b3b47')
  wall.addColorStop(1, '#1f1f27')
  ctx.fillStyle = wall
  ctx.fillRect(feet.x - WIDE, base - WIDE, 2 * WIDE, 2 * WIDE)
  const floor = ctx.createLinearGradient(0, base - 0.12 * metre, 0, feet.y + 0.3 * metre)
  floor.addColorStop(0, 'rgba(22,22,29,0)')
  floor.addColorStop(0.35, 'rgba(22,22,29,0.55)')
  floor.addColorStop(1, 'rgba(22,22,29,0.2)')
  ctx.fillStyle = floor
  ctx.fillRect(feet.x - WIDE, base - 0.12 * metre, 2 * WIDE, WIDE)

  const lines = ctx.createRadialGradient(feet.x, feet.y, 0, feet.x, feet.y, 2.6 * metre)
  lines.addColorStop(0, 'rgba(206,208,224,0.3)')
  lines.addColorStop(1, 'rgba(206,208,224,0)')
  // Where the ground is not level the lines follow it, and what lies behind a rise is hidden: from the camera on, every point has to be higher in the picture than those before it.
  const top = Array.from({ length: 81 }, () => Infinity), rows = Array.from({ length: 73 }, (_, i) => top.map((_, n) => {
    const x = n / 10 - 4, z = 4 - i / 10, p = project(shot, [x, shot.floor?.(x, z) ?? 0, z]), seen = p.y < top[n]
    if (seen) top[n] = p.y
    return { ...p, seen }
  }))
  ctx.beginPath()
  const line = (points: typeof rows[0]) => points.forEach((p, i) => { if (p.seen && points[i - 1]?.seen) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y) })
  for (let i = 0; i < 73; i += 4) line(rows[i])
  for (let n = 0; n < 81; n += 4) line(rows.map(row => row[n]))
  ctx.lineWidth = 1.2
  ctx.strokeStyle = lines
  ctx.stroke()
}

/** Soft shadows where an athlete touches the ground. They fade as a foot leaves it. */
export function drawShadows(ctx: Ctx, shot: Shot, p: Body) {
  const k = shot.size / 100
  const spot = ([x, high, z]: V, radius: number, strength: number) => {
    const floor = shot.floor?.(x, z) ?? 0, y = Math.max(0, high - floor), at = project(shot, [x, floor, z]), scale = shot.zoom / (shot.away - z), r = (radius + y * 0.5) * scale
    const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, r)
    shade.addColorStop(0, `rgba(3,6,10,${strength / (1 + y * 9)})`)
    shade.addColorStop(1, 'rgba(3,6,10,0)')
    ctx.save()
    ctx.translate(at.x, at.y)
    ctx.scale(1, (1.25 * EYE) / (shot.away - z))
    ctx.fillStyle = shade
    ctx.fillRect(-r, -r, 2 * r, 2 * r)
    ctx.restore()
  }
  spot([p.hips[0], 0, p.hips[2] + 8 * k], 0.85, 0.5)
  for (const i of [0, 1]) for (const v of [p.heel[i], p.ball[i], p.toe[i]]) spot(v, 0.13, 0.6)
}
