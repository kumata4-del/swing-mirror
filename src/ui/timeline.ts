import { frameAt, relTime } from '../core/sync.ts'
import { COLOR, FONT } from '../theme.ts'
import type { Ctx, Side, Sport } from '../types.ts'
import { signed } from './dom.ts'

const TAG = 17
const SCALE = 15

/** Speed of the traced point, the ideal upwards and the athlete downwards from one line, so that the two swings mirror each other. */
export function drawTimeline(ctx: Ctx, w: number, h: number, sport: Sport, ideal: Side, self: Side, t: number, hold: string | null): void {
  const [from, to] = sport.window
  const x = (rel: number) => ((rel - from) / (to - from)) * w
  const middle = Math.round(TAG + (h - TAG - SCALE) / 2)
  const reach = middle - TAG
  ctx.lineWidth = 1
  ctx.font = `600 12px ${FONT}`
  ctx.textBaseline = 'alphabetic'

  ctx.fillStyle = COLOR.dim
  for (let s = Math.ceil(from * 5); s <= to * 5 + 1e-9; s++) {
    ctx.globalAlpha = s === 0 ? 0 : 0.25
    ctx.fillRect(Math.round(x(s / 5)), TAG, 1, reach * 2)
    ctx.globalAlpha = 1
    ctx.textAlign = s / 5 <= from ? 'left' : s / 5 >= to ? 'right' : 'center'
    ctx.fillText(signed(s / 5, 1), x(s / 5), h - 2)
  }

  for (const side of [ideal, self]) {
    const { track, analysis } = side
    const up = side.role === 'ideal' ? -1 : 1
    const anchor = analysis.phases[sport.anchor]
    ctx.beginPath()
    ctx.moveTo(x(from), middle)
    for (let i = frameAt(track, anchor, from); i <= frameAt(track, anchor, to); i++) {
      ctx.lineTo(Math.min(w, Math.max(0, x(relTime(track, anchor, i)))), middle + up * analysis.curve[i] * reach)
    }
    ctx.lineTo(x(to), middle)
    ctx.fillStyle = COLOR[side.role]
    ctx.globalAlpha = 0.35
    ctx.fill()
    ctx.globalAlpha = 1
    for (const phase of sport.phases) {
      if (phase.id === sport.anchor) continue
      const at = x(relTime(track, anchor, analysis.phases[phase.id]))
      if (at >= 0 && at <= w) ctx.fillRect(Math.min(w - 2, Math.round(at) - 1), up < 0 ? middle - reach : middle, 2, reach)
    }
  }
  ctx.fillStyle = COLOR.text
  ctx.globalAlpha = 0.6
  ctx.fillRect(Math.round(x(0)), TAG, 1, reach * 2)
  ctx.globalAlpha = 1

  const times = [ideal, self].map(s => (hold ? relTime(s.track, s.analysis.phases[sport.anchor], s.analysis.phases[hold]) : t))
  const [a, b] = times.map(v => Math.min(w - 1, Math.max(1, x(v))))
  ctx.strokeStyle = COLOR.text
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(a, TAG - 2)
  ctx.lineTo(a, middle)
  ctx.lineTo(b, middle)
  ctx.lineTo(b, middle + reach)
  ctx.stroke()

  const label = signed(times[0])
  const half = ctx.measureText(label).width / 2 + 5
  const at = Math.min(w - half, Math.max(half, a))
  ctx.fillStyle = COLOR.text
  ctx.fillRect(at - half, 0, half * 2, TAG - 2)
  ctx.fillStyle = COLOR.bg
  ctx.textAlign = 'center'
  ctx.fillText(label, at, 12)
}
