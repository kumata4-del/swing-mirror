import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Solid } from '../src/core/figure/solid.ts'
import { batter } from '../src/sports/batting/demo/figure.ts'
import { shotOf } from '../src/sports/batting/demo/swing.ts'
import { pitcher } from '../src/sports/pitching/demo/figure.ts'
import { shotOf as moundOf } from '../src/sports/pitching/demo/throw.ts'

const STEP = 1 / 240

/** An athlete in every movement from one moment to another, how fast a corner may be there, and how long an edge. A forearm whose twist jumps to the other end of its range is far faster. */
const ALL: [string, (t: number) => Solid[], number, number, number, number][] = [
  ...(['ideal', 'lunge', 'door', 'bob'] as const).map((s): typeof ALL[0] => [s, t => batter(shotOf(s), s, t), -1, 0.6, 16, 0.13]),
  ...(['ideal', 'elbow', 'early', 'knee'] as const).flatMap((s): typeof ALL => [[-1.6, -0.15, 10], [-0.15, 0.1, 52], [0.1, 0.6, 24]].map(([from, to, quick]) => [s, t => pitcher(moundOf(s), s, t), from, to, quick, 0.13])),
]

test('the skin of the athlete neither tears nor jumps in any movement', () => {
  for (const [name, make, from, to, quick, wide] of ALL) {
    let last: Float32Array | undefined
    for (let t = from; t < to; t += STEP) {
      const [{ at, normal, faces }] = make(t), when = `${name} ${t.toFixed(3)}`
      const apart = (i: number, other: Float32Array, j: number) => Math.hypot(at[i] - other[j], at[i + 1] - other[j + 1], at[i + 2] - other[j + 2])
      let fast = 0, long = 0
      for (let i = 0; i < at.length; i += 3) {
        assert.ok(Number.isFinite(at[i] + at[i + 1] + at[i + 2] + normal[i] + normal[i + 1] + normal[i + 2]), when)
        if (last) fast = Math.max(fast, apart(i, last, i) / STEP)
      }
      for (let f = 0; f < faces.length; f++) long = Math.max(long, apart(3 * faces[f], at, 3 * faces[f % 3 === 2 ? f - 2 : f + 1]))
      assert.ok(fast < quick, `${when}: a corner at ${fast.toFixed(1)} m/s`)
      assert.ok(long < wide, `${when}: an edge of ${(100 * long).toFixed(0)} cm`)
      last = at
    }
  }
})

test('two athletes can be on the page at the same time', () => {
  const [one] = batter(shotOf('ideal'), 'ideal', 0), before = one.at.slice()
  batter(shotOf('bob'), 'bob', -0.5)
  assert.deepEqual(one.at, before)
})
