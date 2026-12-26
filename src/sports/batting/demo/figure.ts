import type { Ctx } from '../../../types.ts'
import { EYE, landmarks, pose, project } from './swing.ts'
import type { Axes, Shot, Style } from './swing.ts'
import { add, cross, dot, flat, len, mix, mul, sub, unit } from './vec.ts'
import type { V } from './vec.ts'

type P = { x: number; y: number }

/** The key light, a little toward the camera so that every part has a bright middle, and a cool one from behind that lines the edges. */
const LIGHT = unit([0.42, 0.46, 0.78]), RIM = unit([-0.78, 0.42, -0.42])

/** One cross-section of a body part: its middle, its half axes, and how much its surface faces along the part (-1 back, 1 ahead). */
interface Ring { c: V; a: V; b: V; lean?: number }

/** Colours from the deepest shade to the highlight. */
type Tone = string[]

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function tone(steps: number, ...stops: string[]): Tone {
  const rgb = stops.map(s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)))
  return Array.from({ length: steps + 1 }, (_, k) => {
    const at = (k / steps) * (rgb.length - 1), i = Math.min(rgb.length - 2, Math.floor(at))
    return `rgb(${rgb[i].map((v, c) => Math.round(v + (rgb[i + 1][c] - v) * (at - i))).join()})`
  })
}

/** What the camera sees of one ring. Angles count from the point nearest to the camera. */
function section({ c, a, b, lean = 0 }: Ring, shot: Shot) {
  const la = len(a), lb = len(b), ax = mul(a, 1 / la), bx = mul(b, 1 / lb), n = cross(bx, ax)
  const out = Math.sqrt(1 - lean * lean), eye = unit(sub([0, EYE, shot.away], c))
  const vx = dot(ax, eye), vy = dot(bx, eye), mid = Math.atan2(vy, vx)
  const half = Math.acos(clamp((-lean * dot(n, eye)) / (out * Math.sqrt(vx * vx + vy * vy)), -1, 1))
  /** The visible stretch that a light reaches with at least this strength, or null. */
  const lamp = (from: V) => {
    const lx = out * dot(ax, from), ly = out * dot(bx, from), base = lean * dot(n, from), power = Math.sqrt(lx * lx + ly * ly)
    const turn = Math.atan2(ly * vx - lx * vy, lx * vx + ly * vy), best = clamp(turn, -half, half), worst = turn > 0 ? Math.max(-half, turn - Math.PI) : Math.min(half, turn + Math.PI)
    return {
      best, peak: base + power * Math.cos(turn - best), worst, low: base + power * Math.cos(turn - worst),
      lit(level: number): [number, number] | null {
        const q = (level - base) / power
        if (q >= 1) return null
        const w = q <= -1 ? Math.PI : Math.acos(q)
        if (half > 3.14) return [turn - w, turn + w]
        // The light comes around the back to the other edge as well: the dark strip in between is left out.
        if (Math.abs(turn) + w > 2 * Math.PI - half) return [-half, half]
        const lo = Math.max(-half, turn - w), hi = Math.min(half, turn + w)
        return lo < hi ? [lo, hi] : null
      },
    }
  }
  const point = (angle: number): P => {
    const x = la * Math.cos(mid + angle), y = lb * Math.sin(mid + angle), k = 1 / Math.sqrt(x * x + y * y), u = x * k, v = y * k
    const near = shot.zoom / (shot.away - c[2] - a[2] * u - b[2] * v)
    return { x: shot.x + (c[0] + a[0] * u + b[0] * v) * near, y: shot.y - (c[1] + a[1] * u + b[1] * v - EYE) * near }
  }
  const left = point(-half), right = point(half)
  const at = (angle: number) => (angle === -half ? left : angle === half ? right : point(angle))
  return {
    half, at, lean, ahead: dot(n, eye), key: lamp(LIGHT), rim: () => lamp(RIM),
    faces: (angle: number) => Math.cos(angle - mid) > -0.7,
    /** A point of the cloth by its own angle, 0 on the first axis and a quarter turn on the second, and a step to the side. Out of sight it waits at the edge. */
    on(angle: number, step = 0): P {
      const away = angle - mid
      return at(clamp(Math.atan2(Math.sin(away), Math.cos(away)) + step, -half, half))
    },
  }
}
type Section = ReturnType<typeof section>

/** Goes on from the end of the path through all points in one smooth curve. */
function curveTo(ctx: Ctx, p: P[]) {
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)]
    ctx.bezierCurveTo(b.x + (c.x - a.x) / 6, b.y + (c.y - a.y) / 6, c.x - (d.x - b.x) / 6, c.y - (d.y - b.y) / 6, c.x, c.y)
  }
}

/** Adds to the path the patch of the surface that is at least this bright. */
function patch(ctx: Ctx, rings: Section[], level: number, lamps = rings.map(r => r.key)) {
  const lit = lamps.map(l => l.lit(level))
  const from = lit.findIndex(Boolean)
  if (from < 0) return
  let to = from
  while (to + 1 < lit.length && lit[to + 1]) to++
  const at = (i: number, k: number) => rings[i].at(lit[i]![0] + (lit[i]![1] - lit[i]![0]) * k)
  // Where the patch ends between two rings it runs to a point instead of stopping short. At an open end every brighter step
  // reaches a little farther, or the dark edges of the steps below would draw a line where two parts of one stuff meet.
  const end = (i: number, next: number): P[] => {
    if (!rings[next]) {
      const m = rings[i].at(0), n = rings[2 * i - next].at(0), out = rings[i].lean ? 0 : Math.max(0, level + 0.4) * 1.6 / Math.max(1, Math.hypot(m.x - n.x, m.y - n.y))
      return [0.25, 0.5, 0.75].map(k => { const q = at(i, k); return { x: q.x + (m.x - n.x) * out, y: q.y + (m.y - n.y) * out } })
    }
    const a = rings[i].at(lamps[i].best), b = rings[next].at(lamps[next].best)
    const k = clamp((lamps[i].peak - level) / (lamps[i].peak - lamps[next].peak), 0, 1)
    return [{ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }]
  }
  let left: P[] = [], right: P[] = [], round = 0
  for (let i = from; i <= to && round <= 0; i++) {
    if (lit[i]![1] - lit[i]![0] < 6.28) {
      left.push(at(i, 0))
      right.unshift(at(i, 1))
      continue
    }
    // A round end that points at the camera shows the whole ring. From there the light goes on some way over the dark side of the next one.
    round = rings[i].lean
    const loop = Array.from({ length: 9 }, (_, n) => at(i, n / 8)), next = clamp(i + (round < 0 ? 1 : -1), 0, rings.length - 1)
    if (rings[i].ahead > 0) loop.reverse()
    ctx.moveTo(loop[0].x, loop[0].y)
    curveTo(ctx, loop)
    ctx.closePath()
    const a = rings[i].at(lamps[i].worst), b = rings[next].at(lamps[next].worst), k = clamp((lamps[i].low - level) / Math.max(1e-6, lamps[i].low - lamps[next].low), 0, 1)
    const tip = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }
    left = round < 0 ? [tip] : [...left, tip]
    right = round < 0 ? [tip] : [tip, ...right]
  }
  const far = [left[left.length - 1], ...end(to, to + 1), right[0]], near = [right[right.length - 1], ...end(from, from - 1).reverse(), left[0]]
  const sides = round < 0 ? [far, [...right, ...left.slice(1)]] : round > 0 ? [near, [...left, ...right.slice(1)]] : [left, far, right, near]
  ctx.moveTo(sides[0][0].x, sides[0][0].y)
  for (const side of sides) curveTo(ctx, side)
  ctx.closePath()
}

/** Adds a closed shape to the path. */
function shape(ctx: Ctx, points: P[]) {
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  ctx.closePath()
}

function fill(ctx: Ctx, color: string, ...shapes: P[][]) {
  ctx.beginPath()
  for (const s of shapes) shape(ctx, s)
  ctx.fillStyle = color
  ctx.fill()
}

/** A strip sewn onto the cloth: at every ring its angle and half its width as an angle. */
type Seam = [Section, number, number][]
const strip = (seam: Seam): P[] => {
  const seen = seam.filter(([s, at]) => s.faces(at))
  return [...seen.map(([s, at, w]) => s.on(at, -w)), ...seen.map(([s, at, w]) => s.on(at, w)).reverse()]
}

/** A rounded part. From ring `from` to the last but `until` its sides throw a soft shadow on what is behind and catch the light from there; the others run into the next part. */
interface Part { rings: Ring[]; from?: number; until?: number }

/** Paints parts of one stuff as a single smooth body: the brighter surface wins wherever two of them meet. */
function paint(ctx: Ctx, shot: Shot, colors: Tone, ...parts: Part[]): Section[][] {
  const all = parts.map(p => p.rings.map(r => section(r, shot)))
  ctx.save()
  ctx.globalCompositeOperation = 'source-atop'
  ctx.strokeStyle = 'rgba(10,16,26,0.1)'
  const free = parts.map(({ from = 0, until = 0 }, n) => all[n].slice(from, Math.max(from, all[n].length - until))).filter(s => s.length > 1)
  ctx.beginPath()
  for (const s of free) for (const side of [-1, 1]) s.forEach((r, i) => { const p = r.at(side * r.half); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y) })
  for (const w of [14, 10, 6, 2.5]) { ctx.lineWidth = w; ctx.stroke() }
  ctx.restore()
  colors.forEach((color, k) => {
    ctx.beginPath()
    for (const s of all) patch(ctx, s, k ? -0.4 + (1.38 * k) / (colors.length - 1) : -2)
    ctx.fillStyle = color
    ctx.fill()
  })
  ctx.fillStyle = 'rgba(196,220,244,0.3)'
  for (const level of [0.3, 0.55]) {
    ctx.beginPath()
    for (const s of free) patch(ctx, s, level, s.map(r => r.rim()))
    ctx.fill()
  }
  return all
}

/** How far along, half width, half depth, forward, inward, lean. All but the first and the last in percent of the height. */
type Row = [number, number, number, number?, number?, number?]

/** Rings from joint to joint. At a joint the ring stands halfway between the two bones, so that both share it. */
function limb(a: V, b: V, front: V, rows: Row[], k: number, inward = 0, before?: V, after?: V): Ring[] {
  const dir = unit(sub(b, a))
  // Never more than 40 degrees out of the way: a sharp elbow keeps its thickness.
  const joint = (other: V) => {
    const whole = Math.acos(clamp(dot(dir, other), -1, 1)), turn = Math.min(0.7, whole / 2)
    return whole < 0.02 ? dir : unit(add(mul(dir, Math.sin(whole - turn)), mul(other, Math.sin(turn))))
  }
  return rows.map(([u, w, d, ahead = 0, shift = 0, lean]) => {
    const axis = u === 0 && before ? joint(before) : u === 1 && after ? joint(after) : dir
    const f = unit(flat(front, axis)), s = cross(axis, f)
    return { c: add(mix(a, b, u), add(mul(f, ahead * k), mul(s, shift * inward * k))), a: mul(s, w * k), b: mul(f, d * k), lean }
  })
}

/** An egg around c: half its length along the axis, half its width, half its depth to the front. */
function egg(c: V, axis: V, front: V, long: number, w: number, d: number): Ring[] {
  const f = unit(flat(front, axis)), s = cross(axis, f)
  return [-0.97, -0.78, -0.42, 0, 0.42, 0.78, 0.97].map(q => {
    const r = Math.sqrt(1 - q * q)
    return { c: add(c, mul(axis, q * long)), a: mul(s, w * r), b: mul(f, d * r), lean: q }
  })
}

const CLOTH = tone(12, '#4b586a', '#72839a', '#a2b1c1', '#cbd4dd', '#e6ebf0', '#fafbfc')
const GREY = tone(12, '#3c444d', '#59636e', '#7d8892', '#a0a9b1', '#bdc4ca', '#d8dde1')
const SKIN = tone(8, '#5a3324', '#85523c', '#b57d5e', '#d9a582', '#efc4a2', '#fbdcc0')
const DARK = tone(5, '#0e151e', '#1a2531', '#2a3847', '#3c4e61', '#5a7087')
const HAIR = tone(2, '#0e0b0a', '#241b17', '#4a3d35')
const WOOD = tone(6, '#573817', '#855c2c', '#b98a4d', '#dcb378', '#f0d3a2', '#fff0d2')
const TEAL = ['#053a34', '#0a6259', '#109183', '#17b5a3', '#4fd6c6']
const ORANGE = ['#5a2303', '#964008', '#d65c0f', '#f97a1f', '#ffa564']
const FOLD = 'rgba(48,64,86,0.17)'

export interface Kit { jersey: Tone; helmet: Tone; trim: Tone; ink: string; number: string }
export const KIT: Record<'ideal' | 'self', Kit> = {
  ideal: { jersey: CLOTH, helmet: tone(11, ...TEAL, '#d8fffa'), trim: tone(5, ...TEAL, '#74e0d3'), ink: '#0f9e8e', number: '7' },
  self: { jersey: GREY, helmet: tone(11, ...ORANGE, '#fff0e2'), trim: tone(5, ...ORANGE, '#ffb782'), ink: '#ea6a12', number: '25' },
}

const THIGH: Row[] = [[-0.08, 4.6, 6.2, -0.7, 2], [0.1, 4.9, 6.3, -0.3, 1.8], [0.26, 5.1, 6, 0.1, 1.5], [0.45, 4.9, 5.4, 0.3, 0.8], [0.65, 4.4, 4.8, 0.3, 0.3], [0.85, 3.9, 4.1, 0.2, 0.1], [1, 3.7, 3.8, 0.2]]
const SHIN: Row[] = [[0, 3.7, 3.8, 0.2], [0.1, 3.6, 3.7, 0], [0.22, 3.8, 4, -0.5], [0.34, 3.9, 4.1, -0.7], [0.44, 3.8, 4, -0.6], [0.5, 3.3, 3.5, -0.5]]
const SOCK: Row[] = [[0.42, 2.9, 3.2, -0.6], [0.55, 2.7, 2.9, -0.5], [0.7, 2.2, 2.4, -0.2], [0.85, 1.9, 2.1, 0], [1.02, 2, 2.4, 0]]
const SLEEVE: Row[] = [[-0.175, 0.2, 0.2, 0, 0, -0.99], [-0.14, 2, 2.2, 0, 0, -0.8], [-0.05, 3.2, 3.4, 0, 0, -0.4], [0.1, 3.8, 4], [0.32, 3.7, 3.8], [0.5, 3.7, 3.8]]
const CUFF: Row[] = [[0.5, 3.72, 3.82], [0.57, 3.72, 3.82]]
const UPPER: Row[] = [[0.4, 2.6, 2.7], [0.6, 2.6, 2.7], [0.8, 2.3, 2.4], [1, 2.1, 2.2], [1.05, 1.95, 2, 0, 0, 0.42], [1.09, 1.35, 1.4, 0, 0, 0.78], [1.115, 0.3, 0.3, 0, 0, 0.98]]
const FORE: Row[] = [[-0.145, 0.3, 0.3, 0, 0, -0.98], [-0.11, 1.35, 1.4, 0, 0, -0.78], [-0.06, 1.95, 2, 0, 0, -0.42], [0, 2.1, 2.2], [0.12, 2.4, 2.4], [0.3, 2.5, 2.4], [0.5, 2.2, 2.1], [0.7, 1.8, 1.7], [0.92, 1.5, 1.4]]
const HAND: Row[] = [[-0.6, 1.75, 1.6], [-0.2, 1.7, 1.55], [0.4, 2, 1.8], [1, 2.3, 2]]

/** Along the spine from the hips (0) to the shoulders (1), half width, half depth, forward, share of the shoulders' turn, lean, drop of the front edge. */
const TRUNK = [
  [0.2, 8.5, 6.1, 0, 0, 0, 0], [0.28, 8.9, 6.6, 0.1, 0.1, 0, 0], [0.38, 8.9, 6.5, 0.2, 0.28, 0, 0], [0.5, 9, 6.5, 0.2, 0.5, 0, 0], [0.62, 9.5, 6.8, 0.3, 0.72, 0, 0], [0.74, 10.1, 7.1, 0.3, 0.9, 0, 0],
  [0.86, 10.4, 7, 0.2, 1, 0, 0], [0.95, 10.1, 6.3, 0, 1, 0.1, 0], [1.02, 8.8, 5.3, -0.3, 1, 0.4, 0.1], [1.07, 6.6, 4.4, -0.4, 1, 0.6, 0.25], [1.1, 4.6, 3.9, -0.2, 1, 0.6, 0.45],
]
const COLLAR = [[1.1, 4.6, 3.9, -0.2, 1, 0.3, 0.45], [1.125, 4.3, 3.7, -0.2, 1, 0.3, 0.45]]
/** Up the spine from the crotch to the belt, half width, half depth, forward. */
const PELVIS = [[-5.6, 1.6, 3.6, -0.5], [-4.6, 4, 5.2, -0.7], [-2.8, 7.8, 6.4, -0.9], [0, 9.4, 7, -0.8], [4, 8.9, 6.5, -0.3], [7.5, 8.3, 5.9, 0.1]]
const BELT = [[6.3, 8.65, 6.3, 0], [8.3, 8.55, 6.2, 0.1]]

/** Up from the middle of the head, half width, half depth, forward, lean. */
const FACE = [[-6.3, 0.9, 1, 3.5, -0.9], [-5.6, 1.9, 1.9, 2.9, -0.6], [-4.2, 2.8, 3, 1.9, -0.3], [-2.4, 3.5, 4, 1, -0.1], [-0.5, 3.9, 4.6, 0.5, 0], [1.5, 4, 4.9, 0.2, 0], [3.4, 4, 5, 0, 0]]
const NOSE = [[-1.9, 0.3, 0.4, 4.9, -0.8], [-1.5, 0.75, 1, 5.1, -0.4], [-0.8, 0.8, 1.2, 5.2, 0], [0.4, 0.55, 0.9, 4.9, 0.2], [2, 0.5, 0.7, 4.5, 0.2]]
const SKULL = [[-4.6, 2.6, 2.2, -2.2, -0.4], [-3, 3.5, 3.4, -1.6, -0.15], [-1, 4, 4.4, -1, 0], [1.5, 4.2, 4.9, -0.4, 0]]
const HELMET = [[0.9, 5.1, 6.4, -0.3, 0], [2.4, 5.3, 6.5, -0.3, 0.08], [4.2, 4.9, 6.1, -0.3, 0.35], [5.8, 4, 5, -0.3, 0.6], [7, 2.7, 3.4, -0.3, 0.82], [7.8, 1.2, 1.5, -0.3, 0.96], [8, 0.1, 0.1, -0.3, 0.99]]
const FLAP = [[-3.7, 0.3, 1.1, 0.5, -0.8], [-2.7, 0.7, 2.1, 0.5, -0.2], [-1, 0.8, 2.8, 0.3, 0], [0.8, 0.8, 3.2, 0.1, 0], [2, 0.7, 3.4, 0, 0]]
/** Forward from the middle of the head, half width, half thickness, up, lean. */
const BRIM = [[4, 4.9, 0.8, 2.6, 0], [6, 4.9, 0.7, 2.5, 0], [8, 4.4, 0.6, 2.2, 0], [9.6, 3.3, 0.5, 1.8, 0.2], [10.6, 1.8, 0.4, 1.4, 0.6], [11, 0.3, 0.2, 1.3, 0.95]]

/** Along the foot from its ball, half width, half height, height of the middle, lean. */
const SHOE = [[-12.2, 0.9, 1, 3, -0.8], [-11.5, 1.8, 2.2, 3.3, -0.3], [-9, 2.1, 2.9, 3.8, 0], [-6, 2.2, 2.5, 3.4, 0.05], [-3, 2.4, 1.8, 2.7, 0.1], [0, 2.6, 1.4, 2.2, 0.1]]
const TOES = [[0, 2.6, 1.4, 2.2, 0.1], [2.6, 2.5, 1.2, 1.9, 0.15], [4.6, 1.9, 0.8, 1.5, 0.4], [5.5, 0.9, 0.4, 1.2, 0.8], [5.8, 0.1, 0.1, 1.1, 0.99]]
/** Outline of the sole: along, half width. */
const SOLE = [[-12, 0.6], [-11.4, 1.6], [-9, 1.9], [-6, 2], [-3, 2.3], [0, 2.5], [2.6, 2.4], [4.4, 1.8], [5.3, 0.9], [5.6, 0]]

/** Metres from the knob, radius, lean. */
const BAT = [[0.26, 0.013, 0], [0.34, 0.0142, 0], [0.42, 0.0175, 0], [0.52, 0.024, 0], [0.62, 0.0305, 0], [0.72, 0.0335, 0], [0.79, 0.033, 0.05], [0.818, 0.029, 0.4], [0.834, 0.019, 0.75], [0.84, 0.002, 0.99]]
const GRIP = [[0, 0.018, -0.8], [0.008, 0.025, -0.2], [0.02, 0.021, 0.5], [0.035, 0.0145, 0.1], [0.12, 0.0138, 0], [0.27, 0.0142, 0]]

/** Digits as corners in a box one wide and one tall. */
const DIGITS: Record<string, [number, number][]> = {
  2: [[0, 1], [1, 1], [1, 0.4], [0.32, 0.4], [0.32, 0.2], [1, 0.2], [1, 0], [0, 0], [0, 0.6], [0.68, 0.6], [0.68, 0.8], [0, 0.8]],
  5: [[1, 1], [0, 1], [0, 0.4], [0.68, 0.4], [0.68, 0.2], [0, 0.2], [0, 0], [1, 0], [1, 0.6], [0.32, 0.6], [0.32, 0.8], [1, 0.8]],
  7: [[0, 1], [1, 1], [1, 0.76], [0.55, 0], [0.18, 0], [0.64, 0.78], [0, 0.78]],
}

/** Folds of the jersey: along the spine, angle around the body, half width. */
const FOLDS = [
  [[0.22, 2.3, 0.02], [0.35, 2.1, 0.08], [0.5, 1.8, 0.05], [0.68, 1.45, 0]], [[0.22, 1.25, 0.02], [0.32, 1.15, 0.09], [0.45, 1, 0]], [[0.22, 0.5, 0.02], [0.36, 0.62, 0.08], [0.54, 0.85, 0.04], [0.72, 1.1, 0]],
  [[0.93, 2.65, 0], [0.8, 2.4, 0.08], [0.62, 2.1, 0]], [[0.93, 0.45, 0], [0.8, 0.72, 0.08], [0.64, 1, 0]],
  [[0.22, -2.3, 0.02], [0.36, -2.05, 0.09], [0.56, -1.8, 0]], [[0.22, -0.85, 0.02], [0.35, -1, 0.08], [0.52, -1.2, 0]], [[0.93, -2.7, 0], [0.8, -2.4, 0.08], [0.62, -2.1, 0]], [[0.93, -0.5, 0], [0.8, -0.75, 0.07], [0.66, -1, 0]],
]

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
  const p = pose(style, t, shot.size), k = shot.size / 100, px = k * (shot.zoom / shot.away)
  const put = (colors: Tone, ...parts: Part[]) => paint(ctx, shot, colors, ...parts)

  const spine = (q: number): V => {
    if (q > 1) return add(p.neck, mul(p.chest.up, (q - 1) * 28.8 * k))
    const a = q * q * q, b = q * q, L = 28.8 * k
    return add(add(mul(p.hips, 2 * a - 3 * b + 1), mul(p.pelvis.up, (a - 2 * b + q) * L)), add(mul(p.neck, 3 * b - 2 * a), mul(p.chest.up, (a - b) * L)))
  }
  const shirt = ([q, w, d, ahead, turn, lean, drop]: number[]): Ring => {
    const side = unit(mix(p.pelvis.side, p.chest.side, turn)), up = unit(flat(mix(p.pelvis.up, p.chest.up, Math.min(1, q)), side)), front = cross(side, up)
    return { c: add(spine(q), mul(front, ahead * k)), a: mul(side, w * k), b: mul(add(front, mul(up, -drop)), d * k), lean }
  }
  /** The jersey at any height of the spine. */
  const cloth = (q: number): Section => {
    const i = Math.max(1, TRUNK.findIndex(r => r[0] >= q)), a = TRUNK[i - 1], b = TRUNK[i], u = (q - a[0]) / (b[0] - a[0])
    return section(shirt(a.map((v, n) => v + (b[n] - v) * u)), shot)
  }
  const stack = (c: V, { side, up, front }: Axes, rows: number[][]): Ring[] => rows.map(([h, w, d, ahead, lean]) => (
    { c: add(c, add(mul(up, h * k), mul(front, ahead * k))), a: mul(side, w * k), b: mul(front, d * k), lean }))
  /** Dark inside of a sleeve or a collar. */
  const opening = (ring: Ring) => { const s = section(ring, shot); fill(ctx, kit.jersey[0], Array.from({ length: 14 }, (_, i) => s.at((i / 7) * Math.PI))) }

  const legs = [0, 1].map(i => {
    const thigh = unit(sub(p.knee[i], p.hip[i])), shin = unit(sub(p.ankle[i], p.knee[i])), front = sub(p.knee[i], mix(p.hip[i], p.ankle[i], 0.5)), inward = i ? -1 : 1
    return {
      front, inward,
      thigh: limb(p.hip[i], p.knee[i], front, THIGH, k, inward, undefined, shin),
      shin: limb(p.knee[i], p.ankle[i], front, SHIN, k, inward, thigh),
      knee: egg(p.knee[i], unit(add(thigh, shin)), front, 3.7 * k, 3.7 * k, 3.9 * k),
    }
  })
  const trousers = (i: number): Part[] => [{ rings: legs[i].thigh, from: i ? 1 : 7, until: 1 }, { rings: legs[i].shin, from: 1 }, { rings: legs[i].knee, from: 7 }]
  /** Side stripe and creases: from the crotch over the thigh, and where the knee bends. */
  const sew = (i: number, [thigh, shin]: Section[][]) => {
    const { inward } = legs[i], out = i ? 0 : Math.PI, seam = (s: Section): [Section, number, number] => [s, out, 0.15]
    fill(ctx, kit.ink, strip([...thigh.slice(1).map(seam), ...shin.slice(1, 5).map(seam)]))
    fill(ctx, FOLD,
      strip([[thigh[1], Math.PI / 2 + inward * 0.9, 0.02], [thigh[2], Math.PI / 2 + inward * 0.3, 0.09], [thigh[3], Math.PI / 2 - inward * 0.3, 0]]),
      strip([[thigh[2], Math.PI / 2 + inward * 1.1, 0], [thigh[3], Math.PI / 2 + inward * 0.8, 0.08], [thigh[4], Math.PI / 2 + inward * 0.6, 0]]),
      strip([[thigh[4], 1.1, 0], [thigh[5], 1.5, 0.1], [thigh[6], 1.9, 0.02]]), strip([[shin[1], 2.2, 0.02], [shin[2], 1.7, 0.1], [shin[3], 1.2, 0]]),
      strip([[shin[4], 0.6, 0.02], [shin[3], 0.8, 0.1], [shin[2], 1, 0]]), strip([[shin[4], 2.6, 0.02], [shin[3], 2.4, 0.09], [shin[2], 2.3, 0]]))
  }
  const foot = (i: number) => {
    const fwd = unit(sub(p.ball[i], p.heel[i])), tip = unit(sub(p.toe[i], p.ball[i]))
    const side = unit(cross(sub(p.ankle[i], p.heel[i]), fwd)), top = cross(fwd, side), ground = sub(p.ball[i], mul(top, 0.5 * k))
    const rows = (rows: number[][], dir: V): Ring[] => rows.map(([along, w, h, up, lean]) => {
      const high = cross(dir, side)
      return { c: add(ground, add(mul(dir, along * k), mul(high, up * k))), a: mul(side, -w * k), b: mul(high, h * k), lean }
    })
    const sole = () => {
      const rim = (w: number) => SOLE.map(([along, half]) => project(shot, add(add(ground, mul(top, 0.5 * k)), add(mul(along > 0 ? tip : fwd, along * k), mul(side, half * w * k)))))
      fill(ctx, DARK[1], [...rim(1), ...rim(-1).reverse()])
      ctx.lineWidth = 0.7 * px
      ctx.strokeStyle = '#d5dce3'
      ctx.stroke()
    }
    const under = dot(top, sub([0, EYE, shot.away], ground)) < 0
    put(DARK, { rings: limb(p.knee[i], p.ankle[i], legs[i].front, SOCK, k) })
    if (!under) sole()
    const [heel, toes] = put(DARK, { rings: rows(SHOE, fwd), until: 1 }, { rings: rows(TOES, tip), from: 1 })
    for (const a of [0, Math.PI]) fill(ctx, kit.ink, strip([[heel[1], a, 0.05], [heel[2], a + 0.1, 0.12], [heel[3], a + 0.1, 0.12], [heel[4], a, 0.12], [heel[5], a, 0.1], [toes[1], a, 0]]))
    if (under) sole()
  }

  const trunk = () => {
    put(kit.jersey, { rings: TRUNK.map(shirt), until: 3 })
    fill(ctx, FOLD, ...FOLDS.map(f => strip(f.map(([q, a, w]) => [cloth(q), a, w]))))
    const side = [0.21, 0.35, 0.5, 0.65, 0.8, 0.9].map(cloth)
    fill(ctx, kit.ink, ...[0, Math.PI].map(a => strip(side.map(s => [s, a, 0.16]))))
    const print = (text: string, middle: number, low: number, tall: number) => {
      // One radian around the body is about 15 percent of the height.
      const wide = (tall * 0.62) / 15, turn = (tall * 0.8) / 15
      return [...(cloth(low).faces(middle) ? text : '')].map((c, n) => DIGITS[c].flatMap(([x, y], i, all) => {
        const [x2, y2] = all[(i + 1) % all.length]
        return [0, 1 / 3, 2 / 3].map(u => cloth(low + ((y + (y2 - y) * u) * tall) / 28.8).on(middle, -(x + (x2 - x) * u - 0.5) * wide - (n - (text.length - 1) / 2) * turn))
      }))
    }
    fill(ctx, kit.ink, ...print(kit.number, -Math.PI / 2, 0.4, 11), ...print(kit.number, Math.PI / 2 - 0.42, 0.36, 5))
    const buttons = [0.21, 0.4, 0.6, 0.8, 1, 1.09].map(cloth)
    fill(ctx, 'rgba(48,64,86,0.4)', strip(buttons.map(s => [s, Math.PI / 2, 0.012])))
    put(kit.trim, { rings: COLLAR.map(shirt), from: 9 })
    put(kit.trim, { rings: stack(p.hips, p.pelvis, BELT) })
  }

  const upperArm = (i: number) => {
    const front = sub(p.elbow[i], mix(p.shoulder[i], p.wrist[i], 0.5)), root = mix(p.shoulder[i], p.neck, 0.08)
    const cuff = limb(root, p.elbow[i], front, CUFF, k)
    opening(cuff[1])
    put(SKIN, { rings: limb(p.shoulder[i], p.elbow[i], front, UPPER, k), until: 4 })
    put(kit.jersey, { rings: limb(root, p.elbow[i], front, SLEEVE, k), from: 3 })
    put(kit.trim, { rings: cuff })
  }
  const foreArm = (i: number) => put(SKIN, { rings: limb(p.elbow[i], p.wrist[i], sub(p.elbow[i], mix(p.shoulder[i], p.wrist[i], 0.5)), FORE, k), from: 4 })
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

  const { side, up, front } = p.face
  const faceAt = (f: number, u: number, s: number) => project(shot, add(p.head, mul(add(add(mul(front, f), mul(up, u)), mul(side, s)), k)))
  const nearSide = side[2] > 0 ? 1 : -1
  const flap = (s: number): Part => ({ rings: stack(add(p.head, mul(side, 4.6 * s * k)), p.face, FLAP) })
  const neck = () => {
    opening(shirt(COLLAR[1]))
    put(kit.trim, flap(-nearSide))
    put(SKIN, { rings: limb(spine(1.02), add(p.head, mul(add(mul(front, 0.4), mul(up, -3.2)), k)), p.chest.front, [[0, 3.6, 3.5], [0.5, 3.1, 3.2], [1, 3.1, 3.4]], k) })
  }
  const head = () => {
    put(HAIR, { rings: stack(p.head, p.face, SKULL) })
    put(SKIN, { rings: stack(p.head, p.face, FACE) }, { rings: stack(p.head, p.face, NOSE), from: 9 })
    ctx.lineWidth = 0.32 * px
    const line = (color: string, ...points: P[]) => { ctx.strokeStyle = color; ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y); curveTo(ctx, points); ctx.stroke() }
    for (const s of [-1, 1]) {
      // An eye is drawn while its side of the face can be seen.
      if (front[2] * 0.75 + side[2] * s * 0.66 < 0.12) continue
      fill(ctx, '#f6f1ec', [faceAt(5.1, 0.35, 0.9 * s), faceAt(5, 0.85, 1.6 * s), faceAt(4.3, 0.45, 2.6 * s), faceAt(4.9, 0.1, 1.7 * s)])
      fill(ctx, '#1a1310', [faceAt(5.1, 0.85, 1.3 * s), faceAt(4.9, 0.85, 2 * s), faceAt(4.9, 0.05, 2 * s), faceAt(5.1, 0.05, 1.3 * s)])
      line('#3a2820', faceAt(5.2, 1.3, 0.7 * s), faceAt(5, 1.75, 1.7 * s), faceAt(4.2, 1.4, 2.8 * s))
    }
    line('rgba(110,52,42,0.8)', ...[[4.6, -1.5], [5.1, -0.8], [5.3, 0], [5.1, 0.8], [4.6, 1.5]].map(([f, s]) => faceAt(f, -3.3, s)))
    const tilt = 0.25, dome = { side, up: add(mul(up, Math.cos(tilt)), mul(front, -Math.sin(tilt))), front: add(mul(front, Math.cos(tilt)), mul(up, Math.sin(tilt))) }
    put(kit.helmet, { rings: stack(p.head, dome, HELMET) }, flap(nearSide))
    put(kit.trim, { rings: BRIM.map(([f, w, h, u, lean]) => ({ c: add(p.head, mul(add(mul(front, f), mul(up, u)), k)), a: mul(side, -w * k), b: mul(up, h * k), lean })) })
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

  // Far to near. Depth counts from the neck toward the camera, in percent of the height.
  const depth = (...v: V[]) => v.reduce((sum, a) => sum + a[2] - p.neck[2], 0) / v.length / k
  const near = depth(p.knee[1], p.hip[1]) >= depth(p.knee[0], p.hip[0]) ? 1 : 0
  const parts: [number, () => void][] = [
    [-9, () => {
      const far = 1 - near, seat = { rings: stack(p.hips, p.pelvis, PELVIS), from: 3 }
      foot(far)
      // Side by side both legs melt into the hips. Seen from the side one covers the other.
      if (p.pelvis.front[2] > 0.6) {
        foot(near)
        const [thigh, shin, , thigh2, shin2] = put(CLOTH, ...trousers(far), ...trousers(near), seat)
        sew(far, [thigh, shin])
        sew(near, [thigh2, shin2])
      } else {
        sew(far, put(CLOTH, ...trousers(far)))
        foot(near)
        sew(near, put(CLOTH, ...trousers(near), seat))
      }
    }],
    [-0.1, neck], [0, trunk], [0.1, head],
  ]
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
