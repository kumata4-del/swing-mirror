import type { Ctx } from '../../types.ts'
import { EYE, project } from './motion.ts'
import type { Body, Shot } from './motion.ts'
import type { V } from './vec.ts'

/** Where the back wall stands, in metres. */
const WALL = -3.2
/** Far beyond the picture, because a pane can be wider than it. */
const WIDE = 4000

/** A path through points on the level y. */
export function polygon(ctx: Ctx, shot: Shot, y: number, points: [number, number][]) {
  points.forEach(([x, z], i) => {
    const p = project(shot, [x, y, z])
    if (i) ctx.lineTo(p.x, p.y)
    else ctx.moveTo(p.x, p.y)
  })
  ctx.closePath()
}

/** An empty studio: a dim wall with a measuring grid and a pool of light on the floor. */
export function drawRoom(ctx: Ctx, shot: Shot) {
  const base = project(shot, [0, 0, WALL]).y, feet = project(shot, [0.1, 0, 0]), metre = shot.zoom / (shot.away - WALL)
  const wall = ctx.createRadialGradient(feet.x, base - 1.15 * metre, 0, feet.x, base - 1.15 * metre, 3.6 * metre)
  wall.addColorStop(0, '#1e2935')
  wall.addColorStop(0.45, '#151d26')
  wall.addColorStop(1, '#0d1117')
  ctx.fillStyle = wall
  ctx.fillRect(feet.x - WIDE, base - WIDE, 2 * WIDE, 2 * WIDE)
  for (const [step, strength] of [[0.25, 0.035], [1, 0.07]]) {
    ctx.beginPath()
    for (let x = -4; x <= 4; x += step) {
      ctx.moveTo(shot.x + x * metre, base - 4 * metre)
      ctx.lineTo(shot.x + x * metre, base)
    }
    for (let y = step; y <= 4; y += step) {
      ctx.moveTo(shot.x - 4 * metre, base - y * metre)
      ctx.lineTo(shot.x + 4 * metre, base - y * metre)
    }
    ctx.lineWidth = 1
    ctx.strokeStyle = `rgba(150,185,220,${strength})`
    ctx.stroke()
  }

  ctx.save()
  ctx.translate(feet.x, feet.y)
  ctx.scale(1, 0.3)
  const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, 760)
  pool.addColorStop(0, '#33404e')
  pool.addColorStop(0.4, '#222c37')
  pool.addColorStop(1, '#10161d')
  ctx.fillStyle = pool
  ctx.fillRect(-WIDE, (base - feet.y) / 0.3, 2 * WIDE, WIDE)
  ctx.restore()
}

/** Soft shadows where an athlete touches the ground. They fade as a foot leaves it. */
export function drawShadows(ctx: Ctx, shot: Shot, p: Body) {
  const k = shot.size / 100
  const spot = ([x, y, z]: V, radius: number, strength: number) => {
    const at = project(shot, [x, 0, z]), scale = shot.zoom / (shot.away - z), r = (radius + y * 0.5) * scale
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

/** A baseball with a short streak back to where it was a moment ago, as big as it looks at the depth z. */
export function drawBaseball(ctx: Ctx, shot: Shot, now: V, before = now, z = now[2]) {
  const at = project(shot, now), tail = project(shot, before), r = 0.037 * shot.zoom / (shot.away - z)
  const dx = tail.x - at.x, dy = tail.y - at.y, far = Math.hypot(dx, dy)
  if (far > 1) {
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
  const skin = ctx.createRadialGradient(at.x + r * 0.35, at.y - r * 0.4, 0, at.x, at.y, r)
  skin.addColorStop(0, '#ffffff')
  skin.addColorStop(0.6, '#e3e8ed')
  skin.addColorStop(1, '#8996a4')
  ctx.beginPath()
  ctx.arc(at.x, at.y, r, 0, Math.PI * 2)
  ctx.fillStyle = skin
  ctx.fill()
  ctx.beginPath()
  ctx.arc(at.x - r * 1.05, at.y, r * 0.85, -0.75, 0.75)
  ctx.moveTo(at.x + r * 1.05 - r * 0.85 * Math.cos(0.75), at.y + r * 0.85 * Math.sin(0.75))
  ctx.arc(at.x + r * 1.05, at.y, r * 0.85, Math.PI - 0.75, Math.PI + 0.75)
  ctx.lineWidth = r * 0.12
  ctx.strokeStyle = '#d04a3c'
  ctx.stroke()
}
