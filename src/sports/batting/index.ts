import { foot, ground, other, stature } from '../../core/body.ts'
import { hips } from '../../core/landmarks.ts'
import type { Analysis, Sport, Tool, Track } from '../../types.ts'
import { advise } from './advice.ts'
import { demos } from './demo/index.ts'
import { compare, measure } from './measures.ts'
import { burst, detect, fromChest, grip, reach, span, type Swing } from './phases.ts'

/** Landing to contact and contact to finish in seconds, fastest hands in standing heights per second: usual for a real swing. */
const USUAL = { landing: 0.15, finish: 0.21, speed: 2.4 }

/** Slowed footage makes every part of the swing last longer, so the factor that brings all three back to normal wins. Twice as slow is 3 off, and slow motion has to show clearly: hands hidden behind the body are read as slow ones. */
function guessSlow(track: Track): number {
  const scale = stature(track, 'p')
  const off = (value: number, usual: number) => Math.abs(Math.log2(Math.max(value, 0.001) / usual))
  const doubt = [1, 2, 4, 8].map(slow => {
    const fast = { ...track, frames: track.frames.map(f => ({ ...f, t: f.t / slow })) }
    const { t, x, up } = burst(fast, scale), { stride, contact, follow } = detect(fast, scale)
    const [a, b] = span(t, t[contact] - 0.1, t[contact] + 0.2)
    let speed = 0
    for (let k = a; k <= b; k++) {
      const [, j] = span(t, t[k], t[k] + 0.1)
      speed = Math.max(speed, Math.hypot(x[j] - x[k], up[j] - up[k]) / Math.max(0.1, t[j] - t[k]))
    }
    return { slow, sum: off(t[contact] - t[stride], USUAL.landing) + off(t[follow] - t[contact], USUAL.finish) + off(speed, USUAL.speed) + (slow > 1 ? 0.9 : 0) }
  })
  return doubt.reduce((a, b) => (b.sum < a.sum ? b : a)).slow
}

/** Speed of the hands over the ground, the fastest moment of the swing at 1. */
function speed(track: Track, origin: Analysis['body']['origin'], swing: Swing): number[] {
  const { frames } = track
  const at = frames.map((f, k) => ({ x: grip(f).x - origin[k].x, y: grip(f).y - origin[k].y, t: f.t }))
  const raw = at.map((_, k) => {
    const a = at[Math.max(0, k - 1)], b = at[Math.min(at.length - 1, k + 1)]
    return Math.hypot(b.x - a.x, b.y - a.y) / (b.t - a.t || 1)
  })
  const top = Math.max(...raw.slice(swing.stance, swing.follow + 1)) || 1
  return raw.map(v => Math.min(1, v / top))
}

/** What limits this footage. The two that matter most. */
function notes(track: Track, { facing, load, contact, follow }: Swing, values: Analysis['values'], scale: number, metres: number): string[] {
  const { frames } = track
  const first = frames[0].t, hit = frames[contact].t, last = frames[frames.length - 1].t
  const f = frames[contact], a = foot(f, facing.lead), b = foot(f, other(facing.lead))
  const depth = (side: 'left' | 'right') => { const i = side === 'left' ? 27 : 28; return (f.w[i].z + f.w[i + 2].z + f.w[i + 4].z) / 3 / metres }
  const turned = Math.atan2(Math.abs(depth('left') - depth('right')), Math.abs(a.x - b.x) / scale)
  // Real swings are read with 70 degrees at least. From behind the chest hardly seems to turn, but the hands go 0.3 standing heights at least.
  const way = reach(track, facing.dir, hips).slice(load, follow + 1), waits = fromChest(facing) ? values.turned < 30 : Math.max(...way) - Math.min(...way) < 0.25 * scale
  return [
    // Nobody squats like a catcher to hit a ball either.
    (waits || values.knee < 100) && 'バットを振る動きがはっきり読み取れません。別の人や別の場面なら、「ずれを直す」で打つ瞬間を選び直してください。',
    hit - first < 0.5 && 'スイングの始まりが映っていません。構えから振り終わりまで入れると、より正確になります。',
    last - hit < 0.2 && 'スイングの終わりが映っていません。構えから振り終わりまで入れると、より正確になります。',
    !('held' in f) && '以前の読み方で保存した見本です。「ずれを直す」の「場所と速さを選び直す」で読み直すと、正しく比べられ、バットヘッド軌道も出ます。',
    'held' in f && !f.held && 'バットを背景と見分けられなかったので、バットヘッド軌道は出ません。明るい場所で、バットと違う色の背景を選ぶと出やすくなります。',
    !fromChest(facing) && '背中側から撮った動画です。手元もバットも体に隠れるので、トップと軌道は目安です。',
    turned > Math.PI / 6 && '真横から撮った動画ではないようです。打者の胸側の真横から撮ると、より正確になります。',
    (frames.length - 1) / (last - first) < 40 && '1秒あたりのコマが少ない動画です。1秒60コマ以上で撮ると、より正確になります。',
  ].filter(note => note !== false).slice(0, 2)
}

export const batting: Sport & { tool: Tool } = {
  id: 'batting',
  label: 'バッティング',
  phases: [
    { id: 'stance', label: '構え' },
    { id: 'load', label: 'トップ' },
    { id: 'stride', label: '着地' },
    { id: 'contact', label: 'インパクト' },
    { id: 'follow', label: 'フォロー' },
  ],
  anchor: 'contact',
  window: [-0.8, 0.4],
  guessSlow,
  analyze(track, anchor) {
    const scale = stature(track, 'p'), metres = stature(track, 'w')
    const { auto, ...swing } = detect(track, scale, anchor)
    const { facing, stance, load, stride, contact, follow } = swing
    const origin = ground(track, facing, scale, stance, stride, follow), values = measure(track, swing, scale, metres, origin)
    return {
      facing, auto,
      step: (track.frames[track.frames.length - 1].t - track.frames[0].t) / (track.frames.length - 1),
      phases: { stance, load, stride, contact, follow },
      body: { scale, origin },
      values,
      curve: speed(track, origin, swing),
      notes: notes(track, swing, values, scale, metres),
    }
  },
  compare,
  advise,
  trace: grip,
  traceLabel: 'グリップ軌道',
  tool: {
    label: 'バットヘッド軌道',
    // It is 0.42 in truth and looks longer when it points towards the camera's side. The turn is what five real swings have in common.
    length: 0.5,
    turn: [[-0.2, -25], [-0.09, 0], [-0.033, 100], [0, 180], [0.033, 250], [0.066, 280], [0.1, 300], [0.133, 320], [0.167, 350], [0.2, 380], [0.233, 405], [0.27, 425], [0.33, 450]],
  },
  demos,
}
