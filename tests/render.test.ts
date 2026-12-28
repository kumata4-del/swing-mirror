import assert from 'node:assert/strict'
import { test } from 'node:test'
import { project, type Shot } from '../src/core/figure/motion.ts'
import { bounds, render, shadow, type View } from '../src/core/figure/render.ts'
import { hoop, loft, type Solid } from '../src/core/figure/solid.ts'
import type { V } from '../src/core/figure/vec.ts'

const shot: Shot = { size: 1.8, away: 6, zoom: 600, x: 100, y: 120 }
const ball = (c: V, r: number, tone = 1, n = 16) => loft(Array.from({ length: n }, (_, i) => { const w = (Math.PI * (i + 0.5)) / n; return hoop([c[0], c[1] - r * Math.cos(w), c[2]], [0, 1, 0], [1, 0, 0], r * Math.sin(w)) }), 24, tone)
const view: View = { a: 1, d: 1, x: 0, y: 0, width: 200, height: 200 }
/** The mean of a few pixels around that point, or a line would count as a dark spot. */
const grey = (bytes: Uint8ClampedArray, x: number, y: number, r = 6) => { let sum = 0; for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) sum += pixel(bytes, x + u, y + v)[0]; return sum / (2 * r + 1) ** 2 }
const pixel = (bytes: Uint8ClampedArray, x: number, y: number, { width } = view) => [...bytes.subarray(4 * (Math.floor(y) * width + Math.floor(x)), 4 * (Math.floor(y) * width + Math.floor(x)) + 4)]

test('a solid is closed and every triangle looks out of it', () => {
  const { at, normal, faces } = ball([0, 1, 0], 0.4)
  const edges = new Map<string, number>()
  for (let f = 0; f < faces.length; f += 3) {
    const [a, b, c] = [0, 1, 2].map(k => [0, 1, 2].map(i => at[3 * faces[f + k] + i] - (i === 1 ? 1 : 0)))
    const out = [b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]]
    assert.ok(a[0] * out[0] + a[1] * out[1] + a[2] * out[2] > 0, `triangle ${f / 3} is inside out`)
    for (const [p, q] of [[0, 1], [1, 2], [2, 0]]) edges.set([faces[f + p], faces[f + q]].join(), 1)
  }
  for (const edge of edges.keys()) assert.ok(edges.has(edge.split(',').reverse().join()), `nothing on the other side of ${edge}`)
  for (let i = 0; i < normal.length; i += 3) assert.ok(Math.abs(Math.hypot(normal[i], normal[i + 1], normal[i + 2]) - 1) < 1e-5 && normal[i] * at[i] + normal[i + 1] * (at[i + 1] - 1) + normal[i + 2] * at[i + 2] > 0)
})

test('the nearer solid covers the other one, also in a mirror, and nothing is painted beside them', () => {
  const near: Solid[] = [ball([0, 1, 0.5], 0.2, 0.2), ball([0.1, 1, -0.5], 0.4)], { x, y } = project(shot, [0, 1, 0.5])
  for (const solids of [near, [...near].reverse()]) for (const a of [1, -1]) {
    const seen = { ...view, a, x: a < 0 ? -200 : 0 }, bytes = render(shot, solids, 0.9, seen), at = (v: number) => (a < 0 ? 200 - v : v)
    const front = grey(bytes, at(x), y), rear = grey(bytes, at(x + 40), y)
    assert.ok(front > 30 && rear > 1.5 * front, `${front}, ${rear}`)
    assert.ok(pixel(bytes, at(x), y)[3] === 255 && pixel(bytes, at(x + 40), y)[3] === 255)
    assert.deepEqual(pixel(bytes, at(5), 5), [0, 0, 0, 0])
  }
})

test('the light comes from the same side of the picture in a mirror, and one solid throws its shadow on another', () => {
  const lone = [ball([0, 1, 0], 0.5)], { x, y } = project(shot, [0, 1, 0])
  const plain = render(shot, lone, 0.9, view), turned = render(shot, lone, 0.9, { ...view, a: -1, x: -200 })
  // The key light stands on the right.
  for (const [bytes, middle] of [[plain, x], [turned, 200 - x]] as const) assert.ok(grey(bytes, middle + 25, y - 10) > grey(bytes, middle - 25, y - 10) + 20, `${grey(bytes, middle + 25, y - 10)}, ${grey(bytes, middle - 25, y - 10)}`)
  for (const dx of [-30, 0, 30]) assert.ok(Math.abs(grey(plain, x + dx, y) - grey(turned, 200 - x + dx, y)) < 8, `${dx}`)
  const shaded = render(shot, [...lone, ball([0.35, 1.5, 0.95], 0.12)], 0.9, view)
  assert.ok(grey(shaded, x, y) < grey(plain, x, y) - 27, `${grey(shaded, x, y)}, ${grey(plain, x, y)}`)
})

/** A flat sheet that faces the camera: n quads each way, `wide` metres each, from its left upper corner on. */
function sheet([x, y, z]: V, wide: number, n: number): Solid {
  const spots = Array.from({ length: (n + 1) ** 2 }, (_, i): V => [x + (i % (n + 1)) * wide, y - Math.floor(i / (n + 1)) * wide, z])
  const faces = Array.from({ length: n * n }, (_, i) => { const p = i + Math.floor(i / n), q = p + n + 1; return [p, q, q + 1, q + 1, p + 1, p] }).flat()
  return { at: new Float32Array(spots.flat()), normal: new Float32Array(spots.flatMap(() => [0, 0, 1])), faces: new Uint16Array(faces) }
}

test('dark lines run along the edges of the quads, not across them, and nothing behind shines through', () => {
  // 100 pixels to a metre: quads of 40 pixels, the first line at x 20 and y 20.
  const front = sheet([-0.8, 1.98, 0], 0.4, 4), { x: left, y: top } = project(shot, [-0.8, 1.98, 0]), bytes = render(shot, [front], 0.9, view)
  const clay = pixel(bytes, left + 60, top + 48)[0]
  assert.ok(clay > 150, `${clay}`)
  for (const [x, y] of [[40, 60], [80, 60], [60, 40], [60, 80]]) assert.ok(pixel(bytes, left + x, top + y)[0] < 0.8 * clay, `no line at ${x},${y}`)
  for (const [x, y] of [[50, 50], [60, 60], [70, 70], [50, 70], [70, 50]]) assert.ok(pixel(bytes, left + x, top + y)[0] > 0.97 * clay, `a line at ${x},${y}`)
  const both = render(shot, [sheet([-1, 2.1, -0.5], 0.13, 16), front], 0.9, view)
  for (let y = 4; y < 156; y++) for (let x = 4; x < 156; x++) assert.equal(pixel(both, left + x, top + y)[0], pixel(bytes, left + x, top + y)[0])
  // Quads of a pixel and a half are clay with a grain, not one black spot.
  assert.ok(grey(render(shot, [sheet([-0.8, 1.98, 0], 0.015, 100)], 0.9, view), left + 75, top + 75, 20) > 0.75 * clay)
})

test('on a slope a shadow lies on the ground, and inside of its bounds', () => {
  const hill: Shot = { ...shot, floor: x => 0.5 - 0.2 * x }, solids = [ball([0, 1.2, 0], 0.2)], bytes = shadow(hill, solids, { ...view, height: 260 })
  let sum = 0, x = 0, y = 0
  const [left, top, right, bottom] = bounds(hill, solids, true)
  for (let i = 3, n = 0; i < bytes.length; i += 4, n++) if (bytes[i]) {
    assert.ok(n % 200 >= left - 1 && n % 200 <= right && Math.floor(n / 200) >= top - 1 && Math.floor(n / 200) <= bottom)
    sum += bytes[i]; x += bytes[i] * (n % 200); y += bytes[i] * Math.floor(n / 200)
  }
  // Down the light from the middle of the ball to the ground: 0.5 across and 0.62 back for 0.72 down.
  const down = 0.7 / (1 + 0.2 * 0.5 / 0.72), there: V = [-down * 0.5 / 0.72, 0.5 + 0.2 * down * 0.5 / 0.72, -down * 0.62 / 0.72], at = project(hill, there)
  assert.ok(Math.hypot(x / sum - at.x, y / sum - at.y) < 3, `${x / sum},${y / sum}, not ${at.x},${at.y}`)
})

test('a shadow lies on the floor, away from the light, and fades with the height', () => {
  const low = [ball([0, 0.2, 0], 0.2)], high = [ball([0, 0.8, 0], 0.2)]
  const dark = (solids: Solid[], a = 1) => {
    const bytes = shadow(shot, solids, { ...view, height: 260, a, x: a < 0 ? -200 : 0 })
    let sum = 0, at = 0, most = 0
    for (let i = 3, n = 0; i < bytes.length; i += 4, n++) { sum += bytes[i]; at += bytes[i] * (n % 200); most = Math.max(most, bytes[i]) }
    return { at: at / sum, most }
  }
  const under = project(shot, [0, 0, 0])
  assert.ok(dark(low).most > dark(high).most + 20)
  assert.ok(dark(high).at < dark(low).at - 20 && dark(low).at < under.x)
  // In the mirror as well it falls to the left.
  assert.ok(dark(high, -1).at < 200 - under.x - 20)
  const [left, top, right, bottom] = bounds(shot, low, true)
  assert.ok(left < under.x - 20 && right > under.x + 20 && top < under.y && bottom > under.y)
})
