import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCanvas, GlobalFonts, type SKRSContext2D } from '@napi-rs/canvas'
import { hips, LM, mean, mirror, type XY } from '../src/core/landmarks.ts'
import { batting } from '../src/sports/batting/index.ts'
import type { Advice, Clip, Ctx, Frame, Metric, Side, Sport } from '../src/types.ts'
import { drawOverlay, type OverlayOptions } from '../src/view/overlay.ts'
import { drawPanel } from '../src/view/panel.ts'
import { renderReport } from '../src/view/report.ts'

for (const [file, name] of [['num-600', 'SM Num'], ['jp-700', 'SM JP'], ['jp-400', 'SM JP']]) assert.ok(GlobalFonts.registerFromPath(`src/assets/fonts/${file}.woff2`, name))

const sport = {
  label: 'バッティング', anchor: 'hit', traceLabel: 'グリップ軌道',
  phases: [{ id: 'set', label: '構え' }, { id: 'back', label: 'トップ' }, { id: 'hit', label: 'インパクト' }, { id: 'end', label: 'フォロー' }],
  trace: (f: Frame) => mean(f, LM.leftWrist, LM.rightWrist),
} as unknown as Sport
const phases = { set: 2, back: 12, hit: 20, end: 32 }

/** Where the landmarks from the shoulders down stand, in heights: forward and up from the ground between the feet. */
const BODY: Record<number, [number, number]> = {
  [LM.leftShoulder]: [0.08, 0.8], [LM.rightShoulder]: [-0.1, 0.78], [LM.leftHip]: [0.06, 0.5], [LM.rightHip]: [-0.06, 0.5],
  [LM.leftKnee]: [0.12, 0.27], [LM.rightKnee]: [-0.14, 0.27], [LM.leftAnkle]: [0.18, 0.05], [LM.rightAnkle]: [-0.2, 0.05],
  [LM.leftHeel]: [0.16, 0.01], [LM.rightHeel]: [-0.21, 0.01], [LM.leftFoot]: [0.25, 0], [LM.rightFoot]: [-0.16, 0],
}

interface Body { size: number; x: number; y: number; pan?: number; lunge?: number; flip?: boolean; name?: string }

/** A batter made of a few points, `size` pixels tall on the ground at x, y, in a picture that may pan. `at` holds where each picture was painted. */
function side(role: Side['role'], { size, x, y, pan = 0, lunge = 0, flip = false, name = role }: Body) {
  const origin: XY[] = []
  const frames = Array.from({ length: 40 }, (_, n): Frame => {
    const o = { x: x + pan * n, y }
    origin.push(o)
    const swing = Math.min(1, Math.max(0, (n - phases.back) / 14)), turn = -0.6 + swing * 3.6
    const p = Array.from({ length: 33 }, (_, i) => {
      const hand = i >= LM.leftElbow && i <= LM.rightThumb
      const reach = i <= LM.rightElbow ? 0.16 : 0.34
      const [forward, up] = BODY[i] ?? (hand ? [-Math.cos(turn) * reach, 0.72 - Math.sin(turn) * reach] : [i ? 0 : 0.03, 0.9])
      return { x: o.x + (forward + (up > 0.6 || hand ? lunge * swing : 0)) * size, y: o.y - up * size, v: 1 }
    })
    return { t: 1.5 + n / 30, p, w: p.map((q, i) => ({ x: (q.x - o.x) / size, y: (o.y - size / 2 - q.y) / size, z: i % 2 ? 0.1 : -0.1 })) }
  })
  const raw = { width: 900, height: 1200, frames }
  const track = flip ? mirror(raw) : raw
  const at: DOMMatrix[] = []
  const clip: Clip = {
    name, track: raw, onload: null, close() {}, load: async () => {},
    draw(ctx: Ctx, i: number) {
      at.push(ctx.getTransform())
      ctx.fillStyle = '#456'
      ctx.fillRect(origin[i].x - size * 0.4, y - size, size * 0.6, size * 1.1)
    },
  }
  const analysis = {
    facing: flip ? { lead: 'right', dir: -1 } : { lead: 'left', dir: 1 }, phases, auto: phases.hit, step: 1 / 60, notes: [], values: {}, curve: [],
    body: { scale: size, origin: flip ? origin.map(o => ({ x: raw.width - o.x, y: o.y })) : origin },
  } as Side['analysis']
  return { role, name: role === 'ideal' ? 'お手本' : '自分', clip, flip, track, analysis, at }
}

interface Written { text: string; x: number; y: number; w: number; h: number }

/** A context that also keeps the box of every text written on it. */
function notebook(ctx: SKRSContext2D) {
  const written: Written[] = []
  const spy = new Proxy(ctx, {
    get(target, key) {
      if (key === 'fillText') {
        return (text: string, x: number, y: number) => {
          target.fillText(text, x, y)
          if (target.globalAlpha === 0) return
          const m = target.measureText(text)
          written.push({ text, x: x - m.actualBoundingBoxLeft, y: y - m.actualBoundingBoxAscent, w: m.actualBoundingBoxLeft + m.actualBoundingBoxRight, h: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent })
        }
      }
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
    set: (target, key, value) => Reflect.set(target, key, value, target),
  })
  return { ctx: spy as unknown as Ctx, written }
}

const apart = (a: Written, b: Written) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y
const near = (a: number, b: number, slack = 0.01) => assert.ok(Math.abs(a - b) <= slack, `${a} is not ${b}`)
const layers = { picture: true, bones: true, tool: true, trace: true, headLine: true }
const plain: OverlayOptions = { layers, mix: 0.5, dx: 0, dy: 0, zoom: 1 }
const SIZES = [[390, 290], [300, 300], [480, 560], [960, 560]]

test('very different clips stand equally tall on the same ground point of a panel', () => {
  for (const [w, h] of SIZES) {
    const ctx = createCanvas(w, h).getContext('2d') as unknown as Ctx
    const spots = [side('ideal', { size: 210, x: 700, y: 400 }), side('self', { size: 811, x: 300, y: 1100, pan: 9 })].flatMap(s => [2, 20, 32].map(i => {
      drawPanel(ctx, { x: 0, y: 0, w, h }, s, i, layers, sport, true)
      const m = s.at.pop()!, ground = s.analysis.body.origin[i]
      return { x: ground.x * m.a + m.e, y: ground.y * m.d + m.f, tall: s.analysis.body.scale * m.d }
    }))
    for (const s of spots) {
      near(s.x, spots[0].x)
      near(s.y, h * 0.92)
      near(s.tall, Math.min((0.7125 / 1.32) * h, w / 1.55))
    }
    assert.ok(spots[0].x < w / 2 && spots[0].x > w * 0.35)
  }
})

test('a flipped side is the mirror image', () => {
  const [w, h] = [390, 290]
  const paint = (flip: boolean) => {
    const ctx = createCanvas(w, h).getContext('2d')
    drawPanel(ctx as unknown as Ctx, { x: 0, y: 0, w, h }, side('self', { size: 500, x: 400, y: 1000, pan: 3, flip }), 18, layers, sport, true)
    return ctx.getImageData(0, 0, w, h).data
  }
  const a = paint(false), b = paint(true)
  let off = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) off += Math.abs(a[(y * w + x) * 4 + c] - b[(y * w + w - 1 - x) * 4 + c]) > 24 ? 1 : 0
  assert.ok(off < w * h * 0.002, `${off} values differ`)
})

test('a moment the clip does not cover is dimmed, and the head line stays where the first phase had it', () => {
  const ctx = createCanvas(390, 290).getContext('2d'), s = side('self', { size: 500, x: 400, y: 1000, lunge: 0.3 })
  const paint = (i: number, covered: boolean, over: Partial<typeof layers>) => {
    drawPanel(ctx as unknown as Ctx, { x: 0, y: 0, w: 390, h: 290 }, s, i, { picture: false, bones: false, tool: false, trace: false, headLine: false, ...over }, sport, covered)
    return ctx.getImageData(0, 0, 390, 290).data
  }
  const bright = (covered: boolean) => paint(5, covered, { picture: true }).reduce((sum, v) => sum + v, 0)
  assert.ok(bright(false) < bright(true))
  const line = (i: number) => { const d = paint(i, true, { headLine: true }); return Array.from({ length: 390 }, (_, x) => x).find(x => d[4 * (5 * 390 + x)] > 90) }
  assert.ok(line(phases.set)! > 0)
  assert.equal(line(phases.end), line(phases.set))
})

test('the trace has one dot for every thirtieth of a second, also when frames fall exactly on them', () => {
  const ctx = createCanvas(390, 290).getContext('2d')
  const arcs: number[] = []
  const spy = new Proxy(ctx, {
    get(target, key) {
      if (key === 'arc') return (x: number, y: number, ...rest: [number, number, number]) => {
        arcs.push(x)
        target.arc(x, y, ...rest)
      }
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
    set: (target, key, value) => Reflect.set(target, key, value, target),
  }) as unknown as Ctx
  const s = side('self', { size: 500, x: 400, y: 1000 })
  for (let i = 0; i < 40; i++) {
    arcs.length = 0
    drawPanel(spy, { x: 0, y: 0, w: 390, h: 290 }, s, i, { picture: false, bones: false, tool: false, trace: true, headLine: false }, sport, true)
    // The last one marks the present.
    assert.equal(arcs.length - 1, phases.end - phases.back)
  }
})

/** The same side with something half a standing height long in the hands, which points away from the shoulders. It was not seen in the frames from `from` to `to`. */
function holding(s: ReturnType<typeof side>, from = 0, to = -1) {
  const { scale } = s.analysis.body
  s.track = { ...s.track, frames: s.track.frames.map((f, n) => {
    const hands = sport.trace(f), neck = mean(f, LM.leftShoulder, LM.rightShoulder), k = (0.5 * scale) / Math.hypot(hands.x - neck.x, hands.y - neck.y)
    return { ...f, held: { from: hands, tip: { x: hands.x + (hands.x - neck.x) * k, y: hands.y + (hands.y - neck.y) * k }, sure: n < from || n > to } }
  }) }
  return s
}

test('what the hands hold is drawn where it was seen, dashed and called an estimate where not, and left out where nothing was found', () => {
  const only = { picture: false, bones: false, tool: true, trace: false, headLine: false }, body = { size: 500, x: 400, y: 1000 }
  const paint = (s: ReturnType<typeof side>, i: number) => {
    const ctx = createCanvas(480, 560).getContext('2d'), { ctx: spy, written } = notebook(ctx)
    drawPanel(spy, { x: 0, y: 0, w: 480, h: 560 }, s, i, only, sport, true)
    const d = ctx.getImageData(0, 0, 480, 560).data
    let white = 0, orange = 0
    for (let n = 0; n < d.length; n += 4) {
      if (d[n] > 200 && d[n + 2] > 200) white++
      if (d[n] > 200 && d[n + 2] < 60) orange++
    }
    return { white, orange, said: written.map(w => w.text).join() }
  }
  const none = paint(side('self', body), 26), seen = paint(holding(side('self', body)), 26), guessed = paint(holding(side('self', body), 14, 30), 26)
  assert.deepEqual(none, { white: 0, orange: 0, said: '' })
  assert.ok(seen.white > 300 && seen.orange > 800 && seen.said === '', JSON.stringify(seen))
  assert.ok(guessed.orange < 0.7 * seen.orange && guessed.said === '推定', JSON.stringify(guessed))
})

test('the dashes ahead stand still, the traced path is thin only beside the other one, and every estimate can be read', () => {
  const body = { size: 500, x: 400, y: 1000 }
  const paint = (s: ReturnType<typeof side>, i: number, tool: boolean) => {
    const ctx = createCanvas(480, 560).getContext('2d')
    drawPanel(ctx as unknown as Ctx, { x: 0, y: 0, w: 480, h: 560 }, s, i, { picture: false, bones: false, tool, trace: !tool, headLine: false }, sport, true)
    return Buffer.from(ctx.getImageData(0, 0, 480, 560).data.buffer)
  }
  assert.ok(paint(holding(side('self', body)), 26, false).equals(paint(side('self', body), 26, false)))
  // Only the axis and the path around it change from one frame to the next.
  const [a, b] = [20, 21].map(i => paint(holding(side('self', body), 0, 39), i, true)), changed = a.reduce((sum, v, n) => sum + Number(n % 4 === 0 && Math.abs(v - b[n]) > 40), 0)
  const still = [20, 21].map(i => paint(holding(side('self', body)), i, true)), usual = still[0].reduce((sum, v, n) => sum + Number(n % 4 === 0 && Math.abs(v - still[1][n]) > 40), 0)
  assert.ok(changed < 0.75 * usual, `${changed} pixels, ${usual} when it is sure`)

  for (const [w, h] of SIZES) for (const i of [14, 20, 24, 26, 28, 32]) {
    const { ctx, written } = notebook(createCanvas(w, h).getContext('2d'))
    drawOverlay(ctx, { x: 0, y: 0, w, h }, holding(side('ideal', { size: 240, x: 500, y: 700 }), 0, 39), holding(side('self', { size: 640, x: 200, y: 1100, pan: 7, flip: true }), 0, 39), i, i, plain, sport)
    const said = written.filter(t => t.text === '推定')
    assert.ok(said.length === 2 && said.every(t => t.x >= 0 && t.x + t.w <= w && t.y >= 0), `${w}x${h}, frame ${i}: ${JSON.stringify(said)}`)
  }
})

test('in the overlay nothing that is held leaves the picture', () => {
  for (const [w, h] of SIZES) {
    const ctx = createCanvas(w, h).getContext('2d'), ends: XY[] = []
    const spy = new Proxy(ctx, {
      get(target, key) {
        if (key === 'arc') return (x: number, y: number, ...rest: [number, number, number]) => {
          ends.push({ x, y })
          target.arc(x, y, ...rest)
        }
        const value = Reflect.get(target, key, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
      set: (target, key, value) => Reflect.set(target, key, value, target),
    }) as unknown as Ctx
    const a = holding(side('ideal', { size: 240, x: 500, y: 700 })), b = holding(side('self', { size: 640, x: 200, y: 1100, pan: 7, flip: true }))
    for (const i of [2, 14, 20, 26, 32]) drawOverlay(spy, { x: 0, y: 0, w, h }, a, b, i, i, { ...plain, layers: { picture: false, bones: false, tool: true, trace: false, headLine: false } }, sport)
    const held = ends.length
    for (const i of [2, 14, 20, 26, 32]) drawOverlay(spy, { x: 0, y: 0, w, h }, a, b, i, i, { ...plain, layers: { picture: false, bones: false, tool: false, trace: false, headLine: false } }, sport)
    assert.ok(held - (ends.length - held) >= 10, 'its far end is drawn for each side in every frame')
    assert.ok(ends.every(p => p.x > 0 && p.x < w && p.y > 0 && p.y < h), `${w}x${h}: ${JSON.stringify(ends.filter(p => p.x <= 0 || p.x >= w || p.y <= 0 || p.y >= h).slice(0, 3))}`)
  }
})

test('the overlay holds both hips on one point in every frame, and moves only the athlete by hand', () => {
  const ctx = createCanvas(480, 480).getContext('2d') as unknown as Ctx, box = { x: 0, y: 0, w: 480, h: 480 }
  const a = side('ideal', { size: 240, x: 500, y: 700 }), b = side('self', { size: 640, x: 200, y: 1100, pan: 7, lunge: 0.1, flip: true })
  const spot = (s: ReturnType<typeof side>, i: number) => {
    const m = s.at.pop()!, h = hips(s.clip.track.frames[i])
    return { x: h.x * m.a + m.e, y: h.y * m.d + m.f, tall: s.analysis.body.scale * m.d }
  }
  for (const [ii, si] of [[2, 4], [20, 20], [32, 39]]) {
    drawOverlay(ctx, box, a, b, ii, si, plain, sport)
    const [p, q] = [spot(a, ii), spot(b, si)]
    near(p.x, q.x); near(p.y, q.y); near(p.tall, q.tall)
    drawOverlay(ctx, box, a, b, ii, si, { ...plain, dx: 10, dy: -5, zoom: 1.2 }, sport)
    const [still, moved] = [spot(a, ii), spot(b, si)]
    assert.deepEqual(still, p)
    near(moved.x, q.x + p.tall * 0.1); near(moved.y, q.y - p.tall * 0.05); near(moved.tall, q.tall * 1.2)
  }
})

test('mix 0 shows nothing of the athlete and mix 1 nothing of the ideal', () => {
  const ctx = createCanvas(480, 480).getContext('2d'), box = { x: 0, y: 0, w: 480, h: 480 }
  const a = side('ideal', { size: 400, x: 500, y: 700 }), b = side('self', { size: 400, x: 500, y: 700, lunge: 0.2 })
  const tint = (mix: number) => {
    drawOverlay(ctx as unknown as Ctx, box, a, b, 26, 26, { ...plain, layers: { ...layers, picture: false }, mix }, sport)
    const { data } = ctx.getImageData(0, 0, 480, 480)
    let teal = 0, orange = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 1] > data[i] + 60) teal++
      if (data[i] > data[i + 2] + 60) orange++
    }
    return { teal, orange }
  }
  const [first, both, last] = [0, 0.5, 1].map(tint)
  assert.equal(first.orange, 0)
  assert.equal(last.teal, 0)
  assert.ok(first.teal > 3000 && last.orange > 3000 && both.teal > 1000 && both.orange > 1000)
})

test('each picture is mixed as a whole, however many shapes it is made of', () => {
  const ctx = createCanvas(480, 480).getContext('2d'), box = { x: 0, y: 0, w: 480, h: 480 }
  const painted = (role: Side['role'], colors: string[]) => {
    const s = side(role, { size: 300, x: 450, y: 900 })
    s.clip.draw = c => {
      for (const color of colors) {
        c.fillStyle = color
        c.fillRect(0, 0, 900, 1200)
      }
    }
    return s
  }
  const a = painted('ideal', ['#f00', '#00f']), b = painted('self', ['#00f', '#f00'])
  for (const mix of [0, 0.5, 1]) {
    drawOverlay(ctx as unknown as Ctx, box, a, b, 20, 20, { ...plain, layers: { ...layers, headLine: false }, mix }, sport)
    const [red, , blue] = ctx.getImageData(240, 8, 1, 1).data
    near(red, 255 * mix, 2)
    near(blue, 255 * (1 - mix), 2)
  }
})

test('a solid body lies over the video of the other one, shows its relief and lets the video shine through', () => {
  const ctx = createCanvas(480, 480).getContext('2d'), box = { x: 0, y: 0, w: 480, h: 480 }, see = { ...plain, layers: { ...layers, bones: false, trace: false, tool: false, headLine: false } }
  /** A video fills its whole picture. A body is lighter on its left half, and there is nothing beside it. */
  const video = (role: Side['role']) => { const s = side(role, { size: 300, x: 450, y: 900 }); s.clip.draw = c => { c.fillStyle = '#808080'; c.fillRect(0, 0, 900, 1200) }; return s }
  const body = (role: Side['role']) => {
    const s = side(role, { size: 300, x: 450, y: 900 })
    s.clip.solid = true
    s.clip.draw = (c, _, only) => {
      assert.ok(only)
      if (only === 'room') { c.fillStyle = role === 'ideal' ? '#303030' : '#202020'; c.fillRect(0, 0, 900, 1200); return }
      for (const [x, color] of [[350, '#ffffff'], [450, '#606060']] as const) { c.fillStyle = color; c.fillRect(x, 0, 100, 1200) }
    }
    return s
  }
  const at = (a: Side, b: Side, mix: number) => {
    drawOverlay(ctx as unknown as Ctx, box, a, b, 20, 20, { ...see, mix }, sport)
    const { data } = ctx.getImageData(0, 4, 480, 1), grey = (x: number) => data[4 * x] + data[4 * x + 1] + data[4 * x + 2]
    // Beside the body, on its light half, on its dark one.
    return [60, 200, 280].map(grey)
  }
  for (const [a, b, solid] of [[body('ideal'), video('self'), 0], [video('ideal'), body('self'), 1]] as const) {
    const [beside, light, dark] = at(a, b, 0.5)
    near(beside, 3 * 128, 3)
    assert.ok(light > beside + 60 && light > dark + 100, `${light}, ${dark}`)
    // The body alone and the video alone at the two ends.
    const [none, , relief] = at(a, b, solid), [all, same] = at(a, b, 1 - solid)
    assert.ok(none < 120 && relief < dark, `${none}, ${relief}`)
    near(all, 3 * 128, 3)
    near(same, all, 1)
  }
  // Two bodies stand in the studio of the one that shows more, and none of them takes on a colour.
  for (const mix of [0, 0.4, 0.5, 0.6, 1]) {
    const [beside, light] = at(body('ideal'), body('self'), mix)
    near(beside, 3 * (mix > 0.5 ? 0x20 : 0x30), 1)
    // Between the ends and the middle both bodies are a little transparent.
    near(light, 3 * 255, mix % 0.5 ? 60 : 1)
  }
})

test('gap labels stay in the box, clear of each other and of both bodies, and never move during the whole swing', () => {
  for (const [w, h] of [...SIZES, [390, 524], [604, 288]]) {
    for (const lunge of [0.12, -0.1]) for (const flip of [false, true]) {
      const box = { x: 7, y: 5, w, h }
      const a = side('ideal', { size: 300, x: 450, y: 900, flip }), b = side('self', { size: 420, x: 450, y: 900, lunge, flip })
      const places = new Map<string, Written>()
      for (let i = phases.set; i <= phases.end; i++) {
        const { ctx, written } = notebook(createCanvas(w + 20, h + 20).getContext('2d'))
        drawOverlay(ctx, box, a, b, i, i, plain, sport)
        const bodies = [a, b].flatMap(s => { const m = s.at.pop()!; return s.clip.track.frames[i].p.map(p => ({ x: p.x * m.a + m.e, y: p.y * m.d + m.f })) })
        assert.match(written.at(-1)!.text, /^腰をそろえたときの差/)
        for (const [n, t] of written.entries()) {
          assert.ok(t.x >= box.x && t.y >= box.y && t.x + t.w <= box.x + w && t.y + t.h <= box.y + h, `${t.text} leaves the ${w}×${h} box`)
          for (const other of written.slice(n + 1)) assert.ok(apart(t, other), `${t.text} on ${other.text} in frame ${i}`)
          for (const p of bodies) assert.ok(apart(t, { text: '', x: p.x - 3, y: p.y - 3, w: 6, h: 6 }), `${t.text} on a body in frame ${i} of ${w}×${h}`)
          if (!/^[\p{L}ー]{1,4}$/u.test(t.text) || /^(前|後ろ|上|下)$/.test(t.text)) continue
          assert.deepEqual(t, places.get(t.text) ?? t)
          places.set(t.text, t)
        }
        const texts = written.slice(0, -1).map(t => t.text)
        if (i < phases.back) assert.deepEqual(texts, [])
        if (i === phases.end) assert.deepEqual(texts.sort(), lunge > 0 ? ['12%', '12%', '12%', 'グリップ', '前', '前', '前', '胸', '頭'] : ['10%', '10%', '10%', 'グリップ', '後ろ', '後ろ', '後ろ', '胸', '頭'])
      }
    }
  }
})

test('no line runs over the text of a gap label: the paths of the bats end at its box, and a bat passes behind the letters', () => {
  // The canvas on a phone, on one held sideways, and on a computer.
  const PAGE = [[390, 380], [580, 206], [960, 520]].map(([w, h]) => ({ x: 0, y: 0, w, h }))
  let texts = 0
  for (const demo of batting.demos) {
    const [ideal, self] = (['ideal', 'self'] as const).map((role): Side => { const clip = demo[role](); return { role, name: '', clip, flip: false, track: clip.track, analysis: batting.analyze(clip.track) } })
    const at = self.analysis.phases, moments = batting.phases.map(p => at[p.id]), late = ideal.analysis.phases[batting.anchor] - at[batting.anchor]
    for (const box of PAGE) for (let i = at.load; i < self.track.frames.length; i++) for (const mix of moments.includes(i) ? [0.1, 0.5, 0.9] : [0.5]) {
      const [bare, full] = [false, true].map(tool => {
        const canvas = createCanvas(box.w, box.h).getContext('2d'), { ctx, written } = notebook(canvas)
        drawOverlay(ctx, box, ideal, self, Math.min(ideal.track.frames.length - 1, i + late), i, { ...plain, mix, layers: { picture: false, bones: false, tool, trace: false, headLine: false } }, batting)
        return { written: written.slice(0, -1), data: canvas.getImageData(0, 0, box.w, box.h).data }
      })
      for (const { text, x, y, w, h } of bare.written) {
        const spots: number[] = []
        for (let row = Math.floor(y); row <= y + h; row++) for (let col = Math.floor(x); col <= x + w; col++) spots.push(4 * (row * box.w + col))
        // Nobody can read it yet.
        if (Math.max(...spots.map(p => bare.data[p])) < 45) continue
        texts++
        // At none of these moments a bat lies over a label, so there nothing changes around the letters either.
        for (const p of moments.includes(i) ? spots : spots.filter(p => bare.data[p] > 220)) {
          assert.ok([0, 1, 2].every(c => Math.abs(bare.data[p + c] - full.data[p + c]) < 8), `${demo.id}, ${text} at frame ${i} of ${box.w}×${box.h}, mix ${mix}`)
        }
      }
    }
  }
  assert.ok(texts > 1000, `${texts}`)
})

test('the word at a bat that was not seen keeps clear of the gap labels, of the edge and of the other word', () => {
  for (const demo of batting.demos) {
    const [ideal, self] = (['ideal', 'self'] as const).map((role): Side => {
      const clip = demo[role](), track = { ...clip.track, frames: clip.track.frames.map(f => ({ ...f, held: { ...f.held!, sure: false } })) }
      return { role, name: '', clip, flip: false, track, analysis: batting.analyze(clip.track) }
    })
    const hit = self.analysis.phases[batting.anchor], late = ideal.analysis.phases[batting.anchor] - hit
    for (const [w, h, by] of [[390, 380, {}], [580, 206, {}], [580, 206, { dy: -10, zoom: 1.25 }], [960, 520, {}]] as const) for (let i = hit - 25; i < self.track.frames.length; i++) {
      const { ctx, written } = notebook(createCanvas(w, h).getContext('2d'))
      drawOverlay(ctx, { x: 0, y: 0, w, h }, ideal, self, Math.min(ideal.track.frames.length - 1, i + late), i, { ...plain, ...by, layers: { picture: false, bones: false, tool: true, trace: false, headLine: false } }, batting)
      const said = written.filter(t => t.text === '推定')
      assert.ok(said.length === 2 && said.every(t => t.x >= 0 && t.y >= 0 && t.x + t.w <= w && t.y + t.h <= h), `${demo.id} at frame ${i} of ${w}×${h}: ${JSON.stringify(said)}`)
      for (const a of said) for (const b of written) assert.ok(a === b || apart(a, b), `${demo.id}, ${b.text} at frame ${i} of ${w}×${h}`)
    }
  }
})

test('the labels also tell up from down and the front knee from the rear one', () => {
  for (const [rise, word] of [[30, '上'], [-30, '下']] as const) {
    const a = side('ideal', { size: 300, x: 450, y: 900 }), b = side('self', { size: 300, x: 450, y: 900 }), { ctx, written } = notebook(createCanvas(960, 560).getContext('2d'))
    for (const i of [LM.nose, LM.leftEar, LM.rightEar]) b.track.frames[20].p[i].y -= rise
    b.track.frames[20].p[LM.leftKnee].x += 30
    drawOverlay(ctx, { x: 0, y: 0, w: 960, h: 560 }, a, b, 20, 20, plain, sport)
    assert.deepEqual(written.slice(0, -1).map(t => t.text).sort(), ['10%', '10%', word, '前', '前ひざ', '頭'])
  }
})

const metric = (over: Partial<Metric['main']>, range: [number, number], score: number): Metric => ({
  id: 'm', label: 'グリップの軌道', main: { label: '構えから着地までの胸の開き', unit: '%', digits: 1, ideal: 4.2, self: 12.6, ...over },
  parts: [], range, gap: 1, score, cause: 'c', phase: 'hit', depth: false,
})
const ODD = [
  metric({}, [0, 20], 0), metric({ ideal: -18.8, self: -28.8, label: '打つまでの前への流れ' }, [-30, 20], 100), metric({ ideal: -0.04, self: 0.04, unit: '°' }, [-10, 10], 100),
  metric({ ideal: -120.4, self: 960.4, digits: 0, unit: '°' }, [0, 90], 7), metric({ ideal: -0.08, self: -0.08, digits: 2, unit: '秒', label: '腰が胸より先に回る時間' }, [-0.1, 0.1], 83), metric({ ideal: 5, self: 5 }, [5, 5], 50),
].map((m, n) => ({ ...m, id: `m${n}` }))
/** As long as the real texts get: title 18, gap 70, drill 14 and 90 characters. */
const LONG: Advice = {
  metric: 'm', phase: 'hit', title: 'あ'.repeat(18), why: 'い'.repeat(80), cue: 'う'.repeat(20),
  gap: '構えてから打つまでに頭が上下した幅は、お手本が身長の4.2%、自分が身長の12.6%です。身長170cmなら約14cmの差です。' + 'え'.repeat(10),
  drill: { name: 'お'.repeat(14), how: '「か」'.repeat(9) + 'きっ、'.repeat(12) + 'く'.repeat(27) },
}

test('the report is a full 1600 by 900 sheet with every text inside it and clear of the others', async () => {
  for (const count of [0, 1, 2, 3]) {
    for (const [name, who] of [['', 'お手本'], ['a.mp4', '見本A'], ['長い名前の動画'.repeat(30) + '🏏.mov', 'テスト・ナガイナマエノ・ミホンエー選手']]) {
      const canvas = createCanvas(1, 1)
      let book!: ReturnType<typeof notebook>
      const paper = {
        set width(v: number) { canvas.width = v },
        set height(v: number) { canvas.height = v },
        getContext: () => (book = notebook(canvas.getContext('2d'))).ctx,
      }
      const ideal = holding(side('ideal', { size: 300, x: 450, y: 900, name }), 0, 39), self = holding(side('self', { size: 700, x: 450, y: 1100, lunge: 0.1, name }), 0, 39)
      const loaded: string[] = []
      ideal.clip.load = async i => void loaded.push(`ideal ${i}`)
      ideal.name = who
      self.clip.load = async i => void loaded.push(`self ${i}`)
      await renderReport(paper as unknown as HTMLCanvasElement, { sport, ideal, self, metrics: ODD, match: 72, advice: Array.from({ length: count }, (_, n) => ({ ...LONG, metric: `m${n + 3}` })), date: new Date(2026, 11, 26) })
      assert.deepEqual(loaded, ['ideal 20', 'self 20'])

      const png = canvas.toBuffer('image/png')
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1600, 900])
      const { data } = canvas.getContext('2d').getImageData(0, 0, 1600, 900)
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 4; col++) {
          if (row === 2 && count === 0) continue
          let drawn = 0
          for (let y = row * 300; y < row * 300 + 300; y += 3) for (let x = col * 400; x < col * 400 + 400; x += 3) drawn += data[(y * 1600 + x) * 4 + 1] > 80 ? 1 : 0
          assert.ok(drawn > 20, `nothing at ${row}, ${col} with ${count}`)
        }
      }
      for (const [n, t] of book.written.entries()) {
        assert.doesNotMatch(t.text, /NaN|Infinity|undefined|-/)
        assert.doesNotMatch(t.text, /^[、。」っ]/)
        assert.ok(t.x >= 40 && t.y >= 16 && t.x + t.w <= 1560 && t.y + t.h <= 880, `${t.text} leaves the sheet`)
        for (const other of book.written.slice(n + 1)) assert.ok(apart(t, other), `${t.text} on ${other.text}`)
      }
      for (const text of ['推定', '2026年12月26日', '72', '+8.4', '0.0', '−120', '+1080']) assert.ok(book.written.some(t => t.text === text), text)
      // Scores stand at the end of their rows. Each number stands at a piece of advice and beside its metric.
      const at = (text: string) => book.written.filter(t => t.text === text), rows = at('グリップの軌道')
      ODD.forEach((m, n) => assert.ok(at(String(m.score)).some(t => t.x > 1500 && Math.abs(t.y - rows[n].y) < 30), `score of row ${n}`))
      for (let n = 1; n <= 3; n++) {
        assert.equal(at(String(n)).length, n <= count ? 2 : 0)
        if (n <= count) assert.ok(at(String(n)).some(t => t.x > 890 && Math.abs(t.y - rows[n + 2].y) < 12), `number ${n} beside its metric`)
      }
      // The athlete's name stands over the picture, over the column of numbers and in the headline, as much of it as there is room for.
      const [title, column] = book.written.filter(t => t.text.startsWith(who.slice(0, 12)) && !t.text.endsWith('との一致度')), [mine] = at('自分')
      assert.ok(title.x < mine.x && title.y === mine.y && column.x > 890 && column.x + column.w < at('自分')[1].x)
      assert.ok(book.written.some(t => t.text.startsWith(who.slice(0, 12)) && t.text.endsWith('との一致度')))
      if (who.length < 12) assert.deepEqual([title.text, column.text, at(`${who}との一致度`).length], [who, who, 1])
      // Beside a name it says whose picture that is.
      assert.equal(at('お手本').length, who === 'お手本' ? 2 : 1)
      assert.equal(at('お手本と比べて、直すところはありません。').length, count ? 0 : 1)
      assert.equal(at('長さの%は、身長を100とした割合です。お手本を上回っている指標は100点になります。').length, 1)
    }
  }
})
