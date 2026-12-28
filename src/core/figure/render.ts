import { EYE } from './motion.ts'
import type { Shot } from './motion.ts'
import type { Solid, Stuff } from './solid.ts'
import { cross, unit } from './vec.ts'
import type { V } from './vec.ts'

/**
 * Paints solids with depth, light and shadow, by the processor alone. WebGL would be faster, but a page can lose it at any moment, the analysis of videos needs it
 * for itself, and at the size of a moving batter this takes some ten milliseconds.
 */

/** Pixels for each picture point, negative across for a mirrored picture, and the part of it to paint. */
export interface View { a: number; d: number; x: number; y: number; width: number; height: number }

/** Samples across and down for each pixel. */
const FINE = 2
/** Corners of the shadow map along each side, for a small picture and for one with all the pixels of the screen, and how many of them around a point tell how much light it gets: the edge of a shadow is some 2.5 cm soft on both. */
const MAP = [256, 512], AROUND = [1, 3]

/** Toward the lights: the key light high on the right in front, a cool one from behind on the left for the edges, a weak one low on the left. */
const KEY = unit([0.5, 0.72, 0.62]), BACK = unit([-0.72, 0.4, -0.58]), FILL = unit([-0.7, 0.12, 0.7])
const SUN = [0.8, 0.76, 0.69], EDGE = [0.44, 0.53, 0.65], SOFT = [0.13, 0.15, 0.18], SKY = [0.27, 0.31, 0.37], GROUND = [0.12, 0.12, 0.13]

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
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
interface Scene { solids: Solid[]; first: number[]; count: number; screen: Float32Array; at: Float32Array; normal: Float32Array; open: Float32Array; faces: Uint32Array; stuff: Uint8Array }

function gather(shot: Shot, solids: Solid[], { a, d, x, y }: View): Scene {
  const corners = solids.reduce((sum, s) => sum + s.at.length, 0), count = solids.reduce((sum, s) => sum + s.stuff.length, 0)
  const all: Scene = { solids, first: [], count, screen: new Float32Array(corners), at: new Float32Array(corners), normal: new Float32Array(corners), open: new Float32Array(corners / 3).fill(1), faces: new Uint32Array(count * 3), stuff: new Uint8Array(count) }
  let c = 0, f = 0
  for (const s of solids) {
    all.at.set(s.at, c)
    all.normal.set(s.normal, c)
    if (s.open) all.open.set(s.open, c / 3)
    all.stuff.set(s.stuff, f / 3)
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

/** Fills the buffers with the nearest triangle of every sample. `outside` is the sign of the area of a triangle seen from outside; the others are left out, but for those of a `thin` stuff. */
function cover(points: Float32Array, faces: Uint32Array, count: number, w: number, h: number, depth: Float32Array, outside: number, ids?: Int32Array, stuff?: Uint8Array, thin?: boolean[]) {
  for (let n = 0, f = 0; n < count; n++, f += 3) {
    const p = faces[f], q = faces[f + 1], r = faces[f + 2]
    const x0 = points[p], y0 = points[p + 1], x1 = points[q], y1 = points[q + 1], x2 = points[r], y2 = points[r + 1]
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
    if (area * outside <= 0 && (area === 0 || !thin || !thin[stuff![n]])) continue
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

/** The bytes of the finished picture, red, green, blue and how much of the pixel is covered. */
export function render(shot: Shot, solids: Solid[], stuffs: Stuff[], view: View): Uint8ClampedArray<ArrayBuffer> {
  const { width, height } = view, w = width * FINE, h = height * FINE, out = new Uint8ClampedArray(width * height * 4)
  const all = gather(shot, solids, view), { screen, at, normal, open, faces, stuff, count } = all
  if (near.length < w * h) {
    near = new Float32Array(w * h)
    who = new Int32Array(w * h)
  }
  near.fill(0, 0, w * h)
  who.fill(-1, 0, w * h)
  // The picture has its y axis down, so a triangle seen from outside runs the other way around there, unless it is mirrored.
  const outside = view.a < 0 ? 1 : -1, thin = stuffs.map(s => !!s.thin)
  cover(screen, faces, count, w, h, near, outside, who, stuff, thin)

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
  const fine = view.d < 0.75 ? 0 : 1, side = MAP[fine], wide = AROUND[fine], spots = (2 * wide + 1) ** 2, fit = (side - 6) / Math.max(r - l, t - b)
  // How far a point is taken out of its surface, or it would lie in its own shadow: more on the coarse map.
  const off = (2.2 + 1.4 * wide) / fit, slack = (0.7 + wide) / fit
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
    if (i < wide || j < wide || i > side - 2 - wide || j > side - 2 - wide) return 1
    let sum = 0
    for (let q = -wide; q <= wide + 1; q++) {
      const row = (j + q) * side + i
      let line = (map[row - wide] <= deep ? 1 - fu : 0) + (map[row + wide + 1] <= deep ? fu : 0)
      for (let k = row - wide + 1; k <= row + wide; k++) if (map[k] <= deep) line++
      sum += (q === -wide ? 1 - fv : q > wide ? fv : 1) * line
    }
    return sum / spots
  }

  const rgb = Float64Array.from(stuffs.flatMap(s => [1, 3, 5].map(i => linear(parseInt(s.color.slice(i, i + 2), 16) / 255))))
  let red = 0, green = 0, blue = 0
  /** The light that comes from triangle n at that point of the picture. */
  const shade = (n: number, px: number, py: number) => {
    const p = faces[3 * n], q = faces[3 * n + 1], s = faces[3 * n + 2]
    const x0 = screen[p], y0 = screen[p + 1], x1 = screen[q], y1 = screen[q + 1], x2 = screen[s], y2 = screen[s + 1], area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
    let kb = ((px - x0) * (y2 - y0) - (py - y0) * (x2 - x0)) / area, kc = ((x1 - x0) * (py - y0) - (y1 - y0) * (px - x0)) / area
    // The middle of a pixel may lie just outside of a triangle that covers a part of it.
    kb = kb < 0 ? 0 : kb > 1 ? 1 : kb
    kc = kc < 0 ? 0 : kc > 1 - kb ? 1 - kb : kc
    const ka = 1 - kb - kc
    let nx = ka * normal[p] + kb * normal[q] + kc * normal[s], ny = ka * normal[p + 1] + kb * normal[q + 1] + kc * normal[s + 1], nz = ka * normal[p + 2] + kb * normal[q + 2] + kc * normal[s + 2]
    const inside = area * outside < 0, size = (inside ? -1 : 1) / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1)
    nx *= size
    ny *= size
    nz *= size
    const x = ka * at[p] + kb * at[q] + kc * at[s], y = ka * at[p + 1] + kb * at[q + 1] + kc * at[s + 1], z = ka * at[p + 2] + kb * at[q + 2] + kc * at[s + 2]
    const free = (ka * open[p / 3] + kb * open[q / 3] + kc * open[s / 3]) * (inside ? 0.35 : 1), what = stuff[n], { shine, tight } = stuffs[what], c = 3 * what
    let ex = -x, ey = EYE - y, ez = shot.away - z
    const far = 1 / Math.sqrt(ex * ex + ey * ey + ez * ez)
    ex *= far
    ey *= far
    ez *= far
    const facing = Math.max(0, nx * ex + ny * ey + nz * ez), slant = nx * key[0] + ny * key[1] + nz * key[2]
    const sun = slant > -0.12 ? Math.max(0, (slant + 0.12) / 1.12) * lit(x + nx * off, y + ny * off, z + nz * off) * (inside ? 0.3 : 1) : 0
    const behind = Math.max(0, nx * back[0] + ny * back[1] + nz * back[2]) * free, weak = Math.max(0, nx * fill[0] + ny * fill[1] + nz * fill[2]) * free
    const sky = (0.5 + 0.5 * ny) * free, floor = (0.5 - 0.5 * ny) * free, edge = (1 - facing) ** 4 * free
    let hx = key[0] + ex, hy = key[1] + ey, hz = key[2] + ez
    const half = 1 / Math.sqrt(hx * hx + hy * hy + hz * hz)
    hx = Math.max(0, (nx * hx + ny * hy + nz * hz) * half)
    const gleam = shine * (hx ** tight * sun * 1.6 + edge * 0.5 * (0.4 + 0.6 * sky))
    const rim = edge * behind * 0.5
    red += rgb[c] * (SUN[0] * sun + SKY[0] * sky + GROUND[0] * floor + SOFT[0] * weak + EDGE[0] * behind) + gleam + EDGE[0] * rim
    green += rgb[c + 1] * (SUN[1] * sun + SKY[1] * sky + GROUND[1] * floor + SOFT[1] * weak + EDGE[1] * behind) + gleam + EDGE[1] * rim
    blue += rgb[c + 2] * (SUN[2] * sun + SKY[2] * sky + GROUND[2] * floor + SOFT[2] * weak + EDGE[2] * behind) + gleam + EDGE[2] * rim
  }

  for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++, o += 4) {
    const i = y * FINE * w + x * FINE, a = who[i], b = who[i + 1], c = who[i + w], d = who[i + w + 1]
    if ((a & b & c & d) === -1) continue
    const hits = (a >= 0 ? 1 : 0) + (b >= 0 ? 1 : 0) + (c >= 0 ? 1 : 0) + (d >= 0 ? 1 : 0), px = (x + 0.5) * FINE, py = (y + 0.5) * FINE
    red = green = blue = 0
    let parts = 1
    // Four samples of one smooth surface look alike: once is enough.
    if (hits === 4 && stuff[a] === stuff[d] && stuff[b] === stuff[c] && stuff[a] === stuff[b] && Math.max(near[i], near[i + 1], near[i + w], near[i + w + 1]) - Math.min(near[i], near[i + 1], near[i + w], near[i + w + 1]) < 0.0009) shade(a, px, py)
    else {
      parts = hits
      if (a >= 0) shade(a, px - 0.5, py - 0.5)
      if (b >= 0) shade(b, px + 0.5, py - 0.5)
      if (c >= 0) shade(c, px - 0.5, py + 0.5)
      if (d >= 0) shade(d, px + 0.5, py + 0.5)
    }
    out[o] = byte(red / parts)
    out[o + 1] = byte(green / parts)
    out[o + 2] = byte(blue / parts)
    out[o + 3] = (hits * 255) / (FINE * FINE)
  }
  return out
}

/** Metres the shadow on the floor is soft, and how dark it is right under a foot. */
const HAZE = 0.035, DARK = 0.62

/** The shadow that solids cast on the floor in the key light, as bytes of a picture. It fades with the height of what casts it. */
export function shadow(shot: Shot, solids: Solid[], view: View): Uint8ClampedArray<ArrayBuffer> {
  const { width: w, height: h } = view, out = new Uint8ClampedArray(w * h * 4), key = lamp(KEY, view), depth = new Float32Array(w * h)
  for (const { at, faces, stuff } of solids) {
    const floor = new Float32Array(at.length), corners = new Uint32Array(faces.length)
    for (let i = 0; i < faces.length; i++) corners[i] = 3 * faces[i]
    for (let i = 0; i < at.length; i += 3) {
      const y = Math.max(0, at[i + 1]), z = at[i + 2] - (y * key[2]) / key[1], k = shot.zoom / (shot.away - z)
      floor[i] = view.a * (shot.x + (at[i] - (y * key[0]) / key[1]) * k) - view.x
      floor[i + 1] = view.d * (shot.y + EYE * k) - view.y
      floor[i + 2] = 1 / (1 + 0.55 * y)
    }
    cover(floor, corners, stuff.length, w, h, depth, view.a < 0 ? 1 : -1)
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
    const y = at[i + 1], up = Math.max(0, y), k = shot.zoom / (shot.away - at[i + 2] + up * back), u = shot.x + at[i] * k, wide = (up * aside + room) * k, v = shot.y - ((floor ? 0 : y) - EYE) * k
    if (u - wide < left) left = u - wide
    if (u + wide > right) right = u + wide
    if (v - room * k < top) top = v - room * k
    if (v + room * k > bottom) bottom = v + room * k
  }
  return [left, top, right, bottom]
}
