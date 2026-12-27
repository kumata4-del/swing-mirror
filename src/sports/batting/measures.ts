import { score } from '../../core/score.ts'
import { smooth, valueAt } from '../../core/signal.ts'
import { mean, type XY } from '../../core/landmarks.ts'
import type { Analysis, Metric, Track } from '../../types.ts'
import { fromChest, reach, span, type Swing } from './phases.ts'

/** Forward to the pitcher, up, and away from the plate, in standing heights. */
type P = [number, number, number]

const DEG = 180 / Math.PI
const average = (x: number[]) => x.reduce((sum, v) => sum + v, 0) / x.length
const range = (x: number[]) => Math.max(...x) - Math.min(...x)

/** Raw values in the units shown to people: percent of standing height, degrees, seconds. */
export function measure(track: Track, swing: Swing, scale: number, metres: number, origin: XY[]): Record<string, number> {
  const { frames } = track
  const t = frames.map(f => f.t)
  const { facing: { lead, dir }, stance, load, stride, contact, follow } = swing
  const chestSide = fromChest(swing.facing) ? 1 : -1
  // Every left landmark is odd and its right partner is the next number.
  const front = lead === 'left' ? 0 : 1, rear = 1 - front
  const at = (k: number, ...ids: number[]): P => {
    const { x, y } = mean(frames[k], ...ids)
    return [(dir * (x - origin[k].x)) / scale, (origin[k].y - y) / scale, (chestSide * average(ids.map(i => frames[k].w[i].z))) / metres]
  }
  const point = (...ids: number[]) => frames.map((_, k) => at(k, ...ids))
  const head = point(0, 7, 8), hips = point(23, 24), chest = point(11, 12)
  const middle = hips.map((h, k) => h.map((v, i) => (v + chest[k][i]) / 2))

  /** Seen from above: 0 along the line to the pitcher, 90 when the front of the body looks at him. From the world landmarks alone, which agree with each other. */
  const turn = (i: number) => frames.map(({ w }) => Math.atan2(chestSide * (w[i + front].z - w[i + rear].z), dir * (w[i + front].x - w[i + rear].x)) * DEG)
  const chestTurn = turn(11), hipTurn = turn(23)
  const around = (x: number[], from: number, to: number) => {
    const [a, b] = span(t, from, to)
    return average(x.slice(a, b + 1))
  }
  const landed = t[stride], hit = t[contact]
  const chestThen = around(chestTurn, landed - 0.05, landed + 0.05), hipsThen = around(hipTurn, landed - 0.05, landed + 0.05)
  const chestFirst = around(chestTurn, t[stance] - 0.1, t[stance] + 0.1)
  /** Milliseconds the chest turns behind the hips: the shift that lays one curve best over the other, both scaled to the same size. Single moments of curves this rough are mostly noise, and more than 80 either way is a chance fit. */
  const lag = () => {
    const [a, b] = span(t, landed - 0.1, hit + 0.15), when = t.slice(a, b + 1)
    const scaled = (x: number[]) => {
      const m = average(x), size = Math.max(1, Math.hypot(...x.map(v => v - m)))
      return x.map(v => (v - m) / size)
    }
    const late = scaled(chestTurn.slice(a, b + 1))
    let best = 0, least = Infinity
    for (let ms = -80; ms <= 80; ms += 4) {
      const early = scaled(when.map(now => valueAt(t, hipTurn, now - ms / 1000)))
      const off = late.reduce((sum, v, i) => sum + (v - early[i]) ** 2, Math.abs(ms) * 1e-6)
      if (off < least) [best, least] = [ms, off]
    }
    return best
  }

  const hip = at(contact, 23 + front), knee = at(contact, 25 + front), ankle = at(contact, 27 + front)
  const thigh = Math.atan2(hip[0] - knee[0], hip[1] - knee[1]), shin = Math.atan2(knee[0] - ankle[0], knee[1] - ankle[1])

  const hands = point(15, 16, 17, 18, 19, 20).map((p, k) => p.map((v, i) => v - middle[k][i]))
  const swept = [0, 1, 2].map(i => smooth(t, hands.map(p => p[i]), 0.02))
  const way = frames.map((_, k) => swept.map(x => x[k])).slice(load, contact + 1)
  // The hands tremble around the top, so the path to the ball starts where they are farthest from it.
  const far = way.map(p => Math.hypot(...p.map((v, i) => v - way[way.length - 1][i]))), path = way.slice(far.indexOf(Math.max(...far)))
  // How far it bows away from the straight line, as the extra length of such an arc. The sum of all steps would count jitter as way.
  const line = path[path.length - 1].map((v, i) => v - path[0][i]), long = Math.hypot(...line)
  const bow = Math.max(...path.map(p => {
    const gone = p.map((v, i) => v - path[0][i]), share = gone.reduce((sum, v, i) => sum + v * line[i], 0) / (long * long || 1)
    return Math.hypot(...gone.map((v, i) => v - share * line[i]))
  }))

  const lean = chest.map((c, k) => Math.atan2(c[0] - hips[k][0], c[1] - hips[k][1]) * DEG)
  return {
    headForward: (head[contact][0] - head[stance][0]) * 100,
    headVertical: range(head.slice(stance, contact + 1).map(p => p[1])) * 100,
    separation: hipsThen - chestThen,
    topDepth: (Math.max(...reach(track, dir, f => mean(f, 11, 12, 23, 24)).slice(stance, stride + 1)) / scale) * 100,
    knee: 180 - Math.abs(thigh - shin) * DEG,
    drift: (hips[contact][0] - hips[stride][0]) * 100,
    detour: (800 / 3) * (bow / Math.max(0.25, long)) ** 2,
    away: Math.max(...way.map(p => Math.hypot(...p))) * 100,
    // From the stance on, not from the plate: a camera that does not look exactly from the side would add its own angle.
    chest: chestThen - chestFirst,
    order: lag() / 1000,
    turned: Math.max(...chestTurn.slice(stride, follow + 1)) - chestFirst,
    time: hit - t[load],
    axis: range(lean.slice(stride, follow + 1)),
  }
}

/** Which advice a difference calls for, and how large it is when anyone can see it. The less one camera can tell, the larger. */
type Fault = [cause: string, clear: number]
/** What a value shows, the phase where it shows best, the usual ends of its scale, and the fault when the athlete has more or less of it than the ideal. A `still` one should not move: forward counts what the ideal does not do either way, backward what it does not do backward. `behind` is by how much more it has to differ when somebody was filmed from behind the batter. */
interface Value { key: string; label: string; unit: string; digits: number; phase: string; range: [number, number]; behind?: number; still?: true; more?: Fault; less?: Fault }
interface Kind { id: string; label: string; depth: boolean; values: Value[] }

const KINDS: Kind[] = [
  { id: 'head', label: '頭の安定性', depth: false, values: [
    { key: 'headForward', label: '打つまでの前への流れ', unit: '%', digits: 1, phase: 'contact', range: [-10, 20], still: true, more: ['head.forward', 7], less: ['head.back', 10] },
    { key: 'headVertical', label: '打つまでの上下の幅', unit: '%', digits: 1, phase: 'stride', range: [0, 20], more: ['head.vertical', 7] },
  ] },
  { id: 'top', label: 'トップの割れ', depth: true, values: [
    { key: 'separation', label: '着地時の腰と胸の回転の差', unit: '°', digits: 0, phase: 'stride', range: [-10, 50], less: ['top.separation', 46] },
    { key: 'topDepth', label: 'トップの深さ', unit: '%', digits: 1, phase: 'load', range: [0, 30], behind: 2, less: ['top.depth', 11] },
  ] },
  { id: 'wall', label: '前脚の壁', depth: false, values: [
    { key: 'knee', label: '打つ瞬間の前ひざの角度', unit: '°', digits: 0, phase: 'contact', range: [120, 180], less: ['wall.knee', 20] },
    { key: 'drift', label: '着地後の腰の流れ', unit: '%', digits: 1, phase: 'contact', range: [-5, 20], still: true, more: ['wall.drift', 6], less: ['wall.back', 8] },
  ] },
  { id: 'grip', label: 'グリップ軌道', depth: true, values: [
    { key: 'away', label: '体から手元までの最大距離', unit: '%', digits: 1, phase: 'contact', range: [0, 50], behind: 2, more: ['grip.away', 18] },
    { key: 'detour', label: 'トップから打つまでの遠回り', unit: '%', digits: 0, phase: 'contact', range: [0, 50], behind: Infinity, more: ['grip.detour', 12] },
  ] },
  { id: 'open', label: '体の開き', depth: true, values: [
    { key: 'chest', label: '構えから着地までの胸の開き', unit: '°', digits: 0, phase: 'stride', range: [-20, 50], more: ['open.chest', 32] },
    { key: 'order', label: '腰が胸より先に回る時間', unit: '秒', digits: 2, phase: 'stride', range: [-0.1, 0.1], less: ['open.order', 0.09] },
    { key: 'turned', label: '振り終わりまでの胸の回転', unit: '°', digits: 0, phase: 'follow', range: [0, 120], behind: 2, less: ['open.turn', 110] },
  ] },
  { id: 'tempo', label: 'テンポと軸', depth: false, values: [
    { key: 'time', label: 'トップから打つまで', unit: '秒', digits: 2, phase: 'load', range: [0, 0.4], more: ['tempo.slow', 0.12] },
    { key: 'axis', label: '着地後の軸の傾きの変化', unit: '°', digits: 0, phase: 'follow', range: [0, 40], more: ['tempo.axis', 14] },
  ] },
]

export function compare(ideal: Analysis, self: Analysis): Metric[] {
  // From behind, the body hides the hands, and the chest is hard to read: a larger difference is needed, and the way of the hands cannot be told at all.
  const hidden = !fromChest(ideal.facing) || !fromChest(self.facing)
  return KINDS.map(({ id, label, depth, values }) => {
    const found = values.map(({ key, label, unit, digits, phase, range, behind, still, more, less }) => {
      const reading = { label, unit, digits, ideal: ideal.values[key], self: self.values[key] }
      const { ideal: a, self: b } = reading
      const over = !still ? (b - a) / ((hidden && behind) || 1) : b < 0 ? Math.min(0, b - Math.min(0, a)) : Math.max(0, b - Math.abs(a))
      const [cause, clear] = (over > 0 ? more : less) ?? ['', Infinity]
      // Top and contact are each known to one frame only.
      const size = Math.max(0, Math.abs(over) - (key === 'time' ? ideal.step + self.step : 0)) / clear
      return { reading, phase, range, cause, size }
    })
    const worst = found.reduce((a, b) => (b.size > a.size ? b : a))
    const { reading: main, phase, range: [low, high], cause } = worst
    const gap = Math.hypot(...found.map(f => f.size)), room = (high - low) * 0.06
    return {
      id, label, depth, main, phase, cause, gap, score: score(gap),
      parts: found.filter(f => f !== worst).map(f => f.reading),
      range: [Math.min(low, main.ideal - room, main.self - room), Math.max(high, main.ideal + room, main.self + room)],
    }
  })
}
