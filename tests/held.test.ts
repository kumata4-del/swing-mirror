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
    clip.draw(ctx as unknown as Ctx, i, pan ? 'figure' : undefined)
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

/** The bat is there until the batter has finished. Then he lets it go and his hands sink behind the belt of his wide trousers. After that a shadow falls between his feet, the catcher comes up from behind, a sign shows up beside hands that have parted, or a strap stands out behind his back. */
function letGo(clip: Clip, mirrored: boolean, then: 'legs' | 'shadow' | 'catcher' | 'sign' | 'strap'): { shots: Shots; track: Track } {
  const whole = film(clip, mirrored), { shots: { width, height } } = whole, { body: { scale }, phases: { follow }, facing: { dir } } = batting.analyze(whole.track), zoom = width / whole.track.width, tall = scale * zoom
  const canvas = createCanvas(width, height), ctx = canvas.getContext('2d'), every = Math.round(1 / 30 / clip.track.frames[1].t)
  const late = (k: number) => Math.min(1, Math.max(0, (k - follow) / 4))
  const track = { ...whole.track, frames: whole.track.frames.map((f, k) => ({ ...f, p: f.p.map((q, i) => (i > 14 && i < 23 ? { ...q, x: q.x + late(k) * (f.p[24].x + (then === 'sign' ? (i % 2 - 0.5) * 0.2 * scale : 0) - q.x), y: q.y + late(k) * (f.p[24].y - q.y) } : q)) })) }
  const data = track.frames.map((f, k) => {
    const at = (i: number): [number, number] => [f.p[i].x * zoom, f.p[i].y * zoom], ground = at(27)[1] + 0.03 * tall
    const line = (color: string, wide: number, ...ids: number[]) => {
      ctx.beginPath()
      for (const i of ids) ctx.lineTo(...at(i))
      Object.assign(ctx, { strokeStyle: color, lineWidth: 2 * wide * tall, lineCap: 'round', lineJoin: 'round' })
      ctx.stroke()
    }
    ctx.resetTransform()
    ctx.fillStyle = '#3a4450'
    ctx.fillRect(0, 0, width, height)
    if (k <= follow) {
      ctx.setTransform(mirrored ? -zoom : zoom, 0, 0, zoom, mirrored ? width : 0, 0)
      clip.draw(ctx as unknown as Ctx, k * every, 'figure')
      return new Uint8ClampedArray(ctx.getImageData(0, 0, width, height).data)
    }
    ctx.fillStyle = '#a02030'
    if (then === 'catcher') ctx.fillRect(at(24)[0] - dir * (0.75 - 0.2 * late(k)) * tall - 0.2 * tall, ground - 0.7 * tall, 0.4 * tall, 0.7 * tall)
    ctx.fillStyle = '#0c1014'
    if (then === 'shadow') ctx.fillRect(at(24)[0] - 0.015 * tall, at(24)[1], 0.03 * tall, 0.46 * tall)
    for (const side of [0, 1]) {
      line('#c4c4c4', 0.085, 23 + side, 25 + side)
      line('#c4c4c4', 0.07, 25 + side, 27 + side)
    }
    line('#1d2740', 0.09, 11, 12, 24, 23, 11)
    for (const side of [0, 1]) line('#1d2740', 0.035, 11 + side, 13 + side, 15 + side)
    line('#1d2740', 0.08, 0, 0)
    ctx.fillStyle = '#ffffff'
    if (then === 'sign') ctx.fillRect(at(24)[0] - dir * 0.42 * tall, at(24)[1] - 0.015 * tall, dir * 0.42 * tall, 0.03 * tall)
    if (then === 'strap') {
      ctx.lineWidth = 0.03 * tall
      ctx.strokeStyle = '#ffffff'
      ctx.beginPath()
      ctx.moveTo(...at(24))
      ctx.lineTo(at(24)[0] - dir * 0.28 * tall, at(24)[1] - 0.33 * tall)
      ctx.stroke()
    }
    return new Uint8ClampedArray(ctx.getImageData(0, 0, width, height).data)
  })
  return { shots: { width, height, data }, track }
}

for (const then of ['legs', 'shadow', 'catcher', 'sign', 'strap'] as const) test(`once the bat is gone nothing else is taken for it: ${then}`, async () => {
  for (const [clip, mirrored] of [[lunge.ideal(), false], [lunge.self(), true]] as const) {
    const { shots, track } = letGo(clip, mirrored, then), { stance, follow } = batting.analyze(track).phases, held = await find(shots, track) ?? assert.fail('no bat'), sure = held.flatMap((h, k) => (h.sure ? [k] : []))
    assert.ok(sure.filter(k => k >= stance && k <= follow).length > 0.7 * (follow + 1 - stance), `seen in ${sure}`)
    assert.deepEqual(sure.filter(k => k > follow + 1), [], `finished in ${follow}`)
  }
})

test('a batter who finishes with one hand still holds the bat', async () => {
  const { shots, track } = film(lunge.ideal()), { phases: { follow }, body: { scale } } = batting.analyze(track)
  const frames = track.frames.map((f, k) => ({ ...f, p: f.p.map((q, i) => (i > 14 && i < 23 && i % 2 === 0 ? { ...q, y: q.y + 0.12 * scale * Math.min(1, Math.max(0, (k - follow) / 5)) } : q)) }))
  const held = await find(shots, { ...track, frames }) ?? assert.fail('no bat'), after = held.slice(follow + 1)
  assert.ok(after.filter(h => h.sure).length > 0.7 * after.length, `sure in ${after.filter(h => h.sure).length} of ${after.length} frames`)
})

test('a low ball filmed from high up, where the bat is seen beside the feet, is still followed', async () => {
  const { shots, track } = film(lunge.ideal()), { phases: { stance, contact, follow }, body: { scale } } = batting.analyze(track), foot = track.frames[contact].p[27].y, up = foot - track.frames[contact].held!.tip.y
  const held = await find(shots, { ...track, frames: track.frames.map(f => ({ ...f, p: f.p.map((q, i) => (i > 26 ? { ...q, y: q.y - up } : q)) })) }) ?? assert.fail('no bat')
  assert.ok(held.slice(stance, follow + 1).filter(h => h.sure).length > 0.7 * (follow + 1 - stance))
  for (let k = stance; k <= follow; k++) assert.ok(!held[k].sure || Math.hypot(held[k].tip.x - track.frames[k].held!.tip.x, held[k].tip.y - track.frames[k].held!.tip.y) < 0.17 * scale, `frame ${k - contact}`)
})

test('a body read upside down until the end of the clip leaves the bat of the swing', async () => {
  const { shots, track } = film(lunge.ideal()), { stance, follow } = batting.analyze(track).phases, { height, frames } = track
  const held = await find(shots, { ...track, frames: frames.map((f, k) => (k < frames.length - 5 ? f : { ...f, p: f.p.map(q => ({ ...q, y: height - q.y })) })) }) ?? assert.fail('no bat')
  assert.ok(held.slice(stance, follow + 1).filter(h => h.sure).length > 0.7 * (follow + 1 - stance))
})

test('where nothing can be seen nothing is claimed, and giving up stops the search', async () => {
  const { shots, track } = film(lunge.ideal())
  assert.equal(await find({ ...shots, data: shots.data.map(() => shots.data[0]) }, track), null)
  let ticks = 0
  await assert.rejects(find(shots, track, async () => { if (++ticks === 5) throw new Error('enough') }), /enough/)
  assert.equal(ticks, 5)
})
