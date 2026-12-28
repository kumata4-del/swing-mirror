import type { RawTrack, Track } from '../types.ts'

/** Left landmarks that trade places with their right partners as one piece when the model mixes up the sides. */
const PIECES = [[11], [13, 15, 17, 19, 21], [23], [25, 27, 29, 31]]
const SIGMA = { arm: 0.013, body: 0.027, depth: 0.04 }

/** Fills what is not a number: in a straight line over time inside, held at the ends. False when there is nothing to go by. */
export function fill(t: number[], x: number[]): boolean {
  let last = -1
  for (let k = 0; k < x.length; k++) {
    if (!Number.isFinite(x[k])) continue
    for (let j = last + 1; j < k; j++) x[j] = last < 0 ? x[k] : x[last] + ((x[k] - x[last]) * (t[j] - t[last])) / (t[k] - t[last] || 1)
    last = k
  }
  if (last >= 0) x.fill(x[last], last + 1)
  return last >= 0
}

/** Fits a straight line around every frame, near frames counting most: no lag, no pull at the ends, any spacing of frames. */
export function smooth(t: number[], x: number[], sigma: number, trust?: number[]): number[] {
  return t.map((now, k) => {
    let n = 0, a = 0, b = 0, c = 0, d = 0
    const add = (j: number) => {
      const u = (t[j] - now) / sigma
      if (Math.abs(u) > 3.5) return false
      const w = Math.exp(-u * u / 2) * ((trust?.[j] ?? 1) + 0.1)
      n += w; a += w * u; b += w * u * u; c += w * x[j]; d += w * u * x[j]
      return true
    }
    for (let j = k; j >= 0 && add(j); j--);
    for (let j = k + 1; j < t.length && add(j); j++);
    const spread = n * b - a * a
    return spread > 1e-6 * n * n ? (b * c - a * d) / spread : c / n
  })
}

/** Between two frames in a straight line, held at the ends. */
export function valueAt(t: number[], x: number[], at: number): number {
  const k = t.findIndex(v => v >= at)
  if (k <= 0) return x[k < 0 ? x.length - 1 : 0]
  return x[k - 1] + ((x[k] - x[k - 1]) * (at - t[k - 1])) / (t[k] - t[k - 1])
}

export function median(x: number[]): number {
  return x.toSorted((a, b) => a - b)[x.length >> 1]
}

/** Raw landmarks to something that can be measured. Null when there is no person in most of the clip. joined: both hands hold the same thing. */
export function clean(raw: RawTrack, joined = false): Track | null {
  const { frames } = raw
  const t = frames.map(f => f.t)
  const seen = frames.filter(f => f.p?.length === 33 && f.w?.length === 33).length
  if (seen < 8 || seen < t.length / 2) return null

  // Five numbers for every landmark, each a list over time; a gap is not a number.
  const marks = Array.from({ length: 33 }, (_, i) => {
    const p = frames.map(f => f.p?.[i]), w = frames.map(f => f.w?.[i])
    return { x: p.map(q => q?.x ?? NaN), y: p.map(q => q?.y ?? NaN), wx: w.map(q => q?.x ?? NaN), wy: w.map(q => q?.y ?? NaN), wz: w.map(q => q?.z ?? NaN), v: p.map(q => q?.v ?? NaN) }
  })
  const lists = marks.map(m => [m.x, m.y, m.wx, m.wy, m.wz, m.v])
  const fillAll = () => lists.every(l => l.every(x => fill(t, x)))
  if (!fillAll()) return null
  const middle = (axis: 'x' | 'y' | 'wx' | 'wy' | 'wz', ...ids: number[]) => t.map((_, k) => ids.reduce((sum, i) => sum + marks[i][axis][k], 0) / ids.length)
  const top = [middle('x', 11, 12), middle('y', 11, 12)], low = [middle('x', 23, 24), middle('y', 23, 24)]
  const tall = median(t.map((_, k) => Math.hypot(top[0][k] - low[0][k], top[1][k] - low[1][k]))) / 0.3
  // Everything is measured in parts of the height, in the picture as well as in metres.
  const trunk = (['wx', 'wy', 'wz'] as const).map(axis => [middle(axis, 11, 12), middle(axis, 23, 24)])
  if (!(tall > 0 && median(t.map((_, k) => Math.hypot(...trunk.map(([a, b]) => a[k] - b[k])))) > 0)) return null

  // The model jumps to somebody else, or reads the body upside down, for a few frames. What was filled in beside them came from them.
  const ends = [top, low], usual = ends.map(end => end.map(x => t.map(now => median(x.filter((_, j) => Math.abs(t[j] - now) <= 0.2)))))
  const bad = t.map((_, k) => !frames[k].p || ends.some((end, i) => Math.hypot(end[0][k] - usual[i][0][k], end[1][k] - usual[i][1][k]) > 0.15 * tall))
  if (bad.every(Boolean)) return null
  bad.forEach((b, k) => { if (b) for (const l of lists) for (const x of l) x[k] = NaN })
  fillAll()

  for (const piece of PIECES) untangle(piece)

  // One landmark is off for one frame while its neighbours agree with each other.
  for (const [i, m] of marks.entries()) {
    const off = t.map((now, k) => {
      if (!k || k === t.length - 1) return false
      const u = (now - t[k - 1]) / (t[k + 1] - t[k - 1] || 1)
      const dx = m.x[k + 1] - m.x[k - 1], dy = m.y[k + 1] - m.y[k - 1]
      return Math.hypot(m.x[k] - m.x[k - 1] - u * dx, m.y[k] - m.y[k - 1] - u * dy) > Math.max(0.08 * tall, Math.hypot(dx, dy))
    })
    // Two in a row that do not agree are no mistake of an arm: the movement itself is that fast.
    const arm = i >= 13 && i <= 22
    off.forEach((bad, k) => bad && !(arm && (off[k - 1] || off[k + 1])) && lists[i].forEach(x => (x[k] = NaN)))
  }
  fillAll()
  if (joined) join()

  const done = marks.map((m, i) => {
    const sigma = i >= 13 && i <= 22 ? SIGMA.arm : SIGMA.body
    return { x: smooth(t, m.x, sigma, m.v), y: smooth(t, m.y, sigma, m.v), wx: smooth(t, m.wx, sigma, m.v), wy: smooth(t, m.wy, sigma, m.v), wz: smooth(t, m.wz, SIGMA.depth, m.v), v: m.v }
  })
  return {
    width: raw.width, height: raw.height,
    frames: t.map((now, k) => ({
      t: now,
      p: done.map(m => ({ x: m.x[k], y: m.y[k], v: m.v[k] })),
      w: done.map(m => ({ x: m.wx[k], y: m.wy[k], z: m.wz[k] })),
    })),
  }

  /** The model leaves a hidden hand somewhere near the body. The less it is seen, the nearer it comes to its partner, and its elbow follows halfway.
   * shortcut: takes both hands to be together in every frame, also after one has let go. Upgrade when a finish with one hand has to be right. */
  function join() {
    for (let k = 0; k < t.length; k++) {
      const [left, right] = [15, 16].map(i => marks[i].v[k] + 0.02), n = left < right ? 0 : 1, share = 1 - Math.min(left, right) / Math.max(left, right)
      for (const i of [15, 17, 19, 21]) lists[i + n].slice(0, 5).forEach((x, axis) => {
        const way = (lists[i + 1 - n][axis][k] - x[k]) * share
        x[k] += way
        if (i === 15) lists[13 + n][axis][k] += way / 2
      })
    }
  }

  /** Finds the cheapest story of which frames have the two sides swapped, and swaps those back. Being swapped costs a little all the time, so legs that really cross are left alone.
   * On the way from one to the other the model may put both sides in the middle for a frame, which then looks as near to either. Such a frame may be passed over, and is filled in from beside it. */
  function untangle(piece: number[]) {
    // From the side the hips lie on each other in the picture, but in metres they are always a hip's width apart. Four times, because the legs are four points as well.
    const step = piece[0] === 23
      ? (i: number, j: number, from: number, k: number) => 4 * Math.hypot(marks[j].wx[k] - marks[i].wx[from], marks[j].wy[k] - marks[i].wy[from], marks[j].wz[k] - marks[i].wz[from])
      : (i: number, j: number, from: number, k: number) => Math.hypot(marks[j].x[k] - marks[i].x[from], marks[j].y[k] - marks[i].y[from]) / tall
    const way = (from: number, k: number, other: 0 | 1) => piece.reduce((sum, i) => sum + step(i, i + other, from, k) + step(i + 1, i + 1 - other, from, k), 0)
    // For every frame, unswapped and swapped: the cost so far, and the frame and the state it came from.
    const story = [[0, 1].map(state => ({ cost: 0, from: -1, state }))]
    for (let k = 1, before = 0, same = 0; k < t.length; k++) {
      before = same
      same = way(k - 1, k, 0)
      // Passing over a frame must not pay by itself, or the way of a fast hand would be cut short: the detour through it is paid for all the same.
      // Legs really do pass each other, so they need a clearer case than the rest.
      const crossed = way(k - 1, k, 1), over = k > 1 ? way(k - 2, k, 1) + before + same - way(k - 2, k, 0) + (piece[0] === 25 ? 2 : 1) : 0
      story.push([0, 1].map(s => {
        const ways = [{ cost: story[k - 1][s].cost + same, from: k - 1, state: s }, { cost: story[k - 1][1 - s].cost + crossed, from: k - 1, state: 1 - s }]
        if (over) ways.push({ cost: story[k - 2][1 - s].cost + over, from: k - 2, state: 1 - s })
        const best = ways.reduce((a, b) => (b.cost < a.cost ? b : a))
        return { ...best, cost: best.cost + s * 6 * (t[k] - t[k - 1]) }
      }))
    }
    const end = story[t.length - 1]
    for (let k = t.length - 1, s = end[1].cost < end[0].cost ? 1 : 0; k >= 0;) {
      const { from, state } = story[k][s]
      for (const i of piece) lists[i].forEach((x, n) => {
        const y = lists[i + 1][n]
        if (s) [x[k], y[k]] = [y[k], x[k]]
        if (from === k - 2) x[k - 1] = y[k - 1] = NaN
      })
      k = from
      s = state
    }
  }
}
