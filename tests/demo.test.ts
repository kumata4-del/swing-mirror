import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createCanvas, type Canvas } from '@napi-rs/canvas'
import { demos } from '../src/sports/batting/demo/index.ts'
import { landmarks, moments, pose, shotOf, type Pose, type Style } from '../src/sports/batting/demo/swing.ts'
import { dot, len, mix, sub, unit, type V } from '../src/sports/batting/demo/vec.ts'
import type { Ctx } from '../src/types.ts'

const STYLES: Style[] = ['ideal', 'lunge', 'door', 'bob']
const RATE = 240, DEG = 180 / Math.PI

/** Every pose between two moments, 240 a second. */
const film = (style: Style, from = -1.35, to = 0.75) =>
  Array.from({ length: Math.round((to - from) * RATE) + 1 }, (_, i) => ({ t: from + i / RATE, p: pose(style, from + i / RATE, shotOf(style).size) }))
const grip = (p: Pose) => mix(p.hand[0], p.hand[1], 0.5)
const trunk = (p: Pose) => unit(sub(p.neck, p.hips))
/** Seen from above: 0 along the line to the pitcher, 90 when that part of the body looks at him. */
const turn = ([front, rear]: [V, V]) => Math.atan2(rear[2] - front[2], front[0] - rear[0]) * DEG
const angle = (a: V, b: V) => Math.acos(Math.min(1, dot(unit(a), unit(b)))) * DEG

/** The numbers of the targets, straight from the joints. Lengths in percent of the standing height. */
function measure(style: Style) {
  const { size } = shotOf(style), { stance, load, stride, follow } = moments(style), pct = 100 / size
  const [start, land, hit, end] = [stance, stride, 0, follow].map(t => pose(style, t, size))
  const heights = film(style, stance, 0).map(({ p }) => p.head[1]), down = film(style, load, 0).map(({ p }) => p)
  const path = down.map(grip), way = path.slice(1).reduce((sum, g, i) => sum + len(sub(g, path[i])), 0)
  /** The moment a part of the body turns fastest. */
  const peak = (part: (p: Pose) => [V, V]) => {
    const all = film(style, -0.35, 0.2), speed = all.slice(1).map(({ p }, i) => turn(part(p)) - turn(part(all[i].p)))
    return all[speed.indexOf(Math.max(...speed))].t
  }
  return {
    forward: (hit.head[0] - start.head[0]) * pct,
    vertical: (Math.max(...heights) - Math.min(...heights)) * pct,
    chest: turn(land.shoulder),
    separation: turn(land.hip) - turn(land.shoulder),
    depth: Math.max(...film(style, stance, stride).map(({ p }) => p.neck[0] - grip(p)[0])) * pct,
    knee: angle(sub(hit.hip[0], hit.knee[0]), sub(hit.ankle[0], hit.knee[0])),
    drift: (hit.hips[0] - land.hips[0]) * pct,
    detour: (way / len(sub(path[path.length - 1], path[0])) - 1) * 100,
    away: Math.max(...down.map(p => { const v = sub(grip(p), p.hips), a = trunk(p); return Math.sqrt(dot(v, v) - dot(v, a) ** 2) })) * pct,
    ahead: (peak(p => p.shoulder) - peak(p => p.hip)) * 1000,
    axis: angle(trunk(land), trunk(end)),
  }
}
const numbers = Object.fromEntries(STYLES.map(s => [s, measure(s)])) as Record<Style, ReturnType<typeof measure>>

test('bones keep their length to the millimetre and nothing is lost', () => {
  for (const style of STYLES) {
    const { size } = shotOf(style)
    for (const { t, p } of film(style)) {
      for (const i of [0, 1]) {
        for (const [a, b, share] of [[p.hip[i], p.knee[i], 24.5], [p.knee[i], p.ankle[i], 24.6], [p.shoulder[i], p.elbow[i], 18.6], [p.elbow[i], p.wrist[i], 14.6]] as [V, V, number][]) {
          assert.ok(Math.abs(len(sub(a, b)) - (share * size) / 100) < 0.001, `${style} at ${t.toFixed(3)}`)
        }
      }
      assert.equal(landmarks(p, size).length, 33)
      assert.ok([...landmarks(p, size), p.knob, p.tip].flat().every(Number.isFinite), `${style} at ${t.toFixed(3)}`)
    }
  }
})

test('both hands stay on the handle, the rear one above the other', () => {
  for (const style of STYLES) for (const { t, p } of film(style)) {
    const [low, high] = p.hand.map(h => dot(sub(h, p.knob), p.bat))
    for (const h of p.hand) assert.ok(len(sub(h, p.knob)) ** 2 - dot(sub(h, p.knob), p.bat) ** 2 < 1e-6, `${style} at ${t.toFixed(3)}`)
    assert.ok(low > 0.03 && high > low + 0.07 && high < 0.2, `${style} at ${t.toFixed(3)}`)
  }
})

test('planted feet stay where they are', () => {
  for (const style of STYLES) {
    const { stance, stride } = moments(style), all = film(style), last = all[all.length - 1].p
    for (const { t, p } of all) {
      // The foot rolls over its ball, which moves the joint inside it a little.
      assert.ok(len(sub(p.ball[1], last.ball[1])) < 0.01, `${style}, rear foot at ${t.toFixed(3)}`)
      if (t > stride + 0.02) assert.ok(len(sub(p.ball[0], last.ball[0])) < 0.001, `${style}, front foot at ${t.toFixed(3)}`)
      if (t < stance - 0.02) assert.ok(len(sub(p.ball[0], all[0].p.ball[0])) < 0.001, `${style}, front foot at ${t.toFixed(3)}`)
    }
  }
})

test('no joint ever jumps', () => {
  // Metres per second squared. A real swing pulls the hands with about 200, the end of the bat with about 1200.
  const limits: [string, number, (p: Pose) => V][] = [
    ['hips', 25, p => p.hips], ['head', 40, p => p.head], ['front knee', 60, p => p.knee[0]], ['rear knee', 60, p => p.knee[1]], ['front elbow', 260, p => p.elbow[0]], ['rear elbow', 260, p => p.elbow[1]],
    ['front hand', 260, p => p.hand[0]], ['rear hand', 260, p => p.hand[1]], ['bat', 1500, p => p.tip],
  ]
  for (const style of STYLES) {
    const all = film(style).map(({ p }) => p)
    for (const [name, limit, joint] of limits) all.slice(1, -1).forEach((p, i) => {
      const [a, b, c] = [all[i], p, all[i + 2]].map(joint), pull = Math.hypot(a[0] - 2 * b[0] + c[0], a[1] - 2 * b[1] + c[1], a[2] - 2 * b[2] + c[2]) * RATE ** 2
      assert.ok(pull < limit, `${style}, ${name}: ${pull.toFixed(0)} at ${((i + 1) / RATE - 1.35).toFixed(3)}`)
    })
  }
})

test('the ideal has the numbers of a good swing', () => {
  const targets: Record<keyof typeof numbers.ideal, [number, number]> = {
    forward: [1, 4], vertical: [3, 6], chest: [-13, -7], separation: [29, 36], depth: [14, 22], knee: [159, 167], drift: [3, 5], detour: [4, 9], away: [22, 27], ahead: [40, 65], axis: [0, 10],
  }
  for (const [name, [low, high]] of Object.entries(targets)) {
    const value = numbers.ideal[name as keyof typeof targets]
    assert.ok(value >= low && value <= high, `${name} ${value.toFixed(1)} is not between ${low} and ${high}`)
  }
})

test('each fault shows in its own numbers', () => {
  const more = (style: Style, name: keyof typeof numbers.ideal, least: number) => {
    const by = numbers[style][name] - numbers.ideal[name]
    assert.ok(least > 0 ? by >= least : by <= least, `${style}: ${name} differs by ${by.toFixed(1)}, not by ${least}`)
  }
  more('lunge', 'forward', 9)
  more('lunge', 'drift', 2)
  more('lunge', 'knee', -20)
  more('lunge', 'depth', -3)
  more('door', 'detour', 8)
  more('door', 'away', 2)
  more('door', 'chest', 10)
  more('door', 'separation', -10)
  more('bob', 'vertical', 7)
  more('bob', 'axis', 10)
})

test('the clips are two cameras filming the same moment', () => {
  assert.deepEqual(demos.map(d => [d.id, d.label]), [['lunge', '体の突っ込み'], ['door', 'ドアスイング'], ['bob', '頭のブレ']])
  for (const demo of demos) {
    const ideal = demo.ideal(), self = demo.self()
    assert.deepEqual([ideal.name, self.name], ['内蔵のお手本', demo.label])
    for (const [{ track }, fps, before] of [[ideal, 120, 1.15], [self, 100, 1.35]] as const) {
      assert.deepEqual([track.width, track.height, track.frames.length], [720, 960, Math.round((before + 0.75) * fps) + 1])
      assert.ok(track.frames.every((f, i) => Math.abs(f.t - i / fps) < 1e-9 && f.p.length === 33 && f.w.length === 33))
      // The whole body stays in the picture.
      assert.ok(track.frames.every(f => f.p.every(q => q.x > 40 && q.x < 700 && q.y > 100 && q.y < 860)))
    }
  }
})

test('every frame can be painted, with and without the studio', () => {
  /** Takes every call of a canvas and refuses numbers that are none. */
  const call = (...args: unknown[]) => {
    for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) assert.fail('not a number')
    return { addColorStop() {} }
  }
  const strict = new Proxy({}, { set: () => true, get: () => call }) as Ctx
  for (const clip of [demos[0].ideal(), ...demos.map(d => d.self())]) {
    clip.track.frames.forEach((_, i) => {
      clip.draw(strict, i)
      if (i % 10 === 0) clip.draw(strict, i, true)
    })
    const contact = clip.track.frames.length - 1 - Math.round(0.75 / clip.track.frames[1].t)
    for (const i of [0, contact, clip.track.frames.length - 1]) {
      const share = (figureOnly: boolean) => {
        const ctx = createCanvas(180, 240).getContext('2d') as unknown as Ctx
        ctx.scale(0.25, 0.25)
        clip.draw(ctx, i, figureOnly)
        return ctx.getImageData(0, 0, 180, 240).data.filter((v, n) => n % 4 === 3 && v > 200).length / (180 * 240)
      }
      assert.equal(share(false), 1)
      assert.ok(share(true) > 0.04 && share(true) < 0.2, `the batter covers ${share(true)} of the picture`)
    }
  }
})

/** Collects the canvases that the painting of the batters asks the page for. */
function canvases(t: TestContext) {
  const made: Canvas[] = []
  Object.assign(globalThis, { document: { createElement: () => made[made.push(createCanvas(1, 1)) - 1] } })
  t.after(() => Reflect.deleteProperty(globalThis, 'document'))
  return made
}

test('a painted batter is whole and is kept for the next round', t => {
  const made = canvases(t), ctx = createCanvas(180, 240).getContext('2d') as unknown as Ctx
  for (const [n, clip] of [demos[0].ideal(), ...demos.map(d => d.self())].entries()) {
    ctx.setTransform(n % 2 ? 0.25 : -0.25, 0, 0, 0.25, n % 2 ? 0 : 180, 0)
    const round = () => { for (let i = n; i < clip.track.frames.length; i += 9) clip.draw(ctx, i, true) }
    round()
    const mine = made.splice(0)
    assert.ok(mine.length > 20)
    round()
    assert.equal(made.length, 0, 'painted a second time')
    for (const canvas of mine) {
      const { width, height } = canvas, { data } = canvas.getContext('2d').getImageData(0, 0, width, height)
      const seen = (x: number, y: number) => data[4 * (y * width + x) + 3] > 0
      assert.ok(width * height < 180 * 240)
      for (let x = 0; x < width; x++) assert.ok(!seen(x, 0) && !seen(x, height - 1), 'cut off above or below')
      for (let y = 0; y < height; y++) assert.ok(!seen(0, y) && !seen(width - 1, y), 'cut off at a side')
    }
  }
})

test('a batter is coarse while moving, as sharp as the screen at rest, and given back in the end', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const made = canvases(t), ctx = createCanvas(1440, 1920).getContext('2d') as unknown as Ctx, clip = demos[0].self()
  ctx.scale(2, 2)
  let calls = 0
  clip.onload = () => {
    calls++
    clip.draw(ctx, 10, true)
  }
  clip.draw(ctx, 9, true)
  clip.draw(ctx, 10, true)
  t.mock.timers.tick(100)
  // The other batter needs a new picture. This one goes on standing still.
  clip.draw(ctx, 10, true)
  t.mock.timers.tick(50)
  assert.deepEqual([made.length, calls], [3, 1])
  const [, coarse, fine] = made
  assert.ok(Math.abs(fine.height / coarse.height - 2 / 0.6) < 0.03)
  clip.draw(ctx, 10, true)
  t.mock.timers.tick(1000)
  assert.deepEqual([made.length, calls], [3, 1], 'painted again at rest')
  clip.close()
  assert.deepEqual(made.map(c => c.width), [0, 0, 0])
})
