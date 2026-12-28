import { EYE } from './motion.ts'
import type { Shot } from './motion.ts'
import type { Solid } from './solid.ts'
import { cross, unit } from './vec.ts'
import type { V } from './vec.ts'

/**
 * Paints solids as light clay under dark lines along their edges, with depth, light and shadow, by the processor alone. WebGL would be faster, but a page can lose it at any moment, the analysis of videos needs it
 * for itself, and at the size of a moving batter this takes some ten milliseconds.
 */

/** Pixels for each picture point, negative across for a mirrored picture, and the part of it to paint. */
export interface View { a: number; d: number; x: number; y: number; width: number; height: number }

/** Samples across and down for each pixel. */
const FINE = 2
/** Corners of the shadow map along each side, for a small picture and for one with all the pixels of the screen, and how many of them around a point tell how much light it gets: the edge of a shadow is some 2.5 cm soft on both. */
const MAP = [256, 512], AROUND = [1, 3]

/** Toward the lights: the key light high on the right in front, one from behind on the left for the edges, a weak one low on the left. */
const KEY = unit([0.5, 0.72, 0.62]), BACK = unit([-0.72, 0.4, -0.58]), FILL = unit([-0.7, 0.12, 0.7])
/** How strong they are, and what comes from above and from the floor. */
const SUN = 0.8, EDGE = 0.26, SOFT = 0.1, SKY = 0.2, GROUND = 0.07
/** How wide a line is in pixels, how much of the light it takes, and how many pixels apart two of them have to be for that: where they are closer, they would run together into one dark spot. */
const LINE = 1.1, INK = 0.9, APART = 5

/** From light to the bytes of a picture. The brightest tones are pressed together instead of cut off. */
const BYTES = Uint8Array.from({ length: 4096 }, (_, i) => {
  const v = (i / 4095) * 2, soft = v < 0.7 ? v : 0.7 + 0.3 * (1 - Math.exp(-(v - 0.7) / 0.3))
  return Math.round(255 * (soft <= 0.0031308 ? 12.92 * soft : 1.055 * soft ** (1 / 2.4) - 0.055))
})
const byte = (v: number) => BYTES[v >= 2 ? 4095 : (v * 2047.5) | 0]

/** The lights stay where they are when the picture is mirrored: the room is turned around, not the lamps. */
const lamp = ([x, y, z]: V, view: View): V => [view.a < 0 ? -x : x, y, z]

/** Buffers that grow with the largest picture so far. */
let near = new Float32Array(0), who = new Int32Array(0)
const map = new Float32Array(MAP[1] ** 2)

/** All solids as one: corners on the picture with the nearness as third, and the triangles. */
interface Scene { count: number; screen: Float32Array; at: Float32Array; normal: Float32Array; open: Float32Array; faces: Uint32Array; tone: Float32Array }

function gather(shot: Shot, solids: Solid[], { a, d, x, y }: View): Scene {
  const corners = solids.reduce((sum, s) => sum + s.at.length, 0), count = solids.reduce((sum, s) => sum + s.faces.length / 3, 0)
  const all: Scene = { count, screen: new Float32Array(corners), at: new Float32Array(corners), normal: new Float32Array(corners), open: new Float32Array(corners / 3).fill(1), faces: new Uint32Array(count * 3), tone: new Float32Array(count) }
  let c = 0, f = 0
  for (const s of solids) {
    all.at.set(s.at, c)
    all.normal.set(s.normal, c)
    if (s.open) all.open.set(s.open, c / 3)
    all.tone.fill(s.tone ?? 1, f / 3, (f + s.faces.length) / 3)
    for (let i = 0; i < s.faces.length; i++) all.faces[f + i] = s.faces[i] * 3 + c
    c += s.at.length
    f += s.faces.length
  }
  const { screen, at } = all
  for (let i = 0; i < corners; i += 3) {
    const w = 1 / (shot.away - at[i + 2]), k = shot.zoom * w
    screen[i] = (a * (shot.x + at[i] * k) - x) * FINE
    screen[i + 1] = (d * (shot.y - (at[i + 1] - EYE) * k) - y) * FINE
    screen[i + 2] = w
  }
  return all
}

/** Fills the buffers with the nearest triangle of every sample. `outside` is the sign of the area of a triangle seen from outside; the others are left out. */
function cover(points: Float32Array, faces: Uint32Array, count: number, w: number, h: number, depth: Float32Array, outside: number, ids?: Int32Array) {
  for (let n = 0, f = 0; n < count; n++, f += 3) {
    const p = faces[f], q = faces[f + 1], r = faces[f + 2]
    const x0 = points[p], y0 = points[p + 1], x1 = points[q], y1 = points[q + 1], x2 = points[r], y2 = points[r + 1]
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
    if (area * outside <= 0) continue
    // Most triangles are smaller than a pixel, so all of this is written out.
    let l = x0 < x1 ? x0 : x1, g = x0 < x1 ? x1 : x0, t = y0 < y1 ? y0 : y1, b = y0 < y1 ? y1 : y0
    if (x2 < l) l = x2
    else if (x2 > g) g = x2
    if (y2 < t) t = y2
    else if (y2 > b) b = y2
    const left = l < 0.5 ? 0 : Math.ceil(l - 0.5), right = g > w ? w - 1 : Math.floor(g - 0.5), top = t < 0.5 ? 0 : Math.ceil(t - 0.5), bottom = b > h ? h - 1 : Math.floor(b - 0.5)
    if (left > right || top > bottom) continue
    const over = 1 / area, z0 = points[p + 2], dz1 = points[q + 2] - z0, dz2 = points[r + 2] - z0
    // Shares of the second and the third corner, and what a step to the right adds to them.
    const bx = (y2 - y0) * over, by = (x0 - x2) * over, cx = (y0 - y1) * over, cy = (x1 - x0) * over
    for (let y = top; y <= bottom; y++) {
      const py = y + 0.5 - y0, px = left + 0.5 - x0
      let b = px * bx + py * by, c = px * cx + py * cy
      for (let x = left, i = y * w + left; x <= right; x++, i++, b += bx, c += cx) {
        if (b < 0 || c < 0 || b + c > 1) continue
        const z = z0 + b * dz1 + c * dz2
        if (z <= depth[i]) continue
        depth[i] = z
        if (ids) ids[i] = n
      }
    }
  }
}

/** The bytes of the finished picture, red, green, blue and how much of the pixel is covered. `clay` is how light the solids are, 0 to 1. */
export function render(shot: Shot, solids: Solid[], clay: number, view: View): Uint8ClampedArray<ArrayBuffer> {
  const { width, height } = view, w = width * FINE, h = height * FINE, out = new Uint8ClampedArray(width * height * 4)
  const all = gather(shot, solids, view), { screen, at, normal, open, faces, tone, count } = all
  if (near.length < w * h) {
    near = new Float32Array(w * h)
    who = new Int32Array(w * h)
  }
  near.fill(0, 0, w * h)
  who.fill(-1, 0, w * h)
  // The picture has its y axis down, so a triangle seen from outside runs the other way around there, unless it is mirrored.
  cover(screen, faces, count, w, h, near, view.a < 0 ? 1 : -1, who)

  const key = lamp(KEY, view), back = lamp(BACK, view), fill = lamp(FILL, view)
  const across = unit(cross([0, 1, 0], key)), up = cross(key, across)
  let [l, r, b, t] = [Infinity, -Infinity, Infinity, -Infinity]
  const seen = new Float32Array(at.length)
  for (let i = 0; i < at.length; i += 3) {
    const u = seen[i] = at[i] * across[0] + at[i + 1] * across[1] + at[i + 2] * across[2], v = seen[i + 1] = at[i] * up[0] + at[i + 1] * up[1] + at[i + 2] * up[2]
    seen[i + 2] = at[i] * key[0] + at[i + 1] * key[1] + at[i + 2] * key[2] + 100
    if (u < l) l = u
    if (u > r) r = u
    if (v < b) b = v
    if (v > t) t = v
  }
  const fine = view.d < 0.75 ? 0 : 1, side = MAP[fine], around = AROUND[fine], spots = (2 * around + 1) ** 2, fit = (side - 6) / Math.max(r - l, t - b)
  // How far a point is taken out of its surface, or it would lie in its own shadow: more on the coarse map.
  const off = (2.2 + 1.4 * around) / fit, slack = (0.7 + around) / fit
  for (let i = 0; i < seen.length; i += 3) {
    seen[i] = (seen[i] - l) * fit + 3
    seen[i + 1] = (seen[i + 1] - b) * fit + 3
  }
  map.fill(0, 0, side * side)
  cover(seen, faces, count, side, side, map, 1)
  /** The share of the key light that reaches a point, softly between the corners of the map. */
  const lit = (x: number, y: number, z: number) => {
    const u = ((x * across[0] + y * across[1] + z * across[2]) - l) * fit + 2.5, v = ((x * up[0] + y * up[1] + z * up[2]) - b) * fit + 2.5, deep = x * key[0] + y * key[1] + z * key[2] + 100 - slack
    const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j
    if (i < around || j < around || i > side - 2 - around || j > side - 2 - around) return 1
    let sum = 0
    for (let q = -around; q <= around + 1; q++) {
      const row = (j + q) * side + i
      let line = (map[row - around] <= deep ? 1 - fu : 0) + (map[row + around + 1] <= deep ? fu : 0)
      for (let k = row - around + 1; k <= row + around; k++) if (map[k] <= deep) line++
      sum += (q === -around ? 1 - fv : q > around ? fv : 1) * line
    }
    return sum / spots
  }

  let light = 0
  /** Adds the light that comes from triangle n at that point of the picture. */
  const shade = (n: number, px: number, py: number) => {
    const p = faces[3 * n], q = faces[3 * n + 1], s = faces[3 * n + 2]
    const x0 = screen[p], y0 = screen[p + 1], x1 = screen[q], y1 = screen[q + 1], x2 = screen[s], y2 = screen[s + 1], area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
    let kb = ((px - x0) * (y2 - y0) - (py - y0) * (x2 - x0)) / area, kc = ((x1 - x0) * (py - y0) - (y1 - y0) * (px - x0)) / area
    // The middle of a pixel may lie just outside of a triangle that covers a part of it.
    kb = kb < 0 ? 0 : kb > 1 ? 1 : kb
    kc = kc < 0 ? 0 : kc > 1 - kb ? 1 - kb : kc
    const ka = 1 - kb - kc
    let nx = ka * normal[p] + kb * normal[q] + kc * normal[s], ny = ka * normal[p + 1] + kb * normal[q + 1] + kc * normal[s + 1], nz = ka * normal[p + 2] + kb * normal[q + 2] + kc * normal[s + 2]
    const size = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1)
    nx *= size
    ny *= size
    nz *= size
    const x = ka * at[p] + kb * at[q] + kc * at[s], y = ka * at[p + 1] + kb * at[q + 1] + kc * at[s + 1], z = ka * at[p + 2] + kb * at[q + 2] + kc * at[s + 2]
    const free = ka * open[p / 3] + kb * open[q / 3] + kc * open[s / 3], slant = nx * key[0] + ny * key[1] + nz * key[2]
    const sun = slant > -0.12 ? (slant + 0.12) / 1.12 * lit(x + nx * off, y + ny * off, z + nz * off) : 0
    const behind = Math.max(0, nx * back[0] + ny * back[1] + nz * back[2]), weak = Math.max(0, nx * fill[0] + ny * fill[1] + nz * fill[2])
    light += tone[n] * (SUN * sun + free * (SKY * (0.5 + 0.5 * ny) + GROUND * (0.5 - 0.5 * ny) + SOFT * weak + EDGE * behind))
  }
  const wide = LINE * FINE / 2 + 0.5 * FINE, room = APART * FINE
  /** How much of a line along the edges of triangle n covers the pixel around that point. The edge from the last corner to the first lies inside of a quad. */
  const ink = (n: number, px: number, py: number) => {
    let most = 0
    const p = faces[3 * n], q = faces[3 * n + 1], s = faces[3 * n + 2], x0 = screen[p], y0 = screen[p + 1], x1 = screen[q], y1 = screen[q + 1], x2 = screen[s], y2 = screen[s + 1]
    const area = Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)), one = Math.hypot(x1 - x0, y1 - y0), two = Math.hypot(x2 - x1, y2 - y1)
    const first = Math.abs((x1 - x0) * (py - y0) - (y1 - y0) * (px - x0)) / one, second = Math.abs((x2 - x1) * (py - y1) - (y2 - y1) * (px - x1)) / two
    if (first < wide) most = Math.min(1, (wide - first) / FINE) * Math.min(1, area / one / room)
    if (second < wide) most = Math.max(most, Math.min(1, (wide - second) / FINE) * Math.min(1, area / two / room))
    return most
  }

  for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++, o += 4) {
    const i = y * FINE * w + x * FINE, a = who[i], b = who[i + 1], c = who[i + w], d = who[i + w + 1]
    if ((a & b & c & d) === -1) continue
    const hits = (a >= 0 ? 1 : 0) + (b >= 0 ? 1 : 0) + (c >= 0 ? 1 : 0) + (d >= 0 ? 1 : 0), px = (x + 0.5) * FINE, py = (y + 0.5) * FINE
    light = 0
    let parts = 1
    // Four samples of one smooth surface look alike: once is enough.
    if (hits === 4 && tone[a] === tone[b] && tone[a] === tone[c] && tone[a] === tone[d] && Math.max(near[i], near[i + 1], near[i + w], near[i + w + 1]) - Math.min(near[i], near[i + 1], near[i + w], near[i + w + 1]) < 0.0009) shade(a, px, py)
    else {
      parts = hits
      if (a >= 0) shade(a, px - 0.5, py - 0.5)
      if (b >= 0) shade(b, px + 0.5, py - 0.5)
      if (c >= 0) shade(c, px - 0.5, py + 0.5)
      if (d >= 0) shade(d, px + 0.5, py + 0.5)
    }
    let line = a >= 0 ? ink(a, px, py) : 0
    if (b >= 0 && b !== a) line = Math.max(line, ink(b, px, py))
    if (c >= 0 && c !== a && c !== b) line = Math.max(line, ink(c, px, py))
    if (d >= 0 && d !== a && d !== b && d !== c) line = Math.max(line, ink(d, px, py))
    out[o] = out[o + 1] = out[o + 2] = byte(clay * light / parts * (1 - INK * line))
    out[o + 3] = (hits * 255) / (FINE * FINE)
  }
  return out
}

/** Metres the shadow on the floor is soft, and how dark it is right under a foot. */
const HAZE = 0.035, DARK = 0.62

/** The shadow that solids cast on the floor in the key light, as bytes of a picture. It fades with the height of what casts it. */
export function shadow(shot: Shot, solids: Solid[], view: View): Uint8ClampedArray<ArrayBuffer> {
  const { width: w, height: h } = view, out = new Uint8ClampedArray(w * h * 4), key = lamp(KEY, view), depth = new Float32Array(w * h)
  for (const { at, faces } of solids) {
    const floor = new Float32Array(at.length), corners = new Uint32Array(faces.length)
    for (let i = 0; i < faces.length; i++) corners[i] = 3 * faces[i]
    for (let i = 0; i < at.length; i += 3) {
      let x = at[i], z = at[i + 2], ground = 0, y = 0
      // Where the light ends depends on how high the ground is there. On a gentle slope three rounds find it to the millimetre.
      for (let round = shot.floor ? 3 : 1; round; round--) {
        ground = shot.floor?.(x, z) ?? 0
        y = Math.max(0, at[i + 1] - ground)
        x = at[i] - (y * key[0]) / key[1]
        z = at[i + 2] - (y * key[2]) / key[1]
      }
      const k = shot.zoom / (shot.away - z)
      floor[i] = view.a * (shot.x + x * k) - view.x
      floor[i + 1] = view.d * (shot.y - (ground - EYE) * k) - view.y
      floor[i + 2] = 1 / (1 + 0.55 * y)
    }
    cover(floor, corners, faces.length / 3, w, h, depth, view.a < 0 ? 1 : -1)
  }
  // Two passes of a moving average each way look like a real blur. The floor is seen from the side, so there is less of it up and down.
  const wide = (HAZE * shot.zoom * view.d) / shot.away, row = new Float32Array(Math.max(w, h))
  for (const [step, count, line, lines, r] of [[1, w, w, h, Math.round(wide)], [w, h, 1, w, Math.round(wide * 0.3)]]) for (let pass = 0; r && pass < 2; pass++) for (let n = 0; n < lines; n++) {
    for (let i = 0; i < count; i++) row[i] = depth[n * line + i * step]
    let sum = 0
    for (let i = -r; i < count; i++) {
      if (i + r < count) sum += row[i + r]
      if (i > r) sum -= row[i - r - 1]
      if (i >= 0) depth[n * line + i * step] = sum / (2 * r + 1)
    }
  }
  for (let i = 0, o = 0; i < depth.length; i++, o += 4) {
    out[o] = 3
    out[o + 1] = 6
    out[o + 2] = 10
    out[o + 3] = 255 * DARK * depth[i]
  }
  return out
}

/** Left, top, right and bottom of these solids on the picture, or of their shadow on the floor, whichever way that is mirrored. */
export function bounds(shot: Shot, solids: Solid[], floor = false): [number, number, number, number] {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  const room = floor ? 0.12 : 0.02, aside = floor ? KEY[0] / KEY[1] : 0, back = floor ? KEY[2] / KEY[1] : 0
  for (const { at } of solids) for (let i = 0; i < at.length; i += 3) {
    const x = at[i], y = at[i + 1], z = at[i + 2], up = Math.max(0, y), far = up * aside, k = shot.zoom / (shot.away - z + up * back), u = shot.x + x * k, wide = (far + room) * k
    // On a slope the shadow of the same corner lies higher or lower, to whichever side the light falls.
    const ends = floor ? [x - far, x, x + far].map(to => shot.floor?.(to, z - up * back) ?? 0) : [y], v = shot.y - (Math.max(...ends) - EYE) * k, w = shot.y - (Math.min(...ends) - EYE) * k
    if (u - wide < left) left = u - wide
    if (u + wide > right) right = u + wide
    if (v - room * k < top) top = v - room * k
    if (w + room * k > bottom) bottom = w + room * k
  }
  return [left, top, right, bottom]
}
