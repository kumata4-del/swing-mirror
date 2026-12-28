import { ATHLETE } from './athlete.data.ts'
import type { Axes, Body } from './motion.ts'
import { round } from './solid.ts'
import type { Solid } from './solid.ts'
import { add, cross, dot, flat, len, mix, mul, sub, unit } from './vec.ts'
import type { V } from './vec.ts'

/** What the triangles in the asset belong to. */
const STUFFS = ['shirt', 'trousers', 'belt', 'sleeve', 'glove', 'skin', 'shoe', 'sole', 'helmet', 'trim', 'cap', 'leather', 'lace']
/** How light the clay of each athlete is. */
export const CLAY = { ideal: 0.85, self: 0.55 }

/** The middle of the ball that the second hand of a fielder holds, from the middle of the palm along its side, up and front, in percent of the standing height. */
export const HELD = ATHLETE.rest.held as V

/** A rotation as a quaternion: x, y, z, w. */
type Q = [number, number, number, number]
const after = (a: Q, b: Q): Q => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
]
const back = (q: Q): Q => [-q[0], -q[1], -q[2], q[3]]
const spin = (q: Q, v: V): V => {
  const u: V = [q[0], q[1], q[2]], t = mul(cross(u, v), 2)
  return add(add(v, mul(t, q[3])), cross(u, t))
}
const scaled = (q: number[]): Q => { const s = 1 / Math.hypot(...q); return [q[0] * s, q[1] * s, q[2] * s, q[3] * s] }
/** The shortest turn from one direction to another. */
const lead = (a: V, b: V): Q => { const c = cross(a, b); return scaled([...c, 1 + dot(a, b)]) }
const about = (axis: V, angle: number): Q => { const s = Math.sin(angle / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)] }
/** The part `t` of the shorter way from one rotation to another. */
function part(a: Q, b: Q, t: number): Q {
  const d = after(b, back(a)), sign = d[3] < 0 ? -1 : 1, sin = Math.hypot(d[0], d[1], d[2])
  return sin < 1e-9 ? a : after(about([d[0] / sin, d[1] / sin, d[2] / sin], 2 * Math.atan2(sin * sign, d[3] * sign) * t), a)
}
/** The rotation that turns the axes of the room into these. */
function from({ side: x, up: y, front: z }: Axes): Q {
  const w = 1 + x[0] + y[1] + z[2]
  if (w > 1) return scaled([y[2] - z[1], z[0] - x[2], x[1] - y[0], w])
  if (x[0] > y[1] && x[0] > z[2]) return scaled([1 + x[0] - y[1] - z[2], x[1] + y[0], z[0] + x[2], y[2] - z[1]])
  if (y[1] > z[2]) return scaled([x[1] + y[0], 1 + y[1] - x[0] - z[2], y[2] + z[1], z[0] - x[2]])
  return scaled([z[0] + x[2], y[2] + z[1], 1 + z[2] - x[0] - y[1], x[1] - y[0]])
}
/** Axes from a direction and one that lies roughly square to it. */
const frame = (front: V, top: V): Axes => { const f = unit(front), side = unit(cross(top, f)); return { side, up: cross(f, side), front: f } }

const step = (t: number) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k) }

/** Bones on the middle of the body, then those of the first side, then those of the second. */
const MIDDLE = 9, SIDE = 30, BONES = MIDDLE + 2 * SIDE
/** Where the bones of the spine lie between the hips and the shoulders, and how much of the turn of the chest each of them has. */
const SPINE = [[0.15, 0], [0.32, 0.17], [0.5, 0.42], [0.68, 0.7], [0.85, 0.92], [1, 1]]

/** Half the length of a shoe that rolls around the ball of the foot, in percent of the standing height. */
const ROLL = 2.5

type Hands = [Axes, Axes]

/** One pose as rotations from the stance in the asset, where each bone hangs, what it is stretched along, and how much of the folds of the stance is left there. */
interface Bone { q: Q; was: V; now: V; along?: V; by?: number; worn?: number }

function rig(rest: Body, restHands: Hands, p: Body, hands: Hands): Bone[] {
  const bones: Bone[] = [], pelvis = from(p.pelvis), chest = from(p.chest), face = from(p.face)
  const spine = (b: Body, q: number) => {
    const L = len(sub(rest.neck, rest.hips)), u = q * q * q, v = q * q
    return add(add(mul(b.hips, 2 * u - 3 * v + 1), mul(b.pelvis.up, (u - 2 * v + q) * L)), add(mul(b.neck, 3 * v - 2 * u), mul(b.chest.up, (u - v) * L)))
  }
  for (const [at, share] of SPINE) bones.push({ q: part(pelvis, chest, share), was: spine(rest, at), now: spine(p, at) })
  for (const s of [1 / 3, 2 / 3, 1]) bones.push({ q: part(chest, face, s), was: mix(rest.neck, rest.head, s), now: mix(p.neck, p.head, s) })

  /** Helpers around a joint that take a third and two thirds of the bend. */
  const thirds = (a: Q, b: Q, [was, now]: [V, V]) => [1 / 3, 2 / 3].map((s): Bone => ({ q: part(a, b, s), was, now }))
  /** Two bones and the hinge between them, `first` and `second` segments. The first starts out like `q0`, the second ends like `end`, turned by half a round to either side of `usual`. `point` is where the hinge points, if that is known. */
  const limb = (a: [V, V], b: [V, V], c: [V, V], q0: Q, end: Q, first: number, second: number, usual = 0, point?: V) => {
    const [oneWas, one] = a.map((v, i) => unit(sub(b[i], v))), [twoWas, two] = b.map((v, i) => unit(sub(c[i], v)))
    const hinge = [0, 1].map(i => flat(sub(b[i], mix(a[i], c[i], 0.5)), i ? one : oneWas)), long = len(sub(c[1], a[1]))
    const start = after(lead(spin(q0, oneWas), one), q0), ref = unit(spin(start, hinge[0]))
    // The straighter the limb, the less its hinge says about how it is turned.
    const sure = point ? 1 : Math.min(1, Math.max(0, len(hinge[1]) / long * 8 - 0.3)), way = point ? unit(flat(point, one)) : len(hinge[1]) > 1e-9 ? unit(hinge[1]) : ref
    let twist = Math.atan2(sure * dot(cross(ref, way), one), sure * dot(ref, way) + 1 - sure), turn = 0, bend = q0, next = q0
    // The arms of a pitcher turn further to this side than to the other.
    if (point && twist < -Math.PI / 2) twist += 2 * Math.PI
    const last = after(lead(spin(end, twoWas), two), end), slack = Math.min(1, Math.max(0, 2.2 - 1.2 * Math.acos(Math.min(1, dot(one, two))))) / 2
    for (const share of [slack, 0]) {
      bend = after(about(one, twist), start)
      next = after(lead(spin(bend, twoWas), two), bend)
      const left = after(last, back(next))
      turn = 2 * Math.atan2(left[0] * two[0] + left[1] * two[1] + left[2] * two[2], left[3])
      if (turn > usual + Math.PI) turn -= 2 * Math.PI
      if (turn < usual - Math.PI) turn += 2 * Math.PI
      // As long as the hinge is not bent much, both halves of the limb share what there is to turn.
      twist += share * (turn - twist)
    }
    const segments = (count: number, turned: number, axis: V, first: Q, [was, now]: [V, V], along: V, by: number) => Array.from({ length: count }, (_, i): Bone => ({ q: after(about(axis, turned * i / (count - 1)), first), was, now, along, by }))
    const upper = segments(first, twist, one, start, a, oneWas, len(sub(b[1], a[1])) / len(sub(b[0], a[0]))), lower = segments(second, turn, two, next, b, twoWas, len(sub(c[1], b[1])) / len(sub(c[0], b[0])))
    return { start, last, bones: [...upper, { q: part(bend, next, 0.5), was: b[0], now: b[1] }, ...lower] }
  }
  for (const i of [0, 1]) {
    const pair = (name: 'shoulder' | 'elbow' | 'wrist' | 'hand' | 'hip' | 'knee' | 'ankle' | 'ball'): [V, V] => [rest[name][i], p[name][i]]
    const [shoulder, elbow, wrist, hand, hip, knee, ankle, ball] = [pair('shoulder'), pair('elbow'), pair('wrist'), pair('hand'), pair('hip'), pair('knee'), pair('ankle'), pair('ball')]
    const root = mul(sub(rest.shoulder[i], rest.neck), 0.15), was = sub(sub(rest.shoulder[i], rest.neck), root), now = sub(sub(p.shoulder[i], p.neck), spin(chest, root))
    const clavicle = after(lead(unit(spin(chest, was)), unit(now)), chest)
    // The fingers hold the handle square, the back of the hand leans with the wrist.
    const fist = after(from(hands[i]), back(from(restHands[i]))), [leanWas, lean] = [0, 1].map(n => unit(sub(hand[n], wrist[n]))), palm = after(lead(spin(fist, leanWas), lean), fist)
    // Palms turn up further than down: around contact both forearms reach half a round that way, and must not jump to the other end of it.
    const arm = limb(shoulder, elbow, wrist, chest, palm, 4, 5, i && !p.point ? 1 : -1, p.point?.[i])
    // Folds that a raised arm has pulled are gone when it points elsewhere.
    const worn = 1 - 0.45 * step(Math.acos(Math.min(1, dot(spin(back(chest), unit(sub(p.elbow[i], p.shoulder[i]))), unit(sub(rest.elbow[i], rest.shoulder[i]))))) * 1.4 - 0.4)
    bones.push(...[{ q: clavicle, was: shoulder[0], now: shoulder[1] }, ...thirds(clavicle, arm.start, shoulder), ...arm.bones].map(b => ({ ...b, worn })))
    bones.push(...thirds(arm.last, palm, wrist), { q: palm, was: hand[0], now: hand[1] }, { q: fist, was: hand[0], now: hand[1] })
    const [soleWas, sole] = [rest, p].map(b => frame(sub(b.ball[i], b.heel[i]), sub(b.ankle[i], b.ball[i]))), foot = after(from(sole), back(from(soleWas)))
    const [toesWas, toes] = [rest, p].map((b, n) => { const side = (n ? sole : soleWas).side, f = unit(sub(b.toe[i], b.ball[i])); return frame(f, cross(f, side)) }), level = after(from(toes), back(from(toesWas)))
    const leg = limb(hip, knee, ankle, pelvis, foot, 3, 3)
    // The folds behind the knee and below it go as the leg gets straight.
    const bent = step(Math.acos(Math.min(1, dot(unit(sub(p.knee[i], p.hip[i])), unit(sub(p.ankle[i], p.knee[i]))))) * 1.4)
    // The tip of the sole is bent up, so the toes need not come down all the way.
    const toe = part(foot, level, 0.9)
    // The sole rolls along an arc that touches the lines of the foot and of the toes.
    const ahead = [soleWas.front, spin(toe, soleWas.front)], roll = (n: number, s: number) => add(ball[n], add(mul((n ? sole : soleWas).front, -ROLL * (1 - s) ** 2), mul(ahead[n], ROLL * s * s)))
    bones.push(...thirds(pelvis, leg.start, hip), ...leg.bones.map((b, n) => n < 3 ? b : { ...b, worn: 0.3 + 0.7 * bent }), { q: foot, was: ankle[0], now: ankle[1] })
    for (const s of [1 / 3, 2 / 3]) bones.push({ q: part(foot, toe, s), was: roll(0, s), now: roll(1, s) })
    bones.push({ q: toe, was: ball[0], now: ball[1] })
  }
  return bones
}

/** Cloth that evens itself out: its corners, how readily each gives way, where the list of its neighbours starts, and those. */
interface Cloth { ids: Uint16Array; give: Float32Array; first: Uint32Array; near: Uint16Array }
/**
 * Corners in the stance of the asset, in percent of the standing height, with the four bones each follows and how much. `fold` is what the evening takes away from a corner
 * there, `fine` what its normal has beyond the triangles around it, `hem` the corners of the trousers that hang over a shoe, those of the first side in front,
 * `grip` those of the gloves in the same order, `freed` how far each has moved once the hand has let go.
 */
interface Skin { at: Float32Array; fine: Float32Array; fold: Float32Array; open: Float32Array; bone: Uint8Array; share: Float32Array; faces: Uint16Array; cloth: Cloth; hem: number[][]; grip: number[][]; freed: Float32Array }

/** Moves every corner of the cloth toward the middle of its neighbours, a few times over: what the bones have crumpled in a crease is spread out again. */
function even(at: Float32Array, { ids, give, first, near }: Cloth) {
  for (let pass = 0; pass < 12; pass++) for (let n = 0; n < ids.length; n++) {
    const i = ids[n], from = first[n], to = first[n + 1], g = give[n] / (to - from), k = 1 - give[n]
    let x = 0, y = 0, z = 0
    for (let j = from; j < to; j++) {
      const o = near[j]
      x += at[o]
      y += at[o + 1]
      z += at[o + 2]
    }
    at[i] = k * at[i] + g * x
    at[i + 1] = k * at[i + 1] + g * y
    at[i + 2] = k * at[i + 2] + g * z
  }
}
/** The athlete with a helmet around a handle and as a fielder: what is on them and the axes of their hands in the stance. */
interface Asset { skins: [Skin, Skin]; rest: Body; hands: [Hands, Hands] }

function load(): Asset {
  const { corners: n, freed: m, runs, box, rest, data } = ATHLETE, bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)), count = runs.reduce((sum, r) => sum + r[1], 0)
  let from = 0
  const next = (size: number) => bytes.buffer.slice(from, from += size)
  const at16 = new Uint16Array(next(6 * n)), freed16 = new Uint16Array(next(6 * m)), half = new Uint16Array(next(6 * count)), normal16 = new Int16Array(next(6 * n)), open8 = new Uint8Array(next(n)), bone8 = new Uint8Array(next(4 * n)), share8 = new Uint8Array(next(4 * n)), give8 = new Uint8Array(next(n))
  /** Both halves of what everybody shows, whose third number is 0, and of what only this one does: 1 with the helmet, 2 the fielder, of whom 3 is only on the first side and 4 only on the second. */
  const skin = (who: number): Skin => {
    const faces: number[] = [], stuff: number[] = [], source: number[] = [], ids = [new Map<number, number>(), new Map<number, number>()]
    // Corners on the middle of the body belong to both halves.
    const id = (i: number, side: number) => {
      const map = ids[at16[3 * i] === box[0] ? 0 : side]
      let j = map.get(i)
      if (j === undefined) map.set(i, j = source.push(at16[3 * i] === box[0] ? 2 * i : 2 * i + side) - 1)
      return j
    }
    let start = 0
    for (const [what, size, when] of runs) {
      const sides = !when || when === who ? [0, 1] : who === 2 && when > 2 ? [when - 3] : []
      for (let k = 3 * start; k < 3 * (start + size); k += 3) for (const side of sides) {
        faces.push(id(half[k + 2 * side], side), id(half[k + 1], side), id(half[k + 2 - 2 * side], side))
        stuff.push(what)
      }
      start += size
    }
    const all = source.length, at = new Float32Array(3 * all), normal = new Float32Array(3 * all), open = new Float32Array(all), freed = new Float32Array(3 * all), bone = new Uint8Array(4 * all), share = new Float32Array(4 * all)
    source.forEach((from, j) => {
      const i = from >> 1, side = from & 1
      for (let c = 0; c < 3; c++) {
        const sign = side && !c ? -1 : 1
        at[3 * j + c] = (at16[3 * i + c] - box[c]) * box[3] * sign
        if (i >= n - m) freed[3 * j + c] = (freed16[3 * (i - n + m) + c] - at16[3 * i + c]) * box[3] * sign
        normal[3 * j + c] = normal16[3 * i + c] / 32767 * sign
      }
      open[j] = open8[i] / 255
      for (let c = 0; c < 4; c++) {
        const b = bone8[4 * i + c]
        bone[4 * j + c] = side && b >= MIDDLE ? b + SIDE : b
        share[4 * j + c] = share8[4 * i + c] / 255
      }
    })
    const near = source.map(() => new Set<number>()), loose = source.flatMap((from, j) => give8[from >> 1] ? [3 * j] : [])
    for (let f = 0; f < faces.length; f++) near[faces[f]].add(3 * faces[f % 3 ? f - 1 : f + 2]).add(3 * faces[f % 3 === 2 ? f - 2 : f + 1])
    const first = new Uint32Array(loose.length + 1), lists = loose.map(i => [...near[i / 3]])
    lists.forEach((list, n) => { first[n + 1] = first[n] + list.length })
    const cloth: Cloth = { ids: new Uint16Array(loose), give: Float32Array.from(loose, i => give8[source[i / 3] >> 1] / 255), first, near: new Uint16Array(lists.flat()) }
    const fold = at.slice(), fine = new Float32Array(3 * all), solid = { at, normal: fine, faces: new Uint16Array(faces) }
    even(fold, cloth)
    round(solid)
    for (let i = 0; i < 3 * all; i++) {
      fold[i] = at[i] - fold[i]
      fine[i] = normal[i] - fine[i]
    }
    /** The corners of these stuffs on each side for which that is true. */
    const some = (names: string[], fits: (j: number) => boolean) => { const all = new Set(faces.filter((_, f) => names.includes(STUFFS[stuff[(f / 3) | 0]]))); return [1, -1].map(sign => [...all].filter(j => at[3 * j] * sign > 0 && fits(j))) }
    const hem = some(['trousers', 'trim'], j => give8[source[j] >> 1] > 0 && at[3 * j + 1] < rest.ankle[1] + 6), grip = some(['glove'], () => true)
    return { at, fine, fold, open, bone, share, faces: solid.faces, cloth, hem, grip, freed }
  }
  const pair = (v: number[]): [V, V] => [[v[0], v[1], v[2]], [-v[0], v[1], v[2]]], still: Axes = { side: [1, 0, 0], up: [0, 1, 0], front: [0, 0, 1] }
  const fist = (m: number): Axes => {
    const [up, front] = [rest.up, rest.front].map((v): V => [v[0] * m, v[1], v[2]])
    return { side: cross(up, front), up, front }
  }
  const y = rest.hip[1], neck: V = [0, rest.shoulder[1], 0]
  const body: Body = {
    hips: [0, y, 0], pelvis: still, neck, chest: still, head: [0, neck[1] + 11, 0], face: still,
    hip: pair(rest.hip), knee: pair(rest.knee), ankle: pair(rest.ankle), heel: pair(rest.heel), ball: pair(rest.ball), toe: pair(rest.toe),
    shoulder: pair(rest.shoulder), elbow: pair(rest.elbow), wrist: pair(rest.wrist), hand: pair(rest.hand),
  }
  // The hand of a fielder goes on straight from the arm.
  const straight = (i: number): Axes => {
    const front = unit(sub(body.hand[i], body.wrist[i])), up = unit(flat(fist(1 - 2 * i).up, front))
    return { side: cross(up, front), up, front }
  }
  return { skins: [skin(1), skin(2)], rest: body, hands: [[fist(1), fist(-1)], [straight(0), straight(1)]] }
}

let asset: Asset | undefined
const matrix = new Float32Array(BONES * 12), left = new Float32Array(BONES), more = new Float32Array(3 * 11000), folds = new Float32Array(3 * 11000)

/** The shoe around the ankle, as half an egg in percent of the standing height: half its width, half its length, how far it reaches up, and how far its middle lies behind the ankle. */
const SHOE = [2.4, 4.6, 3.2, 0.9]

/** Pushes the corners of a hem out of the shoe that they hang over. */
function clear(at: Float32Array, ids: number[], { side, up, front }: Axes, ankle: V, k: number) {
  const [wide, long, high, behind] = SHOE.map(v => v * k)
  for (const j of ids) {
    const p = sub([at[3 * j], at[3 * j + 1], at[3 * j + 2]], ankle), x = dot(p, side) / wide, y = Math.max(0, dot(p, up)) / high, z = (dot(p, front) + behind) / long, flat = x * x + z * z, room = 1 - y * y
    if (room <= flat || !flat) continue
    const push = Math.sqrt(room / flat) - 1
    for (let c = 0; c < 3; c++) at[3 * j + c] += push * (x * wide * side[c] + z * long * front[c])
  }
}

/** Half the thickness of a handle with what lies on it, and how far a hand reaches along it to each side, in percent of the standing height. */
const HANDLE = [0.78, 3]

/** Pushes the corners of a glove out of the handle, where the leaning palm has carried them into it. */
function hold(at: Float32Array, ids: number[], hand: V, along: V, k: number) {
  for (const j of ids) {
    const p = sub([at[3 * j], at[3 * j + 1], at[3 * j + 2]], hand), out = flat(p, along), far = len(out)
    if (far > HANDLE[0] * k || Math.abs(dot(p, along)) > HANDLE[1] * k) continue
    const push = HANDLE[0] * k / far - 1
    for (let c = 0; c < 3; c++) at[3 * j + c] += push * out[c]
  }
}

/** The athlete in that pose, `size` metres tall, the hands around a handle that `hands` describe. A `fielder` has a cap, a glove on the first hand and none on the second, which holds a ball (`open` 0) or has let it go (1). */
export function athlete(body: Body, size: number, hands: Hands, fielder?: { open: number }): Solid {
  asset ??= load()
  const { at: was, fine, fold, open, bone, share, faces, cloth, hem, grip, freed } = asset.skins[fielder ? 1 : 0], k = size / 100, away = fielder?.open ?? 0
  const one = (v: V) => mul(v, 1 / k), two = (v: [V, V]): [V, V] => [one(v[0]), one(v[1])]
  const small: Body = {
    ...body, hips: one(body.hips), neck: one(body.neck), head: one(body.head), hip: two(body.hip), knee: two(body.knee), ankle: two(body.ankle), heel: two(body.heel), ball: two(body.ball),
    toe: two(body.toe), shoulder: two(body.shoulder), elbow: two(body.elbow), wrist: two(body.wrist), hand: two(body.hand),
  }
  rig(asset.rest, asset.hands[fielder ? 1 : 0], small, hands).forEach(({ q: [x, y, z, w], was: from, now, along, by = 1, worn = 1 }, b) => {
    left[b] = worn
    const r = [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]
    for (let i = 0; i < 3; i++) {
      const row: V = [r[3 * i], r[3 * i + 1], r[3 * i + 2]], m = along ? add(row, mul(along, dot(row, along) * (by - 1))) : row
      for (let j = 0; j < 3; j++) matrix[12 * b + 4 * i + j] = m[j] * k
      matrix[12 * b + 4 * i + 3] = (now[i] - dot(m, from)) * k
    }
  })
  const at = new Float32Array(was.length), normal = new Float32Array(was.length), M = matrix
  for (let i = 0, j = 0; i < was.length; i += 3, j += 4) {
    const x = was[i] + away * freed[i], y = was[i + 1] + away * freed[i + 1], z = was[i + 2] + away * freed[i + 2], u = fine[i], v = fine[i + 1], w = fine[i + 2], d = fold[i], e = fold[i + 1], f = fold[i + 2]
    let px = 0, py = 0, pz = 0, nx = 0, ny = 0, nz = 0, fx = 0, fy = 0, fz = 0
    for (let c = j; c < j + 4; c++) {
      const s = share[c], b = bone[c] * 12, l = left[bone[c]]
      if (!s) break
      const m0 = s * M[b], m1 = s * M[b + 1], m2 = s * M[b + 2], m4 = s * M[b + 4], m5 = s * M[b + 5], m6 = s * M[b + 6], m8 = s * M[b + 8], m9 = s * M[b + 9], m10 = s * M[b + 10]
      px += m0 * x + m1 * y + m2 * z + s * M[b + 3]
      py += m4 * x + m5 * y + m6 * z + s * M[b + 7]
      pz += m8 * x + m9 * y + m10 * z + s * M[b + 11]
      nx += m0 * u + m1 * v + m2 * w
      ny += m4 * u + m5 * v + m6 * w
      nz += m8 * u + m9 * v + m10 * w
      fx += l * (m0 * d + m1 * e + m2 * f)
      fy += l * (m4 * d + m5 * e + m6 * f)
      fz += l * (m8 * d + m9 * e + m10 * f)
    }
    at[i] = px
    at[i + 1] = py
    at[i + 2] = pz
    more[i] = nx
    more[i + 1] = ny
    more[i + 2] = nz
    folds[i] = fx
    folds[i + 1] = fy
    folds[i + 2] = fz
  }
  even(at, cloth)
  for (const i of cloth.ids) {
    at[i] += folds[i]
    at[i + 1] += folds[i + 1]
    at[i + 2] += folds[i + 2]
  }
  hem.forEach((ids, i) => clear(at, ids, frame(sub(body.ball[i], body.heel[i]), sub(body.ankle[i], body.ball[i])), body.ankle[i], k))
  grip.forEach((ids, i) => hold(at, ids, body.hand[i], hands[i].up, k))
  const solid = { at, normal, open, faces }
  round(solid)
  for (let i = 0; i < at.length; i += 3) {
    const x = normal[i] + more[i] / k, y = normal[i + 1] + more[i + 1] / k, z = normal[i + 2] + more[i + 2] / k, size = 1 / (Math.sqrt(x * x + y * y + z * z) || 1)
    normal[i] = x * size
    normal[i + 1] = y * size
    normal[i + 2] = z * size
  }
  return solid
}
