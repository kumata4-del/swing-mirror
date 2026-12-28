import assert from 'node:assert/strict'
import { test } from 'node:test'
import { project, type Shot } from '../src/core/figure/motion.ts'
import { bounds, render, shadow, type View } from '../src/core/figure/render.ts'
import { hoop, loft, type Solid, type Stuff } from '../src/core/figure/solid.ts'
import type { V } from '../src/core/figure/vec.ts'

const shot: Shot = { size: 1.8, away: 6, zoom: 600, x: 100, y: 120 }
const stuffs: Stuff[] = [{ color: '#c0c0c0', shine: 0.1, tight: 20 }, { color: '#e01010', shine: 0, tight: 1 }, { color: '#1010e0', shine: 0, tight: 1 }]
const ball = (c: V, r: number, stuff: number, n = 16) => loft(Array.from({ length: n }, (_, i) => { const w = (Math.PI * (i + 0.5)) / n; return hoop([c[0], c[1] - r * Math.cos(w), c[2]], [0, 1, 0], [1, 0, 0], r * Math.sin(w)) }), 24, stuff)
const view: View = { a: 1, d: 1, x: 0, y: 0, width: 200, height: 200 }
const pixel = (bytes: Uint8ClampedArray, x: number, y: number, { width } = view) => [...bytes.subarray(4 * (Math.floor(y) * width + Math.floor(x)), 4 * (Math.floor(y) * width + Math.floor(x)) + 4)]

test('a solid is closed and every triangle looks out of it', () => {
  const { at, normal, faces } = ball([0, 1, 0], 0.4, 0)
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
  const near: Solid[] = [ball([0, 1, 0.5], 0.2, 1), ball([0.1, 1, -0.5], 0.4, 2)], { x, y } = project(shot, [0, 1, 0.5])
  for (const solids of [near, [...near].reverse()]) for (const a of [1, -1]) {
    const seen = { ...view, a, x: a < 0 ? -200 : 0 }, bytes = render(shot, solids, stuffs, seen), at = (v: number) => (a < 0 ? 200 - v : v)
    const front = pixel(bytes, at(x), y), rear = pixel(bytes, at(x + 40), y)
    assert.ok(front[0] > 3 * front[2] && front[3] === 255, `${front}`)
    assert.ok(rear[2] > 3 * rear[0] && rear[3] === 255, `${rear}`)
    assert.deepEqual(pixel(bytes, at(5), 5), [0, 0, 0, 0])
  }
})

test('the light comes from the same side of the picture in a mirror, and one solid throws its shadow on another', () => {
  const lone = [ball([0, 1, 0], 0.5, 0)], { x, y } = project(shot, [0, 1, 0]), sum = (p: number[]) => p[0] + p[1] + p[2]
  const plain = render(shot, lone, stuffs, view), turned = render(shot, lone, stuffs, { ...view, a: -1, x: -200 })
  // The key light stands on the right.
  for (const [bytes, middle] of [[plain, x], [turned, 200 - x]] as const) assert.ok(sum(pixel(bytes, middle + 25, y - 10)) > sum(pixel(bytes, middle - 25, y - 10)) + 60)
  for (const dx of [-30, 0, 30]) pixel(plain, x + dx, y).forEach((v, i) => assert.ok(Math.abs(v - pixel(turned, 200 - x + dx, y)[i]) < 12, `${dx}`))
  const shaded = render(shot, [...lone, ball([0.35, 1.5, 0.95], 0.12, 0)], stuffs, view)
  assert.ok(sum(pixel(shaded, x, y)) < sum(pixel(plain, x, y)) - 80)
})

test('a shadow lies on the floor, away from the light, and fades with the height', () => {
  const low = [ball([0, 0.2, 0], 0.2, 0)], high = [ball([0, 0.8, 0], 0.2, 0)]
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
