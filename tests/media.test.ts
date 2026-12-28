import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { around, follow, moments, place, room, same, thin, tiles, whereabouts, type Box } from '../src/media/pick.ts'
import { album } from '../src/media/pictures.ts'
import { batting } from '../src/sports/batting/index.ts'
import { pitching } from '../src/sports/pitching/index.ts'
import type { Ctx, Frame, Sport, Track } from '../src/types.ts'
import { atRate, dice, fixture, FIXTURES, PITCHES, stretched } from './helpers.ts'

/** A real swing or pitch as the model sees it 30 times a second, on a clock that starts at 0, `slow` times slower than life. */
function swing(name: (typeof FIXTURES | typeof PITCHES)[number], slow = 1, fps = 30): { who: Frame[]; contact: number } {
  const { raw, truth } = fixture(name), zero = raw.frames[0].t, [a, b] = truth.contact ?? truth.release
  const frames = atRate(stretched({ ...raw, frames: raw.frames.map(f => ({ ...f, t: f.t - zero })) }, slow), fps).frames as Frame[]
  return { who: frames, contact: ((raw.frames[a].t + raw.frames[b].t) / 2 - zero) * slow }
}

const moved = (who: Frame[], dx: number, dy: number, zoom = 1): Frame[] => who.map(f => ({ ...f, p: f.p.map(q => ({ ...q, x: q.x * zoom + dx, y: q.y * zoom + dy })) }))
const still = (who: Frame[]): Frame[] => who.map(f => ({ ...f, p: who[0].p, w: who[0].w }))
const inside = (b: Box, width: number, height: number) => b.x >= 0 && b.y >= 0 && b.w > 0 && b.h > 0 && b.x + b.w <= width + 1e-9 && b.y + b.h <= height + 1e-9

test('frames are chosen evenly, at every rate, and not more than asked for', () => {
  for (const fps of [24, 25, 29.97, 50, 59.94, 120, 240]) {
    const times = Array.from({ length: Math.round(2 * fps) + 1 }, (_, i) => 5 + i / fps)
    const kept = thin(times, 150), gaps = kept.slice(1).map((t, i) => t - kept[i])
    assert.ok(kept.length <= 152 && kept.length >= Math.min(times.length, 75), `${fps}: ${kept.length}`)
    assert.ok(Math.max(...gaps) - Math.min(...gaps) < 1e-9, `${fps} is uneven`)
  }
  const roll = dice(3), wild: number[] = [0]
  while (wild.at(-1)! < 10) wild.push(wild.at(-1)! + 0.004 + 0.03 * roll())
  const kept = thin(wild, 100), gaps = kept.slice(1).map((t, i) => t - kept[i])
  assert.ok(kept.length <= 102 && Math.max(...gaps) < 0.1 + 0.034, `${kept.length}, ${Math.max(...gaps)}`)
})

test('squares cover the picture and stay inside', () => {
  for (const [width, height] of [[1920, 1080], [1080, 1920], [640, 480], [500, 500]]) {
    for (const side of [Math.max(width, height), Math.min(width, height), Math.min(width, height) / 2]) {
      const all = tiles(width, height, side)
      assert.ok(all.every(b => inside(b, width, height)))
      for (let x = 1; x < width; x += 37) for (let y = 1; y < height; y += 37) assert.ok(all.some(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h), `${width}x${height}/${side} misses ${x},${y}`)
    }
    for (const at of [{ x: 0, y: 0 }, { x: width, y: height }]) assert.ok(inside(around(at, 700, width, height), width, height))
  }
})

test('one person keeps one list through gaps, double findings and other people', () => {
  const { who } = swing('left-chest-30fps', 1, 10), other = moved(still(who), 700, 60, 0.9)
  const people = follow(who.map((f, i) => (i % 7 === 3 ? [other[i]] : i % 2 ? [f, moved([f], 9, 5)[0], other[i]] : [other[i], f])))
  assert.equal(people.length, 2)
  const mine = people.find(p => place(p[0]).x < 500)!
  assert.equal(mine.length, who.filter((_, i) => i % 7 !== 3).length)
  assert.ok(mine.every(f => place(f).x < 500))
})

test('whoever turns up near the place of somebody long out of sight is somebody else', () => {
  const { who } = swing('left-chest-30fps', 1, 10), { tall } = place(who[0]), late = who.length - 3
  // Two pictures without him are nothing. When the model loses him for good, the catcher behind him gets up.
  const people = follow(who.map((f, i) => (i === 3 || i === 4 ? [] : i < 8 ? [f] : i < late ? [] : moved([f], 0.35 * tall, 0.1 * tall))))
  assert.deepEqual(people.map(p => p.length), [6, 3])
})

test('a few pictures seconds apart still show one person, though nobody stands quite still', () => {
  const { who } = swing('left-chest-30fps'), { tall } = place(who[0])
  assert.equal(follow(Array.from({ length: 6 }, (_, i) => moved([{ ...who[0], t: 1.5 * i }], (i % 2) * 0.25 * tall, 0))).length, 1)
})

test('the finding at the expected place is taken, and nobody rather than somebody else', () => {
  const { who } = swing('right-back-24fps'), near = whereabouts(who.filter((_, i) => i % 6 === 0), who[33].t)
  const [other] = moved([who[33]], 330, 0)
  assert.equal(same([other, who[33]], near), who[33])
  assert.equal(same([other], near), undefined)
  assert.equal(same(moved([who[33]], near.x / 2, near.y / 2, 0.5), near), undefined, 'half as tall is somebody further away')
})

for (const name of FIXTURES) {
  test(`${name}: the athlete is the one who swings, and waiting is no movement`, () => {
    const { who, contact } = swing(name, 1, 12), idle = moved(still(who), 640, -40, 1.1)
    // Somebody who is not there: seen for four pictures, with hands that jump.
    const ghost = moved([0, 0, who.length - 1, who.length - 1].map((k, i) => ({ ...who[k], t: who[i + 1].t })), 300, 300, 1.3)
    const [best] = moments(follow(who.map((f, i) => [idle[i], f, ...ghost.filter(g => g.t === f.t)])), batting.trace)
    assert.ok(place(best.who[0]).x < 640 && best.who.length === who.length)
    assert.ok(best.t > contact - 0.3 && best.t < contact + 0.7, `${best.t} for ${contact}`)
    assert.deepEqual(moments([who.filter(f => f.t < contact - 0.6)], batting.trace), [])
  })

  test(`${name}: the kept part of the picture has room for the whole body and a bat, and stays inside`, () => {
    const wide = moved(swing(name).who, 900, 300)
    for (const [width, height] of [[2400, 1300], [1500, 1000]]) {
      const box = room(wide, 0, wide.at(-1)!.t, width, height)
      assert.ok(inside(box, width, height))
      for (const f of wide) {
        const { x, y, tall } = place(f), feet = Math.max(...f.p.map(q => q.y))
        assert.ok(box.x <= Math.max(0, x - 0.9 * tall) && box.x + box.w >= Math.min(width, x + 0.9 * tall), `${x} in ${JSON.stringify(box)}`)
        assert.ok(box.y <= Math.max(0, y - 0.8 * tall) && box.y + box.h >= Math.min(height, feet), `${y} in ${JSON.stringify(box)}`)
      }
    }
  })
}

test('pictures are ready in time while playing in a loop, few are kept and none is left behind', async () => {
  let open = 0, most = 0, loads = 0, shown = -1
  const createImageBitmap = async ({ id }: { id: number }) => {
    most = Math.max(most, ++open)
    return { id, close: () => open-- }
  }
  Object.assign(globalThis, { createImageBitmap })
  const pictures = album(Array.from({ length: 120 }, (_, id) => ({ id })) as never, () => loads++), ctx = { drawImage: ({ id }: { id: number }) => (shown = id) } as unknown as Ctx
  const decoded = () => new Promise(done => setImmediate(done))
  pictures.draw(ctx, 0)
  assert.ok(shown < 0)
  await decoded()
  assert.equal(loads, 1)
  for (let i = 0; i < 360; i++) {
    pictures.draw(ctx, i % 120)
    assert.equal(shown, i % 120, `picture ${i} was late`)
    await decoded()
  }
  pictures.draw(ctx, 60)
  assert.ok(shown !== 60 && Math.abs(shown - 60) < 60, 'something near is shown meanwhile')
  await pictures.load(60)
  pictures.draw(ctx, 60)
  assert.equal(shown, 60)
  assert.ok(most <= 24 + 8, `${most} at once`)
  pictures.close()
  await decoded()
  assert.equal(open, 0)
})

test('whoever drags through the whole swing gets the last picture, not all of them one after the other', async () => {
  let asked = 0, shown = -1
  Object.assign(globalThis, { createImageBitmap: async ({ id }: { id: number }) => (asked++, { id, close() {} }) })
  const ctx = { drawImage: ({ id }: { id: number }) => (shown = id) } as unknown as Ctx
  const pictures = album(Array.from({ length: 120 }, (_, id) => ({ id })) as never, () => pictures.draw(ctx, 119))
  for (let i = 0; i < 120; i++) pictures.draw(ctx, i)
  assert.ok(asked <= 8, `${asked} at once`)
  for (let i = 0; i < 3; i++) await new Promise(done => setImmediate(done))
  assert.equal(shown, 119)
  assert.ok(asked < 24, `${asked} in all`)
})

// The real openVideo, with recorded skeletons in place of the decoder and the model. What the hands hold has its own test.
const stubs: Record<string, string> = {
  './reader.ts': 'export const read = async () => film.video',
  './held.ts': 'export const findHeld = async (shots, track) => track.frames.map((_, k) => ({ from: { x: k, y: 0 }, tip: { x: k, y: 1 }, sure: true }))',
  './pose.ts': 'export const ready = async () => {}, see = async (picture, box) => film.see(picture, box)',
}
registerHooks({
  resolve: (name, context, next) => (stubs[name] && context.parentURL?.endsWith('/media/video.ts') ? { url: `data:text/javascript,${encodeURIComponent(stubs[name])}`, shortCircuit: true } : next(name, context)),
})
Object.assign(globalThis, {
  OffscreenCanvas: function (this: object, width: number, height: number) {
    Object.assign(this, { width, height, getContext: () => ({ drawImage() {}, getImageData: () => ({}) }), convertToBlob: async () => { throw new Error('waits for an idle page') } })
  },
  // Chrome keeps whoever asks for a Blob waiting while the page has anything to do, so nobody may ask.
  document: { createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => film.jpeg, toBlob() { throw new Error('waits for an idle page') } }) },
})
declare const film: { jpeg: string }
const { MediaError, openVideo } = await import('../src/media/video.ts')

function play(people: Frame[][], o: { at?: number; slow?: number; signal?: AbortSignal; onProgress?(): void } = {}, sport: Sport = batting) {
  const times = people.map((all, i) => all[0]?.t ?? i / 30), looked: number[] = [], asked: string[] = []
  const video = {
    width: 1300, height: 720, times,
    async *pictures(at: number[]) {
      for (const timestamp of at) {
        looked.push(timestamp)
        yield { timestamp, draw() {} }
      }
    },
    close: () => (film.closed = true),
  }
  const film = { video, jpeg: 'data:image/jpeg;base64,/9j/2Q==', closed: false, see: (picture: { timestamp: number }, box: Box) => {
    asked.push(`${picture.timestamp} ${Object.values(box)}`)
    // The model misses people who fill less than a quarter of its view.
    return people[times.indexOf(picture.timestamp)].filter(f => { const q = place(f); return q.tall > Math.max(box.w, box.h) / 4 && q.x > box.x && q.x < box.x + box.w && q.y > box.y && q.y < box.y + box.h })
  } }
  Object.assign(globalThis, { film })
  const clip = openVideo(new File([], 'x.mp4'), sport, { signal: new AbortController().signal, onProgress() {}, ...o })
  return { clip, film, looked, asked }
}

for (const name of FIXTURES) {
  // From behind, the hidden hands hardly tell how fast they are, and slow motion has to show clearly.
  for (const slow of name === 'right-back-24fps' ? [1, 2] : [1, 2, 4, 16]) {
    test(`${name}: contact and speed are found in footage ${slow} times slower than life`, async () => {
      const { who, contact } = swing(name, slow), idle = moved(still(who), 640, 0)
      const { clip, film, asked } = play(who.map((f, i) => [idle[i], f]))
      const { track, at, slow: found, close } = await clip
      assert.equal(found, slow)
      assert.ok(Math.abs(at - contact) < 0.1 * slow, `${at} for ${contact}`)
      const first = track.frames[0].t, last = track.frames.at(-1)!.t
      assert.ok(first <= Math.max(0, at / slow - 0.8) + 0.05 && last >= Math.min(who.at(-1)!.t, at + 0.4 * slow) / slow - 0.05, `${first} to ${last} around ${at / slow}`)
      assert.ok(track.frames.length <= 152 && track.width <= 960 && track.height <= 960)
      assert.ok(film.closed)
      const again = asked.length - new Set(asked).size
      assert.ok(again <= 6, `the model saw ${again} pictures twice`)
      close()
    })
  }
}

/** What a camera at a match sees: the batter runs off to `side` once he has finished, swinging his arms, and the catcher behind him gets up slowly, hands first. Half hidden, he is read a little differently in every picture. */
function match(name: (typeof FIXTURES)[number], slow = 1): { people: Frame[][]; contact: number } {
  const { who, contact } = swing(name, slow), { x, tall } = place(who[0]), end = contact + 0.45 * slow, side = name === 'left-chest-30fps' ? -1 : 1, roll = dice(5)
  const last = who.filter(f => f.t <= end), stop = last.at(-1)!, run = Array.from({ length: Math.round(1.5 * slow * 30) }, (_, i) => {
    const t = (i + 1) / 30 / slow, stride = 2 * Math.PI * 1.6 * t
    return { ...stop, t: stop.t + (i + 1) / 30, p: stop.p.map((q, j) => {
      const arm = j > 14 && j < 23, leg = j > 24, way = side * tall * (0.4 * t + 1.6 * t * t)
      return { ...q, x: q.x + way + (arm ? 0.3 * tall * Math.sin(stride) : leg ? (j % 2 ? 1 : -1) * 0.2 * tall * Math.sin(stride) : 0) }
    }) }
  })
  const batter = [...last, ...run]
  const people = batter.map(f => {
    const up = Math.min(1, Math.max(0, (f.t - contact) / slow)), size = 0.6 + 0.2 * up, jump = () => 0.12 * tall * (roll() - 0.5)
    const [c] = moved([{ ...who[0], t: f.t }], 0, 0, size), at = place(c), dx = x - side * 0.62 * tall - at.x + jump(), dy = place(who[0]).y + 0.12 * tall - at.y + jump(), hands = [jump(), jump() - 0.15 * up * tall]
    return [{ ...c, p: c.p.map((q, j) => ({ ...q, x: q.x + dx + (j > 14 && j < 23 ? hands[0] : 0), y: q.y + dy + (j > 14 && j < 23 ? hands[1] : 0) })) }, f]
  })
  return { people, contact }
}

for (const name of FIXTURES) for (const slow of [1, 8, 16]) {
  test(`${name}: at a match, ${slow} times slower than life, the swing is found, not the run to first base nor the catcher`, async () => {
    const { people, contact } = match(name, slow), [best] = moments(follow(people.filter((_, i) => i % 3 === 0)), batting.trace)
    assert.ok(best.who.includes(people[0][1]) && (slow > 1 || Math.abs(best.t - contact) < 0.35), `best at ${best.t} for ${contact}`)
    const { at, slow: found, track } = await play(people).clip, { facing } = batting.analyze(track)
    assert.ok(found === slow && Math.abs(at - contact) < 0.1 * slow, `${at} x${found} for ${contact}`)
    assert.equal(facing.lead, name === 'left-chest-30fps' ? 'right' : 'left')
  })
}

test('an analysed video has in every frame what was found there, and a hidden hand beside its partner', async () => {
  const { who } = swing('left-chest-30fps'), { track } = await play(who.map(f => [{ ...f, p: f.p.map((q, i) => (i === 16 ? { ...q, v: 0 } : q)) }])).clip
  track.frames.forEach((f, k) => assert.equal(f.held?.tip.x, k))
  assert.ok(track.frames.every(({ p }) => Math.hypot(p[15].x - p[16].x, p[15].y - p[16].y) < 25))
})

test('the kept pictures are compressed at once, however busy the page is, and no memory for them is no empty picture', async () => {
  const { who } = swing('left-chest-30fps'), { track, pictures } = await play(who.map(f => [f])).clip
  assert.equal(pictures.length, track.frames.length)
  assert.equal(pictures[0].type, 'image/jpeg')
  assert.deepEqual([...new Uint8Array(await pictures[0].arrayBuffer())], [0xff, 0xd8, 0xff, 0xd9])
  const { clip, film } = play(who.map(f => [f]))
  film.jpeg = 'data:,'
  await assert.rejects(clip, (e: Error) => e instanceof MediaError && /メモリが足りず/.test(e.message))
  assert.ok(film.closed)
})

test('hands that are joined do not move the anchor away from the pictures that were kept', async () => {
  const { who, contact } = swing('left-chest-30fps')
  // After contact the hand that is seen well goes down and up once more, while the hidden one is read as far on the other side.
  const people = who.map(f => ({ ...f, p: f.p.map((q, i) => {
    const late = f.t - contact - 0.1
    return late < 0 || i < 15 || i > 22 ? q : { ...q, y: q.y + (i % 2 ? 1 : -1) * Math.sin(Math.min(1, late * 4) * Math.PI) * 0.6 * place(f).tall, v: i % 2 ? 1 : 0.05 }
  }) }))
  const { track } = await play(people.map(f => [f])).clip, { t } = track.frames[batting.analyze(track).auto]
  assert.ok(Math.abs(t - contact) < 0.1, `${t} for ${contact}`)
})

/** The same with `before` seconds of waiting ahead of it and `after` seconds behind. */
function padded(who: Frame[], before: number, after: number): Frame[] {
  const wait = (f: Frame, seconds: number, from: number) => Array.from({ length: Math.round(seconds * 30) }, (_, i) => ({ ...f, t: from + i / 30 }))
  return [...wait(who[0], before, 0), ...who.map(f => ({ ...f, t: f.t + before })), ...wait(who[who.length - 1], after, before + who[who.length - 1].t + 1 / 30)]
}

for (const name of FIXTURES) {
  test(`${name}: whoever else moves his hands slowly or stands larger in the picture is not the athlete`, async () => {
    const { who, contact } = swing(name), film = padded(who, 3, 3), [first] = who, tall = place(first).tall
    // From second 1 on he lifts his hands from the hips by a third of his height.
    const slowly = film.map(f => ({ ...f, w: first.w, p: first.p.map((q, i) => (i > 14 && i < 23 ? { ...q, y: first.p[23].y - Math.min(1, Math.max(0, (f.t - 1) / 1.5)) * 0.35 * tall } : q)) }))
    const to = (list: Frame[], height: number, x: number) => { const k = height / tall, at = place(first); return moved(list, x - at.x * k, 400 - at.y * k, k) }
    // From the hit on the camera follows the ball.
    const pan = (list: Frame[]) => list.map(f => moved([f], -Math.max(0, f.t - contact - 3) * 260, 0)[0])
    const byHand = { at: contact + 3, slow: 1 }
    // The model does not see the smaller athlete before it looks closer, and the search on its own stops at the other one.
    for (const [height, o, turns] of [[450, {}], [450, {}, true], [450, byHand], [220, byHand]] as const) {
      const [batter, other] = [to(film, height, 950), to(slowly, 600, 350)].map(list => (turns ? pan(list) : list)), { at, slow, track } = await play(batter.map((f, i) => [other[i], f]), o).clip
      assert.ok(slow === 1 && Math.abs(at - contact - 3) < 0.15 && place(track.frames[0]).tall < 1.2 * height, `${height}: ${at} x${slow} for ${contact + 3}, ${place(track.frames[0]).tall} px`)
    }
  })
}

const soft = (u: number) => { const v = Math.min(1, Math.max(0, u)); return v * v * (3 - 2 * v) }
/** One hand goes up by so many standing heights. */
const lift = (f: Frame, up: number): Frame => ({ ...f, p: f.p.map((q, i) => (i > 12 && i < 23 && i % 2 === 0 ? { ...q, y: q.y - up * place(f).tall * (i < 15 ? 0.5 : 1) } : q)) })

for (const name of FIXTURES) {
  test(`${name}: a hand at the helmet does not hide the swing, though the camera turns after the ball`, async () => {
    const { who, contact } = swing(name), { tall } = place(who[0])
    for (const side of [1, -1]) {
      const film = padded(who, 7, 2).map(f => moved([lift(f, 0.5 * (soft((f.t - 1) / 0.4) - soft((f.t - 1.9) / 0.4)))], side * 1.4 * tall * Math.min(1.2, Math.max(0, f.t - 7 - contact)), 0))
      const { at, slow } = await play(film).clip
      assert.ok(slow === 1 && Math.abs(at - 7 - contact) < 0.15, `${at} x${slow} for ${7 + contact}`)
    }
  })
}

for (const name of PITCHES.slice(0, 2)) {
  test(`${name}: neither a hand at the cap, nor somebody else who moves slowly, nor a stride half unseen hides the pitch`, async () => {
    const { who, contact } = swing(name), { tall } = place(who[0])
    const unseen = (from: number, to: number) => padded(who, 4, 2).map(f => (f.t > 4 + contact + from && f.t < 4 + contact + to ? [] : [f]))
    const scenes: Record<string, [number, Frame[][]]> = {
      cap: [4, padded(who, 4, 2).map(f => [lift(f, 0.4 * (soft((f.t - 1.5) / 0.4) - soft((f.t - 2.3) / 0.4)))])],
      other: [25, padded(who, 25, 10).map(f => [f, ...moved([lift({ ...who[0], t: f.t }, 0.175 * (1 - Math.cos(f.t)))], 1.3 * tall, 0.1 * tall, 0.9)])],
      stride: [4, unseen(-0.5, -0.15)],
      release: [4, unseen(-0.4, 0)],
    }
    for (const [what, [before, people]] of Object.entries(scenes)) {
      const { at, slow } = await play(people, {}, pitching).clip.catch((e: Error) => assert.fail(`${what}: ${e.message}`))
      assert.ok(slow === 1 && Math.abs(at - before - contact) < 0.15, `${what}: ${at} x${slow} for ${before + contact}`)
    }
  })
}

for (const [before, after] of [[12, 8], [31.3, 17]]) {
  test(`one swing is found in a video of ${Math.round(before + after)} seconds`, async () => {
    const { who, contact } = swing('left-chest-30fps'), { clip, looked } = play(padded(who, before, after).map(f => [f]))
    const { at, track } = await clip
    assert.ok(Math.abs(at - before - contact) < 0.1, `${at} for ${before + contact}`)
    assert.ok(track.frames.length > 55 && looked.length < 100 + 4 * (before + after) + 130, `${track.frames.length} kept, ${looked.length} looked at`)
  })
}

test('in a long video a few pictures a second still point to the swing', () => {
  const { who, contact } = swing('right-back-24fps'), film = padded(who, 10, 8)
  for (let from = 0; from < 9; from++) {
    const found = moments([film.filter((_, i) => i % 9 === from)], batting.trace, false).map(m => m.t - 10 - contact)
    assert.ok(found.some(off => Math.abs(off) < 0.7), `from ${from}: ${found}`)
  }
})

for (const name of FIXTURES) {
  test(`${name}: slow motion from a phone, which ends at normal speed, is taken for what it is`, async () => {
    const { who, contact } = swing(name, 8), last = who.at(-1)!
    // Back to where the swing began in a third of a second, faster than anything in the slow part.
    const back = atRate({ width: 0, height: 0, frames: [last, { ...who[0], t: last.t + 0.3 }, { ...who[0], t: last.t + 0.8 }] }, 30).frames.slice(1) as Frame[]
    const { at, slow } = await play([...who, ...back].map(f => [f])).clip
    assert.ok(slow === 8 && Math.abs(at - contact) < 0.8, `${at} x${slow} for ${contact}`)
  })
}

test('footage that was first taken for slow motion ends up with every picture of the swing', async () => {
  let asked = 0
  const { who, contact } = swing('left-chest-30fps'), hasty = { ...batting, guessSlow: (track: Track) => (asked++ ? batting.guessSlow(track) : 4) }
  const { slow, at, track } = await play(padded(who, 5, 4).map(f => [f]), {}, hasty).clip
  assert.ok(slow === 1 && Math.abs(at - 5 - contact) < 0.1, `${at} x${slow}`)
  assert.ok(track.frames[1].t - track.frames[0].t < 0.034, 'pictures were left out')
})

test('a moment picked by hand is looked at and nothing else', async () => {
  const { who, contact } = swing('left-chest-30fps', 2), later = who.map(f => ({ ...f, t: f.t + who.at(-1)!.t + 1 / 30 }))
  const { clip, looked } = play([...who, ...later].map(f => [f]), { at: contact, slow: 2 })
  const { at, slow } = await clip
  assert.ok(Math.abs(at - contact) < 0.2 && slow === 2, `${at} x${slow}`)
  assert.ok(Math.max(...looked) <= contact + 1.4 + 0.01)
})

test('no athlete, no movement and giving up each end in their own way', async () => {
  const { who } = swing('right-back-24fps')
  const empty = play(who.map(() => []))
  await assert.rejects(empty.clip, (e: Error) => e instanceof MediaError && /人が見つかりません/.test(e.message))
  await assert.rejects(play(still(who).map(f => [f])).clip, (e: Error) => e instanceof MediaError && /動きが見つかりません/.test(e.message))
  const job = new AbortController()
  let steps = 0
  const { clip, film, looked } = play(who.map(f => [f]), { signal: job.signal, onProgress: () => ++steps === 9 && job.abort() })
  await assert.rejects(clip, { name: 'AbortError' })
  assert.ok(film.closed && looked.length <= 10, `${looked.length} pictures`)
})
