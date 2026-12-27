import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCanvas } from '@napi-rs/canvas'
import { mirror } from '../src/core/landmarks.ts'
import { findHeld, type Shots } from '../src/media/held.ts'
import { batting } from '../src/sports/batting/index.ts'
import type { Clip, Ctx, Held, Track } from '../src/types.ts'

/** Small pictures of a drawn swing about 30 times a second, and the same moments of its track: there the bat is known. With `pan` the camera follows the batter past a wall, so many small pixels a frame. */
function film(clip: Clip, mirrored = false, pan = 0, flicker = 0): { shots: Shots; track: Track } {
  const all = clip.track, every = Math.round(1 / 30 / all.frames[1].t), zoom = 144 / batting.analyze(all).body.scale
  const width = Math.round(all.width * zoom), height = Math.round(all.height * zoom), ids = all.frames.map((_, i) => i).filter(i => i % every === 0)
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d')
  const data = ids.map((i, n) => {
    ctx.resetTransform()
    // Dark on one side and bright on the other, and the batter in front of the edge in the middle of the time.
    if (pan) for (let b = 0; b < 3000; b++) {
      ctx.fillStyle = `hsl(${(b * 137) % 360} 20% ${(b % 75 < 37 ? 8 : 60) + ((b * 61) % 25)}%)`
      ctx.fillRect(((b % 75) - 37) * 10 + width / 2 + (n - ids.length / 2) * pan, Math.floor(b / 75) * 10, 10, 10)
    }
    ctx.setTransform(mirrored ? -zoom : zoom, 0, 0, zoom, mirrored ? width : 0, 0)
    clip.draw(ctx as unknown as Ctx, i, pan > 0)
    return new Uint8ClampedArray(ctx.getImageData(0, 0, width, height).data).map(v => v * (1 + flicker * Math.sin(2.1 * n + 1)))
  })
  const track = { ...all, frames: ids.map(i => all.frames[i]) }
  return { shots: { width, height, data }, track: mirrored ? mirror(track) : track }
}

const find = (shots: Shots, track: Track, tick = async () => {}) => findHeld(shots, track, batting.analyze(track), batting, tick)
const angle = ({ from, tip }: Held) => Math.atan2(tip.y - from.y, tip.x - from.x)

const [lunge, , bob] = batting.demos
for (const [name, clip, mirrored, pan, flicker] of [['a swing to the right', lunge.ideal(), false, 0, 0], ['one to the left', lunge.self(), true, 0, 0], ['one from a turning camera', bob.self(), false, 3, 0], ['one under flickering lamps', bob.self(), false, 3, 0.2]] as const) {
  test(`the bat is followed in ${name}`, async () => {
    const { shots, track } = film(clip, mirrored, pan, flicker)
    const { phases, body } = batting.analyze(track), held = await find(shots, track) ?? assert.fail('no bat')
    const from = phases.stance, to = phases.follow, sure = held.slice(from, to + 1).filter(h => h.sure).length
    assert.ok(sure > 0.7 * (to + 1 - from), `sure in ${sure} of ${to + 1 - from} frames`)
    for (let k = from; k <= to; k++) {
      const truth = track.frames[k].held!, off = Math.abs(((angle(held[k]) - angle(truth)) * 180 / Math.PI + 540) % 360 - 180), far = Math.hypot(held[k].tip.x - truth.tip.x, held[k].tip.y - truth.tip.y) / body.scale
      if (held[k].sure) assert.ok(off < 20 && far < 0.17, `frame ${k}: ${off.toFixed(0)} degrees, ${(100 * far).toFixed(0)} % of the height`)
    }
  })
}

test('where nothing can be seen nothing is claimed, and giving up stops the search', async () => {
  const { shots, track } = film(lunge.ideal())
  assert.equal(await find({ ...shots, data: shots.data.map(() => shots.data[0]) }, track), null)
  let ticks = 0
  await assert.rejects(find(shots, track, async () => { if (++ticks === 5) throw new Error('enough') }), /enough/)
  assert.equal(ticks, 5)
})
