import { head, hips, LM, shoulders, type XY } from '../core/landmarks.ts'
import { smooth, valueAt } from '../core/signal.ts'
import type { Analysis, Frame, Held, Sport, Tool, Track } from '../types.ts'

/** Small copies of the pictures of a track, about 144 pixels to a standing height: more costs time and finds nothing more. */
export interface Shots { width: number; height: number; data: Uint8ClampedArray[] }

/** The body around these lines, with half its thickness in standing heights. Trousers are wide, and their edges look like a bat. */
const LIMBS = [[LM.leftShoulder, LM.leftElbow, 0.045], [LM.leftElbow, LM.leftWrist, 0.035], [LM.leftShoulder, LM.leftHip, 0.05], [LM.leftHip, LM.leftKnee, 0.09], [LM.leftKnee, LM.leftAnkle, 0.075]]
/** Distance between two samples along the tool, in standing heights. */
const STEP = 0.0125
/** Pictures it takes to know what a place usually looks like. */
const ENOUGH = 13

const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y)

/** How far the camera has turned since the anchor frame: what stands still at x, y there is at x + result.x, y + result.y in frame k. Lamps flicker, so all pictures in `data` are made as bright as the anchor on the way. */
async function steady({ width: w, height: h, data }: Shots, anchor: number, tick: () => Promise<void>): Promise<XY[]> {
  const q = 4, sw = Math.floor(w / q), sh = Math.floor(h / q)
  const grey = (d: Uint8ClampedArray) => {
    const fine = new Float32Array(w * h), rough = new Float32Array(sw * sh)
    for (let i = 0; i < w * h; i++) fine[i] = d[4 * i] + 2 * d[4 * i + 1] + d[4 * i + 2]
    for (let y = 0; y < sh * q; y++) for (let x = 0; x < sw * q; x++) rough[Math.floor(y / q) * sw + Math.floor(x / q)] += fine[y * w + x] / (q * q)
    return { fine, rough }
  }
  /** The best of all shifts up to rx and ry around cx, cy. What moves by itself counts little, because no pixel can differ by more than so much. */
  const best = (a: Float32Array, b: Float32Array, w: number, h: number, cx: number, cy: number, rx: number, ry: number, every: number): XY => {
    let least = Infinity, found = { x: cx, y: cy }
    for (let dy = cy - ry; dy <= cy + ry; dy++) for (let dx = cx - rx; dx <= cx + rx; dx++) {
      let sum = 0, n = 0
      for (let y = Math.max(0, -dy); y < Math.min(h, h - dy); y += every) for (let x = Math.max(0, -dx); x < Math.min(w, w - dx); x += every, n++) sum += Math.min(120, Math.abs(a[y * w + x] - b[(y + dy) * w + x + dx]))
      if (n * every * every > 0.4 * w * h && sum / n < least) {
        least = sum / n
        found = { x: dx, y: dy }
      }
    }
    return found
  }
  const still = grey(data[anchor])
  /** How many times brighter the anchor frame is, where both show the same place: a camera also turns towards darker places. */
  const light = (now: Float32Array, { x: dx, y: dy }: XY) => {
    let one = 1, two = 1
    for (let y = Math.max(0, -dy); y < Math.min(h, h - dy); y += 3) for (let x = Math.max(0, -dx); x < Math.min(w, w - dx); x += 3) {
      one += still.fine[y * w + x]
      two += now[(y + dy) * w + x + dx]
    }
    return one / two
  }
  const out: XY[] = data.map(() => ({ x: 0, y: 0 }))
  for (const way of [-1, 1]) for (let k = anchor + way, last = out[anchor]; data[k]; k += way) {
    const by = light(grey(data[k]).fine, last)
    data[k] = data[k].map(v => v * by)
    const now = grey(data[k]), near = best(still.rough, now.rough, sw, sh, Math.round(last.x / q), Math.round(last.y / q), 7, 5, 1)
    out[k] = last = best(still.fine, now.fine, w, h, near.x * q, near.y * q, 4, 4, 3)
    await tick()
  }
  return out
}

/** One place the tool may be in: ox, oy beside the hands in standing heights, turned so many degrees. */
interface State { ox: number; oy: number; turn: number; length: number; score: number }

/**
 * Finds what both hands hold in every frame. It is something long that starts at the hands and is not there while the hands are elsewhere.
 * Every frame has many candidates, and the story that is cheapest over all frames picks one. Null when hardly any of them could be seen.
 */
export async function findHeld(shots: Shots, track: Track, { phases, facing: { dir }, body: { scale } }: Analysis, sport: Sport & { tool: Tool }, tick: () => Promise<void>): Promise<Held[] | null> {
  const { width: w, height: h } = shots, data = [...shots.data], { frames } = track, { tool } = sport, count = frames.length, anchor = phases[sport.anchor]
  const zoom = w / track.width, tall = scale * zoom, t = frames.map(f => f.t - frames[anchor].t)
  const small = ({ x, y }: XY) => ({ x: x * zoom, y: y * zoom })
  const hands = frames.map(f => small(sport.trace(f))), cam = await steady({ ...shots, data }, anchor, tick), world = hands.map((g, k) => ({ x: g.x - cam[k].x, y: g.y - cam[k].y }))
  const usual = t.map(now => valueAt(tool.turn.map(p => p[0]), tool.turn.map(p => p[1]), now))

  // 2 on the body, 1 close to it.
  const bodies = frames.map((f: Frame) => {
    const mask = new Uint8Array(w * h)
    const cover = (a: XY, b: XY, thick: number) => {
      const r = thick * tall, far = r + 0.05 * tall, ex = b.x - a.x, ey = b.y - a.y, square = ex * ex + ey * ey || 1
      for (let y = Math.max(0, Math.ceil(Math.min(a.y, b.y) - far)); y < Math.min(h, Math.max(a.y, b.y) + far); y++) {
        for (let x = Math.max(0, Math.ceil(Math.min(a.x, b.x) - far)); x < Math.min(w, Math.max(a.x, b.x) + far); x++) {
          const u = Math.min(1, Math.max(0, ((x - a.x) * ex + (y - a.y) * ey) / square)), d = Math.hypot(x - a.x - u * ex, y - a.y - u * ey)
          if (d < far) mask[y * w + x] = Math.max(mask[y * w + x], d < r ? 2 : 1)
        }
      }
    }
    for (const [a, b, thick] of LIMBS) for (const n of [0, 1]) cover(small(f.p[a + n]), small(f.p[b + n]), thick)
    const [top, low, face] = [shoulders(f), hips(f), head(f)].map(small)
    cover(top, low, 0.1)
    cover(top, face, 0.05)
    cover(face, face, 0.085)
    return mask
  })

  /** What a place looks like while the hands are elsewhere: the lowest and the highest usual value of every pixel and colour. Frames with the hands in nearly the same place share it. */
  const reach = 1.12 * tool.length, R = Math.ceil((reach + 0.1) * tall), W = 2 * R + 1
  const scenes: { x: number; y: number; low: Uint8Array; high: Uint8Array }[] = []
  function scene(k: number) {
    const known = scenes.find(s => dist(s, world[k]) < 0.05 * tall)
    if (known) return known
    const x = Math.round(world[k].x), y = Math.round(world[k].y), away = (s: number) => dist(world[s], world[k])
    let pool = frames.map((_, s) => s).filter(s => away(s) > 0.2 * tall)
    if (pool.length < 6) pool = frames.map((_, s) => s).filter(s => s !== k).sort((a, b) => away(b) - away(a)).slice(0, 8)
    // Spread over the whole time, however few of them it takes.
    const order = pool.map((s, i) => ({ s, at: (i * 0.618) % 1 })).sort((a, b) => a.at - b.at).map(o => o.s)
    // Lowest above highest: never seen without somebody in front.
    const low = new Uint8Array(3 * W * W).fill(255), high = new Uint8Array(3 * W * W), sorted = new Uint8Array(ENOUGH), spots = new Int32Array(ENOUGH), from = new Int32Array(ENOUGH)
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      let n = 0
      for (let r = 0; r < order.length && n < ENOUGH; r++) {
        const s = order[r], X = x + i - R + cam[s].x, Y = y + j - R + cam[s].y
        if (X < 0 || Y < 0 || X >= w || Y >= h || bodies[s][Y * w + X]) continue
        from[n] = s
        spots[n++] = 4 * (Y * w + X)
      }
      if (n < 2) continue
      const cut = Math.floor(0.3 * n)
      for (let c = 0; c < 3; c++) {
        for (let m = 0; m < n; m++) {
          const v = data[from[m]][spots[m] + c]
          let b = m
          for (; b && sorted[b - 1] > v; b--) sorted[b] = sorted[b - 1]
          sorted[b] = v
        }
        low[3 * (j * W + i) + c] = sorted[cut]
        high[3 * (j * W + i) + c] = sorted[n - 1 - cut]
      }
    }
    // A pixel may also look like the ones around it: no shift of the camera is exact.
    for (const [v, pick] of [[low, Math.min], [high, Math.max]] as const) for (const go of [3, 3 * W]) {
      const old = v.slice()
      for (let i = go; i < v.length - go; i++) v[i] = pick(old[i], pick(old[i - go], old[i + go]))
    }
    const fresh = { x, y, low, high }
    scenes.push(fresh)
    return fresh
  }

  const from = phases[sport.phases[0].id], to = phases[sport.phases[sport.phases.length - 1].id]
  const N = Math.floor(reach / STEP), first = Math.round(0.05 / STEP), pixel = STEP * tall
  const full = new Float32Array(N + 1), faint = new Float32Array(N + 1), plus = new Float32Array(N + 1)
  /** The best candidates in frame k. */
  function look(k: number): State[] {
    const { x: sx, y: sy, low, high } = scene(k), { x: cx, y: cy } = cam[k], news = new Float32Array(w * h), d = data[k]
    // How much a pixel looks like something that is usually not there. The body moves as well, so it says nothing, neither for nor against.
    for (let y = Math.max(0, sy - R + cy); y < Math.min(h, sy + R + 1 + cy); y++) for (let x = Math.max(0, sx - R + cx); x < Math.min(w, sx + R + 1 + cx); x++) {
      const i = y * w + x, s = 3 * ((y - cy - sy + R) * W + x - cx - sx + R)
      if (bodies[k][i] === 2 || low[s] > high[s]) continue
      let far = 0
      for (let c = 0; c < 3; c++) far += Math.max(0, d[4 * i + c] - high[s + c], low[s + c] - d[4 * i + c])
      news[i] = Math.min(1, far / 45) - 0.35
    }
    const see = (x: number, y: number) => (x >= 0 && y >= 0 && x < w && y < h ? news[y * w + x] : 0)

    const all: State[] = [], ground = Math.max(small(frames[k].p[LM.leftAnkle]).y, small(frames[k].p[LM.leftAnkle + 1]).y) - tool.above * tall
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
      const ox = 0.03 * i, oy = 0.03 * j, x = hands[k].x + ox * tall, y = hands[k].y + oy * tall
      if (i * i + j * j > 11) continue
      for (let turn = -180; turn < 180; turn += 4) {
        const ux = -dir * Math.sin((turn * Math.PI) / 180), uy = -Math.cos((turn * Math.PI) / 180), sideX = Math.round(-1.2 * uy), sideY = Math.round(1.2 * ux)
        for (let n = first; n <= N; n++) {
          const X = Math.round(x + ux * n * pixel), Y = Math.round(y + uy * n * pixel)
          const v = (2 * see(X, Y) + see(X + sideX, Y + sideY) + see(X - sideX, Y - sideY)) / 4
          full[n] = full[n - 1] + v
          faint[n] = faint[n - 1] + (v < 0 ? 0.3 * v : v)
          plus[n] = plus[n - 1] + Math.max(0, v)
        }
        let score = -Infinity, length = 0
        for (let n = Math.round(0.1 / STEP); n <= N; n++) {
          // The thin half near the hands blurs away in a fast turn, the far half does not. Right behind the end there must be nothing.
          const half = n >> 1, s = (faint[half] + full[n] - full[half] - 0.7 * (plus[Math.min(N, n + 6)] - plus[n])) * STEP
          if (s > score) [score, length] = [s, n * STEP]
        }
        // During the movement itself a camera from high up may see it down there, so there it counts like any other.
        if (y + uy * length * tall > ground && (k < from || k > to)) score -= 1
        // Whole turns apart are different moments of the movement.
        for (const whole of [turn, turn + 360, turn + 720]) {
          const off = (whole - usual[k]) / 70
          if (Math.abs(off) < 2.6) all.push({ ox, oy, turn: whole, length, score: score - 3.2 * (ox * ox + oy * oy) - 0.02 * off * off })
        }
      }
    }
    const kept: State[] = []
    for (const s of all.sort((a, b) => b.score - a.score)) {
      if (kept.length === 90) break
      if (!kept.some(o => Math.abs(o.turn - s.turn) < 7 && Math.abs(o.length - s.length) < 0.04 && Math.hypot(o.ox - s.ox, o.oy - s.oy) < 0.035)) kept.push(s)
    }
    return kept
  }
  const states: State[][] = []
  for (let k = 0; k < count; k++) {
    states.push(look(k))
    await tick()
  }

  /** What it costs to get from a in the frame before to b in frame k. Around the anchor it turns fast and never back. */
  const move = (k: number, a: State, b: State) => {
    const dt = t[k] - t[k - 1], fast = t[k] > -0.2 && t[k] < 0.25, turn = b.turn - a.turn
    const over = Math.max(0, turn - (fast ? 3300 : 900) * dt - 8, -turn - (fast ? 0 : 500 * dt) - 8) / 30
    const jump = Math.hypot(b.ox - a.ox, b.oy - a.oy) / 0.06, grow = Math.max(0, Math.abs(b.length - a.length) - 6 * dt) / 0.1
    return 0.05 * over * over + 0.012 * jump * jump + 0.02 * grow * grow + 0.00012 * Math.abs(turn)
  }
  // The cheapest story up to every candidate, and on from there.
  const upTo = states.map(l => l.map(s => -s.score)), on = states.map(l => l.map(() => 0))
  for (let k = 1; k < count; k++) states[k].forEach((s, i) => (upTo[k][i] += Math.min(...states[k - 1].map((o, j) => upTo[k - 1][j] + move(k, o, s)))))
  for (let k = count - 2; k >= 0; k--) states[k].forEach((s, i) => (on[k][i] = Math.min(...states[k + 1].map((o, j) => on[k + 1][j] - o.score + move(k + 1, s, o)))))
  const sure: boolean[] = []
  const picked = states.map((l, k) => {
    const cost = l.map((_, i) => upTo[k][i] + on[k][i]), least = Math.min(...cost), one = l[cost.indexOf(least)]
    // It has to be seen, and the best story with the tool elsewhere in this frame has to be clearly worse.
    sure.push(one.score > 0.04 && Math.min(...cost.filter((_, i) => Math.abs(l[i].turn - one.turn) > 25)) - least > 0.03)
    return one
  })

  const seen = sure.slice(from, to + 1)
  if (seen.filter(Boolean).length < seen.length / 3) return null
  // The candidates stand on a grid. At high frame rates that would show as a tremble.
  const [turn, length, ox, oy] = (['turn', 'length', 'ox', 'oy'] as const).map(key => smooth(t, picked.map(s => s[key]), 0.013))
  const lines = frames.map((_, k) => {
    const a = (turn[k] * Math.PI) / 180, ux = -dir * Math.sin(a), uy = -Math.cos(a)
    const at = (along: number) => ({ x: (hands[k].x + (ox[k] + ux * along) * tall) / zoom, y: (hands[k].y + (oy[k] + uy * along) * tall) / zoom })
    // It starts where it passes the hands.
    return { from: at(-ox[k] * ux - oy[k] * uy), tip: at(length[k]) }
  })
  const long = lines.map(l => dist(l.from, l.tip))
  // A tool that turns through its full length does so gently. Longer for one frame alone, it runs on along the edge of something behind it.
  for (let k = from; k <= to; k++) if (long[k] > Math.max(long[k - 1], long[k + 1]) + 0.08 * scale) sure[k] = false
  // Before and after the movement the hands may hang or hide, and others come near: what is longer there than it ever was is one of them. Hands that part once it was lost from sight have let go: a batter may also finish with one.
  const most = 1.05 * Math.max(...long.filter((_, k) => sure[k] && k >= from && k <= to))
  const gone = (k: number) => sure.slice(to + 1, k).includes(false) && dist(frames[k].p[LM.leftWrist], frames[k].p[LM.leftWrist + 1]) > 0.08 * scale
  // In front of the body it cannot be told from the edge of a helmet or a belt.
  const hidden = (k: number) => {
    const { from: a, tip: b } = lines[k], on = Array.from({ length: 20 }, (_, i) => small({ x: a.x + (i / 19) * (b.x - a.x), y: a.y + (i / 19) * (b.y - a.y) })).filter(q => bodies[k][Math.round(q.y) * w + Math.round(q.x)] === 2)
    return k > to && on.length > 4
  }
  const own = sure.map((yes, k) => yes && ((k >= from && k <= to) || (long[k] <= most && !gone(k) && !hidden(k))))
  // What shows up long after it was lost from sight is something else.
  for (let k = to + 1, last = t[to]; k < count; k++) {
    // Six frames of 30 a second are that long, however the times are rounded.
    own[k] &&= t[k] - last < 0.199
    if (own[k]) last = t[k]
  }
  return lines.map((l, k) => ({ ...l, sure: own[k] }))
}
