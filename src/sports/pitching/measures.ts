import { gauge, type Kind, type Value } from '../../core/gauge.ts'
import { mean, type XY } from '../../core/landmarks.ts'
import { valueAt } from '../../core/signal.ts'
import type { Analysis, Metric, Track } from '../../types.ts'
import { ARM, fromChest, layback, reach, span, sure, SURE, usual, type Pitch } from './phases.ts'

const DEG = 180 / Math.PI
const average = (x: number[]) => x.reduce((sum, v) => sum + v, 0) / x.length
const range = (x: number[]) => Math.max(...x) - Math.min(...x)

/** Raw values in the units shown to people: percent of standing height, degrees, seconds. The standing height is `scale` pixels or `tall` metres. `unseen`: those that this footage does not show. `blurred`: the frames do not show the arm. `few`: they are too far apart for it. `turned`: the model took the front of the body for the back. */
export function measure(track: Track, pitch: Pitch, scale: number, tall: number, origin: XY[]): Required<Pick<Analysis, 'values' | 'unseen'>> & { blurred: boolean; few: boolean; turned: boolean } {
  const { frames } = track, t = frames.map(f => f.t)
  const { facing, set, land, cock, release, follow, at, planted } = pitch, { lead, dir } = facing
  const chestSide = fromChest(facing) ? 1 : -1, arm = ARM[lead]
  // Every left landmark is odd and its right partner is the next number.
  const front = lead === 'left' ? 0 : 1, rear = 1 - front
  /** Forward to the target and up from the ground, in percent of the standing height. */
  const point = (...ids: number[]) => frames.map((f, k) => {
    const { x, y } = mean(f, ...ids)
    return { x: (dir * (x - origin[k].x) * 100) / scale, y: ((origin[k].y - y) * 100) / scale }
  })
  const head = point(0, 7, 8), hips = point(23, 24), wrist = point(arm.wrist), step = point(27 + front, 29 + front, 31 + front), stand = point(27 + rear, 29 + rear, 31 + rear)
  // From the planted foot: the rear one drags over the ground around the landing.
  const toStep = hips.map((p, k) => p.x - step[k].x), headUp = head.map((p, k) => p.y - step[k].y)
  const during = <T>(all: T[], from: number, to: number) => all.slice(from, to + 1)
  const exactly = (x: number[]) => valueAt(t, x, at)

  /** Seen from above: 0 along the line to the target, 90 when the front of the body looks at it. From the world landmarks alone, which agree with each other. */
  const turn = (i: number) => frames.map(({ w }) => Math.atan2(chestSide * (w[i + front].z - w[i + rear].z), dir * (w[i + front].x - w[i + rear].x)) * DEG)
  /** From one direction to another, the short way round. */
  const way = (from: number, to: number) => ((to - from + 540) % 360) - 180
  const around = (x: number[], k: number, width: number) => {
    const [a, b] = span(t, t[k] - width, t[k] + width)
    return x[k] + average(x.slice(a, b + 1).map(v => way(x[k], v)))
  }
  const chest = turn(11), chestThen = around(chest, land, 0.03), chestFirst = around(chest, set, 0.1)

  /** Degrees between two bones, 180 when they are in one line. */
  const joint = (a: number[], b: number[], c: number[]) => {
    const u = a.map((v, i) => v - b[i]), v = c.map((x, i) => x - b[i])
    return Math.acos(Math.min(1, Math.max(-1, u.reduce((sum, x, i) => sum + x * v[i], 0) / (Math.hypot(...u) * Math.hypot(...v) || 1)))) * DEG
  }
  const flat = (k: number, i: number) => [frames[k].p[i].x, frames[k].p[i].y]
  const deep = (k: number, i: number) => { const { x, y, z } = frames[k].w[i]; return [x, y, z] }
  /** From the rear foot to the front one. */
  const feet = (axis: 'x' | 'z') => average([27, 29, 31].map(i => frames[land].w[i + front][axis] - frames[land].w[i + rear][axis]))
  /** The line of the planted feet, seen from above like the chest: 0 when the camera looks from the side. */
  const sideways = Math.atan2(chestSide * feet('z'), dir * feet('x')) * DEG
  const knee = frames.map((_, k) => joint(flat(k, 23 + front), flat(k, 25 + front), flat(k, 27 + front)))
  // An arm that was mended says nothing about this pitcher, so only the frames count that show it.
  const shows = (k: number) => sure(frames[k], facing) >= SURE, some = (all: number[], usual: number[]) => (all.length ? all : usual)
  // Whoever waits on the front foot throws no sooner than others.
  const every = frames.map((_, k) => k), arc = every.filter(k => k === release || (k >= land && k < release && t[k] > at - 0.25)), throwing = arc.filter(shows)
  const filmed = every.filter(k => t[k] > at - 0.01 && t[k] < at + 0.06), whip = filmed.filter(shows)
  /** How high the elbow stands above the shoulder, square to `line` in the plane of that and the trunk. */
  const raised = (up: number[], line: number[], e: number[]) => {
    const dot = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + v * b[i], 0), along = dot(up, line) / (dot(line, line) || 1), square = up.map((v, i) => v - along * line[i])
    return dot(e, square) / (Math.hypot(...square) || 1)
  }
  const bone = (k: number, from: number, to: number) => deep(k, to).map((v, i) => v - deep(k, from)[i])
  // The elbow rises on the way to the release, so a frame that does not show it counts as the usual height, as far off as the others are.
  const height = (k: number) => reach(frames[k], facing, scale)[0] * 100, rise = (k: number) => usual(t[k] - at)[0] * 100, shown = some(throwing, [release])
  const elbow = average(shown.map(k => height(k) - rise(k))) + average(arc.map(rise))

  const aside = Math.atan2((Math.abs(feet('z')) * 100) / tall, Math.abs(step[land].x - stand[land].x)) * DEG
  // From a wind-up the pitcher faces the batter first, and only turns sideways on the way up. So the more the chest is off that line at first, the less it counts.
  const off = way(sideways, chestFirst), first = sideways + off * Math.min(1, Math.max(0, (40 - Math.abs(off)) / 30))

  const values = {
    headAhead: head[land].x,
    headVertical: range(during(headUp, land, release)),
    chest: way(first, chestThen),
    separation: way(chestThen, around(turn(23), land, 0.03)),
    // Along the trunk, which lies in the picture plane: the line of the shoulders itself points at the camera when the ball leaves.
    elbow,
    // Above the line of the shoulders itself, with the depth the model guesses.
    raised: elbow + average(shown.map(k => (raised(bone(k, 23 + rear, 11 + rear).map((v, i) => v + bone(k, 23 + front, 11 + front)[i]), bone(k, 11 + front, 11 + rear), bone(k, arm.shoulder, arm.elbow)) * 100) / tall - height(k))),
    layback: layback(frames[cock], facing),
    knee: exactly(knee),
    drift: exactly(toStep) - toStep[land],
    ahead: exactly(wrist.map((p, k) => p.x - step[k].x)),
    straight: Math.max(...some(whip, [release]).map(k => joint(deep(k, arm.shoulder), deep(k, arm.elbow), deep(k, arm.wrist)))),
    finish: hips[follow].y - wrist[follow].y,
    time: at - t[land],
    stride: step[land].x - stand[land].x,
    aside,
  }
  // The forearm whips around within a tenth of a second, and lies back the furthest for a fiftieth.
  const apart = (t[t.length - 1] - t[0]) / (t.length - 1), few = apart > 0.045 || !filmed.length, lost = !planted, over = ends(track, pitch)
  // Nobody's hips and chest get that far apart.
  const turned = !lost && (Math.abs(values.separation) > 90 || Math.abs(values.chest) > 120)
  const dim = { elbow: !throwing.length, layback: !shows(cock) || !shows(cock + 1) || during(every, cock, release).filter(shows).length * 2 <= release - cock, ahead: !shows(release), finish: !shows(follow) }
  const missing: Record<string, boolean> = {
    headAhead: lost, headVertical: lost, separation: lost || turned, drift: lost, time: lost, chest: lost || turned || starts(track, pitch), stride: lost || aside > ASIDE,
    elbow: few || dim.elbow, layback: apart > 0.035 || dim.layback, ahead: few || dim.ahead || aside > ASIDE, straight: few || !whip.length, finish: over || dim.finish,
  }
  const blurred = dim.elbow || dim.layback || (dim.ahead && aside <= ASIDE) || (filmed.length > 0 && !whip.length) || (dim.finish && !over)
  return { values, unseen: Object.keys(missing).filter(key => missing[key]), blurred, few: few || missing.layback && !dim.layback, turned }
}

/** Whether the footage starts or ends in the middle of the pitch. */
export const starts = ({ frames }: Track, { set, at }: Pitch) => set === 0 && at - frames[0].t < 1.2
export const ends = ({ frames }: Track, { at }: Pitch) => frames[frames.length - 1].t - at < 0.2
/** From here on a stride looks too short, and the hand too far from the front foot, to be compared. */
export const ASIDE = 15

const KINDS: Kind[] = [
  { id: 'head', label: '頭の安定性', depth: false, values: [
    { key: 'headAhead', label: '着地時の頭の前への出', unit: '%', digits: 1, phase: 'land', range: [-10, 25], timed: 155, more: ['head.ahead', 8] },
    { key: 'headVertical', label: '着地からの頭の上下の幅', unit: '%', digits: 1, phase: 'release', range: [0, 15], more: ['head.vertical', 7] },
  ] },
  { id: 'open', label: '体の開き', depth: true, values: [
    { key: 'chest', label: '構えから着地までの胸の開き', unit: '°', digits: 0, phase: 'land', range: [-30, 60], timed: 300, more: ['open.early', 32] },
    { key: 'separation', label: '着地時の腰と胸の回転の差', unit: '°', digits: 0, phase: 'land', range: [-10, 60], less: ['open.separation', 46] },
  ] },
  { id: 'elbow', label: '肘の高さ', depth: false, values: [
    { key: 'elbow', label: '肩から見た肘の高さ', unit: '%', digits: 1, phase: 'land', range: [-10, 10], behind: 1.5, timed: 12, less: ['elbow.low', 7] },
    { key: 'layback', label: '最大外旋での前腕の傾き', unit: '°', digits: 0, phase: 'cock', range: [0, 120], behind: 1.5, timed: 560, less: ['elbow.layback', 60] },
  ] },
  { id: 'wall', label: '前脚の壁', depth: false, values: [
    { key: 'knee', label: 'リリース時の前ひざの角度', unit: '°', digits: 0, phase: 'release', range: [90, 180], less: ['wall.knee', 30] },
    { key: 'drift', label: '着地後の腰の流れ', unit: '%', digits: 1, phase: 'release', range: [0, 30], timed: 60, more: ['wall.drift', 9] },
  ] },
  { id: 'release', label: 'リリースと腕の振り', depth: true, values: [
    { key: 'ahead', label: '前足から見たリリースの位置', unit: '%', digits: 1, phase: 'release', range: [-20, 30], timed: 260, less: ['release.behind', 14] },
    { key: 'straight', label: 'リリース前後の肘の伸び', unit: '°', digits: 0, phase: 'release', range: [90, 180], timed: 120, less: ['release.bent', 26] },
    { key: 'finish', label: '振り終わりの手の低さ', unit: '%', digits: 1, phase: 'follow', range: [-10, 40], less: ['release.short', 20] },
  ] },
  { id: 'tempo', label: '踏み出しとテンポ', depth: false, values: [
    { key: 'stride', label: '踏み出しの幅', unit: '%', digits: 1, phase: 'land', range: [40, 100], less: ['tempo.stride', 16] },
    { key: 'time', label: '着地からリリースまで', unit: '秒', digits: 2, phase: 'land', range: [0, 0.4], timed: 1, more: ['tempo.slow', 0.1] },
  ] },
]

export function compare(ideal: Analysis, self: Analysis): Metric[] {
  // Somebody who leans to the side in another way has another height of the elbow in the picture, however it stands to the shoulders. So it is only as low as both ways to measure it say, give or take what the guessed depth is off.
  const [flat, deep] = ['elbow', 'raised'].map(key => ideal.values[key] - self.values[key]), share = flat > 0 ? Math.min(1, (deep + 1.5) / flat) : 1
  const kinds = KINDS.map(kind => ({ ...kind, values: kind.values.map((v): Value => (v.key === 'elbow' ? { ...v, less: share > 0 ? ['elbow.low', 7 / share] : undefined } : v)) }))
  // From behind, the body hides much of the arm: a larger difference is needed.
  return gauge(kinds, ideal, self, [ideal, self].some(a => !fromChest(a.facing)))
}
