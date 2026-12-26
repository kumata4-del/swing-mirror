import assert from 'node:assert/strict'
import { test } from 'node:test'
import { covers, frameAt, relTime } from '../src/core/sync.ts'
import type { Track } from '../src/types.ts'

const clip = (fps: number, seconds: number, start = 0): Track => ({
  width: 100, height: 100,
  frames: Array.from({ length: Math.round(fps * seconds) + 1 }, (_, i) => ({ t: start + i / fps, p: [], w: [] })),
})

test('two clips with different frame rates and start times meet at 0.00 on their anchor frames', () => {
  const a = clip(60, 2), b = clip(24, 3, 5.4)
  const [ia, ib] = [71, 30]
  assert.equal(frameAt(a, ia, 0), ia)
  assert.equal(frameAt(b, ib, 0), ib)
  assert.equal(relTime(a, ia, ia), 0)
  assert.equal(relTime(b, ib, ib), 0)
})

test('away from the anchor both clips show the same moment to within half a frame', () => {
  const a = clip(120, 2), b = clip(30, 2, 1.7)
  for (let t = -0.8; t <= 0.4; t += 0.013) {
    assert.ok(Math.abs(relTime(a, 130, frameAt(a, 130, t)) - t) <= 0.5 / 120 + 1e-9)
    assert.ok(Math.abs(relTime(b, 35, frameAt(b, 35, t)) - t) <= 0.5 / 30 + 1e-9)
  }
})

test('moving the anchor by one frame moves the other clip by exactly that frame', () => {
  const b = clip(30, 2)
  assert.equal(frameAt(b, 31, 0) - frameAt(b, 30, 0), 1)
  assert.equal(frameAt(b, 31, -0.2) - frameAt(b, 30, -0.2), 1)
})

test('uneven frame times are respected', () => {
  const t = [0, 0.03, 0.1, 0.11, 0.2]
  const track: Track = { width: 1, height: 1, frames: t.map(t => ({ t, p: [], w: [] })) }
  assert.equal(frameAt(track, 2, -0.06), 1)
  assert.equal(frameAt(track, 2, 0.04), 3)
  assert.equal(frameAt(track, 2, 0.06), 4)
})

test('outside the footage the end frames hold and are marked as not covered', () => {
  const a = clip(30, 1)
  assert.equal(frameAt(a, 15, -9), 0)
  assert.equal(frameAt(a, 15, 9), 30)
  assert.equal(covers(a, 15, -0.8), false)
  assert.equal(covers(a, 15, -0.5), true)
  assert.equal(covers(a, 15, 0.5), true)
  assert.equal(covers(a, 15, 0.6), false)
})

test('a clip of one frame does not break', () => {
  const one = clip(30, 0)
  assert.equal(frameAt(one, 0, 0.2), 0)
})
