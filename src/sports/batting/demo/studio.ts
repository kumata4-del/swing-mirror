import type { Ctx } from '../../../types.ts'
import { EYE, pose, project } from './swing.ts'
import type { Shot, Style } from './swing.ts'
import { add, mul } from './vec.ts'
import type { V } from './vec.ts'

/** Metres in the room: the back wall, the front edge and near side of home plate, the lines of the batter's box around it. */
const WALL = -3.2, PLATE = { x: 0.1, z: 0.62, wide: 0.432 }
const BOX = { left: -1.03, right: 0.8, deep: 1.22, gap: 0.152, line: 0.1 }
/** Far beyond the picture, because a pane can be wider than it. */
const WIDE = 4000

function polygon(ctx: Ctx, shot: Shot, y: number, points: [number, number][]) {
  points.forEach(([x, z], i) => {
    const p = project(shot, [x, y, z])
    if (i) ctx.lineTo(p.x, p.y)
    else ctx.moveTo(p.x, p.y)
  })
  ctx.closePath()
}

/** An empty batting studio: dim wall with a measuring grid, a pool of light on the floor, chalk lines and home plate. */
export function drawStudio(ctx: Ctx, shot: Shot) {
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

/** Soft shadows where the batter touches the ground. They fade as a foot leaves it. */
export function drawShadows(ctx: Ctx, shot: Shot, style: Style, t: number) {
  const p = pose(style, t, shot.size), k = shot.size / 100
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

/** Leaving speed in metres per second and angle in degrees: a bad swing does not send a line drive. */
const HIT: Record<Style, [number, number]> = { ideal: [43, 17], lunge: [30, -9], door: [27, 34], bob: [28, 47] }

/** The ball on its way in from the pitcher and out again, with a short streak. */
export function drawBall(ctx: Ctx, shot: Shot, style: Style, t: number) {
  if (Math.abs(t) > 0.3) return
  const { knob, bat } = pose(style, 0, shot.size), [speed, angle] = HIT[style]
  const meet = add(add(knob, mul(bat, 0.7)), [0.07, 0, 0]), out: V = [speed * Math.cos(angle * Math.PI / 180), speed * Math.sin(angle * Math.PI / 180), -4]
  const where = (s: number) => project(shot, add(meet, mul(s < 0 ? [-36, -3.4, 0] : out, s)))
  const at = where(t), tail = where(t < 0 ? t - 0.012 : Math.max(0, t - 0.012)), r = 0.037 * shot.zoom / (shot.away - meet[2])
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
