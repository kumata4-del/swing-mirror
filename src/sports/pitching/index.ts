import { ground, stature } from '../../core/body.ts'
import { hips, shoulders } from '../../core/landmarks.ts'
import { valueAt } from '../../core/signal.ts'
import type { Analysis, Facing, Frame, Sport, Track } from '../../types.ts'
import { advise } from './advice.ts'
import { demos } from './demo/index.ts'
import { ASIDE, compare, ends, measure, starts } from './measures.ts'
import { ARM, burst, detect, fromChest, mend, type Pitch } from './phases.ts'

/** Highest knee to landing, landing to release and release to the end of the arm swing in seconds, fastest hand in standing heights per second: usual for a real pitch. */
const USUAL = { ride: 0.65, landing: 0.15, finish: 0.15, speed: 6 }

/** Slowed footage makes every part of the pitch last longer, so the factor that brings all of them back to normal wins. */
function guessSlow(track: Track): number {
  const scale = stature(track, 'p')
  const off = (value: number, usual: number) => Math.abs(Math.log2(Math.max(value, 0.001) / usual))
  const doubt = [1, 2, 4, 8, 16].map(slow => {
    const fast = { ...track, frames: track.frames.map(f => ({ ...f, t: f.t / slow })) }
    const { t, x, facing } = burst(fast, scale), { lift, land, follow, at, planted } = detect(fast, scale)
    // Over a tenth of a second, because in few pictures the way from one to the next tells little.
    const speed = Math.max(...[-0.04, -0.02, 0, 0.02, 0.04].map(k => facing.dir * (valueAt(t, x, at + k + 0.05) - valueAt(t, x, at + k - 0.05)) / 0.1))
    return { slow, sum: off(t[land] - t[lift], USUAL.ride) + (planted ? off(at - t[land], USUAL.landing) : 2) + off(t[follow] - at, USUAL.finish) + off(speed, USUAL.speed) + (slow > 1 ? 0.9 : 0) }
  })
  return doubt.reduce((a, b) => (b.sum < a.sum ? b : a)).slow
}

const wrist = (f: Frame, { lead }: Facing = { lead: 'left', dir: 1 }) => f.p[ARM[lead].wrist]

/** Speed of the hand over the ground, the fastest moment of the pitch at 1. */
function speed(track: Track, origin: Analysis['body']['origin'], { facing, set, follow }: Pitch): number[] {
  const at = track.frames.map((f, k) => ({ x: wrist(f, facing).x - origin[k].x, y: wrist(f, facing).y - origin[k].y, t: f.t }))
  const raw = at.map((_, k) => {
    const a = at[Math.max(0, k - 1)], b = at[Math.min(at.length - 1, k + 1)]
    return Math.hypot(b.x - a.x, b.y - a.y) / (b.t - a.t || 1)
  })
  const top = Math.max(...raw.slice(set, follow + 1)) || 1
  return raw.map(v => Math.min(1, v / top))
}

/** What limits this footage. The two that matter most. */
function notes(track: Track, pitch: Pitch, { stride, aside }: Analysis['values'], { blurred, few, turned }: { blurred: boolean; few: boolean; turned: boolean }, { scale, origin }: Analysis['body']): string[] {
  const { frames } = track, ground = origin.slice(pitch.lift, pitch.release + 1).map(o => o.x), strange = stride < 30 && aside < 30
  return [
    strange && '投げる動きがはっきり読み取れません。別の人や別の場面なら、「ずれを直す」でリリースの瞬間を選び直してください。',
    starts(track, pitch) && '投球の始まりが映っていません。セットから投げ終わりまで入れると、より正確になります。',
    !pitch.planted && !strange && !starts(track, pitch) && '前足の着地が読み取れません。着地で決まる数字は比べません。全身を入れて、カメラを止めて撮ると、より正確になります。',
    ends(track, pitch) && '投球の終わりが映っていません。セットから投げ終わりまで入れると、より正確になります。',
    aside > ASIDE && '真横から撮った動画ではないようです。踏み出しの幅とリリースの位置は比べません。投手の胸側の真横から撮ると、より正確になります。',
    Math.max(...ground) - Math.min(...ground) > 0.2 * scale && 'カメラが投手を追って動いています。着地の瞬間を取り違えることがあります。止めて撮ると、より正確になります。',
    turned && '体の向きがはっきり読み取れません。体の開きは比べません。胸側の真横から、明るい所で撮ると、より正確になります。',
    !fromChest(pitch.facing) && '背中側から撮った動画です。投げる腕が体に隠れるので、肘の高さと軌道は目安です。',
    blurred ? '腕の振りがぶれて写り、はっきり見えません。見えない数字は比べません。1秒60コマ以上で、明るい所で撮ると写ります。' :
    few ? '1秒あたりのコマが少なく、腕の振りの途中が写っていません。足りない数字は比べません。1秒60コマ以上で撮ると写ります。' :
    (frames.length - 1) / (frames[frames.length - 1].t - frames[0].t) < 40 && '1秒あたりのコマが少ない動画です。腕の振りはとても速いので、1秒60コマ以上で撮ると、より正確になります。',
  ].filter(note => note !== false).slice(0, 2)
}

export const pitching: Sport = {
  id: 'pitching',
  label: 'ピッチング',
  filming: '胸側の真横から、カメラを止めて60fps以上で。後ろ斜めは精度低下。全身を入れて',
  phases: [
    { id: 'set', label: 'セット' },
    { id: 'lift', label: '足上げ' },
    { id: 'land', label: '着地' },
    { id: 'cock', label: '最大外旋' },
    { id: 'release', label: 'リリース' },
  ],
  anchor: 'release',
  end: { id: 'follow', label: '投げ終わり' },
  window: [-1.7, 0.45],
  guessSlow,
  mend,
  analyze(track, anchor) {
    const scale = stature(track, 'p')
    const { auto, ...pitch } = detect(track, scale, anchor), { facing, set, lift, land, cock, release, follow } = pitch
    const origin = ground(track, facing, scale, set, land, follow), { values, unseen, ...arm } = measure(track, pitch, scale, stature(track, 'w'), origin)
    const body = { scale, origin }
    return {
      facing, auto,
      step: (track.frames[track.frames.length - 1].t - track.frames[0].t) / (track.frames.length - 1),
      phases: { set, lift, land, cock, release, follow },
      body,
      values, unseen,
      curve: speed(track, origin, pitch),
      notes: notes(track, pitch, values, arm, body),
    }
  },
  compare,
  advise,
  trace: wrist,
  traceLabel: '手首の軌道',
  marked: true,
  joint: {
    label: '肘の軌道',
    at: (f, { lead }) => f.p[ARM[lead].elbow],
    level: {
      label: '肘の高さ',
      /** Through the throwing shoulder square to the trunk, and from there to the elbow. */
      lines(f, { lead }) {
        const low = hips(f), top = shoulders(f), { shoulder, elbow } = ARM[lead], s = f.p[shoulder], e = f.p[elbow]
        const x = top.x - low.x, y = top.y - low.y, long = Math.hypot(x, y) || 1, side = { x: -y / long, y: x / long }
        const out = (e.x - s.x) * side.x + (e.y - s.y) * side.y, at = (d: number) => ({ x: s.x + d * side.x, y: s.y + d * side.y }), more = Math.sign(out || 1) * 0.35 * long
        return [[at(-0.6 * more), at(out + more)], [at(out), e]]
      },
    },
  },
  room: { behind: 0.78, ahead: 0.94, above: 1.05 },
  demos,
}
