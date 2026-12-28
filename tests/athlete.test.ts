import assert from 'node:assert/strict'
import { test } from 'node:test'
import { batter } from '../src/sports/batting/demo/figure.ts'
import type { Style } from '../src/sports/batting/demo/swing.ts'

const SIZE = 1.8, STEP = 1 / 240

test('the skin of the athlete neither tears nor jumps in any swing', () => {
  for (const style of ['ideal', 'lunge', 'door', 'bob'] as Style[]) {
    let last: Float32Array | undefined
    for (let t = -1; t < 0.6; t += STEP) {
      const [{ at, normal, faces }] = batter(style, t, SIZE), when = `${style} ${t.toFixed(3)}`
      const apart = (i: number, other: Float32Array, j: number) => Math.hypot(at[i] - other[j], at[i + 1] - other[j + 1], at[i + 2] - other[j + 2])
      let fast = 0, long = 0
      for (let i = 0; i < at.length; i += 3) {
        assert.ok(Number.isFinite(at[i] + at[i + 1] + at[i + 2] + normal[i] + normal[i + 1] + normal[i + 2]), when)
        if (last) fast = Math.max(fast, apart(i, last, i) / STEP)
      }
      for (let f = 0; f < faces.length; f++) long = Math.max(long, apart(3 * faces[f], at, 3 * faces[f % 3 === 2 ? f - 2 : f + 1]))
      // The gloves are the fastest. A forearm whose twist jumps to the other end of its range is half again as fast.
      assert.ok(fast < 16, `${when}: a corner at ${fast.toFixed(1)} m/s`)
      assert.ok(long < 0.13, `${when}: an edge of ${(100 * long).toFixed(0)} cm`)
      last = at
    }
  }
})

test('two athletes can be on the page at the same time', () => {
  const [one] = batter('ideal', 0, SIZE), before = one.at.slice()
  batter('bob', -0.5, SIZE)
  assert.deepEqual(one.at, before)
})
