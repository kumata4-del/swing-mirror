import { BRAND } from '../brand.ts'
import { difference, shown } from '../core/score.ts'
import { COLOR, FONT } from '../theme.ts'
import type { Advice, Ctx, Metric, Side, Sport } from '../types.ts'
import { drawPanel } from './panel.ts'

export interface Report { sport: Sport; ideal: Side; self: Side; metrics: Metric[]; match: number; advice: Advice[]; date: Date }

const LEFT = 48, RIGHT = 1552
const PANEL = { y: 104, w: 400, h: 428, gap: 4 }
const TABLE = LEFT + PANEL.w * 2 + PANEL.gap + 44
const BOLD = (size: number) => `700 ${size}px ${FONT}`
const PLAIN = (size: number) => `400 ${size}px ${FONT}`
const DIGITS = (size: number) => `600 ${size}px ${FONT}`

/** One 1600 by 900 picture with everything about a comparison. */
export async function renderReport(canvas: HTMLCanvasElement, r: Report): Promise<void> {
  const sides = [r.ideal, r.self]
  const frame = (s: Side) => s.analysis.phases[r.sport.anchor]
  await Promise.all(sides.map(s => s.clip.load(frame(s))))
  canvas.width = 1600
  canvas.height = 900
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = COLOR.bg
  ctx.fillRect(0, 0, 1600, 900)

  const write = (text: string, x: number, y: number, font: string, color: string = COLOR.text, align: CanvasTextAlign = 'left') => {
    ctx.font = font
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.fillText(text, x, y)
    return ctx.measureText(text).width
  }
  const rule = (x: number, y: number, w: number) => {
    ctx.fillStyle = COLOR.line
    ctx.fillRect(x, y, w, 1)
  }
  /** The number of a piece of advice, the same sign beside the metric it is about. */
  const badge = (n: number, x: number, y: number, size: number) => {
    ctx.fillStyle = COLOR.text
    ctx.fillRect(x, y, size, size)
    write(String(n + 1), x + size / 2, y + size * 0.82, DIGITS(size * 0.9), COLOR.bg, 'center')
  }

  // Head
  for (const [role, sign] of [['ideal', -1], ['self', 1]] as const) {
    ctx.fillStyle = COLOR[role]
    ctx.beginPath()
    ctx.moveTo(LEFT + 14 + sign * 2, 26)
    ctx.lineTo(LEFT + 14 + sign * 2, 52)
    ctx.lineTo(LEFT + 14 + sign * 14, 52)
    ctx.fill()
  }
  const brand = write(BRAND, LEFT + 40, 51, DIGITS(34))
  write(r.sport.label, LEFT + 40 + brand + 18, 50, BOLD(18), COLOR.dim)
  write(r.date.toLocaleDateString('ja-JP', { dateStyle: 'long' }), TABLE - 44, 50, PLAIN(18), COLOR.dim, 'right')

  const fit = (text: string, width: number, font: string) => {
    ctx.font = font
    return shorten(ctx, text, width)
  }

  // The two pictures
  sides.forEach((s, n) => {
    const x = LEFT + n * (PANEL.w + PANEL.gap)
    const name = write(fit(s.name, PANEL.w - 70, BOLD(20)), x, PANEL.y - 12, BOLD(20), COLOR[s.role])
    // Beside a name it says whose picture this is, and that is worth more than the name of a file.
    write(fit(!n && s.name !== 'お手本' ? 'お手本' : s.clip.name, PANEL.w - name - 24, PLAIN(17)), x + name + 12, PANEL.y - 13, PLAIN(17), COLOR.dim)
    drawPanel(ctx, { x, y: PANEL.y, w: PANEL.w, h: PANEL.h }, s, frame(s), { picture: true, bones: true, tool: true, trace: true, joint: true, level: true, headLine: true }, r.sport, true)
  })
  const seam = LEFT + PANEL.w + PANEL.gap / 2, foot = PANEL.y + PANEL.h
  const phase = r.sport.phases.find(p => p.id === r.sport.anchor)!.label
  ctx.font = BOLD(17)
  const plate = ctx.measureText(phase).width + 28
  ctx.fillStyle = COLOR.bg
  ctx.fillRect(seam - plate / 2, foot - 32, plate, 32)
  write(phase, seam, foot - 9, BOLD(17), COLOR.text, 'center')

  // Overall match, on the same edge as the scores under it
  const points = write('点', RIGHT, 86, BOLD(20), COLOR.text, 'right')
  const digits = write(String(Math.round(r.match)), RIGHT - points - 6, 86, DIGITS(86), COLOR.text, 'right')
  const than = 'との一致度', room = RIGHT - points - digits - 30 - TABLE
  ctx.font = BOLD(24)
  write(fit(r.ideal.name, room - ctx.measureText(than).width, BOLD(24)) + than, TABLE, 86, BOLD(24))

  // Metrics
  const top = 140, step = (foot - top) / r.metrics.length
  const col = { ideal: TABLE + 274, self: TABLE + 376, diff: TABLE + 456, scale: TABLE + 486, end: RIGHT - 56 }
  write(fit(r.ideal.name, col.ideal - TABLE, BOLD(15)), col.ideal, top - 12, BOLD(15), COLOR.ideal, 'right')
  write('自分', col.self, top - 12, BOLD(15), COLOR.self, 'right')
  write('差', col.diff, top - 12, BOLD(15), COLOR.dim, 'right')
  write('点数', RIGHT, top - 12, BOLD(15), COLOR.dim, 'right')
  r.metrics.forEach((m, n) => {
    const y = Math.round(top + n * step), middle = Math.round(y + step / 2), base = middle + 10, { main } = m
    rule(TABLE, y, RIGHT - TABLE)
    const name = write(m.label, TABLE, middle - 4, BOLD(19))
    const rank = r.advice.findIndex(a => a.metric === m.id)
    if (rank >= 0) badge(rank, TABLE + name + 10, middle - 20, 18)
    write(main.label, TABLE, middle + 20, PLAIN(15), COLOR.dim)
    const value = (v: number, x: number, color: string) => {
      const unit = write(main.unit, x, base, BOLD(19), color, 'right')
      write(shown(main, v), x - unit - 2, base, DIGITS(30), color, 'right')
    }
    value(main.ideal, col.ideal, COLOR.ideal)
    value(main.self, col.self, COLOR.self)
    write(difference(main), col.diff, base, DIGITS(22), COLOR.dim, 'right')
    const at = (v: number) => col.scale + Math.min(1, Math.max(0, (v - m.range[0]) / (m.range[1] - m.range[0]))) * (col.end - col.scale)
    const [a, b] = [at(main.ideal), at(main.self)]
    ctx.fillStyle = COLOR.line
    ctx.fillRect(col.scale, middle - 1, col.end - col.scale, 2)
    ctx.fillStyle = COLOR.dim
    ctx.fillRect(Math.min(a, b), middle - 1, Math.abs(a - b), 2)
    ctx.fillStyle = COLOR.ideal
    ctx.fillRect(a - 2, middle - 14, 4, 13)
    ctx.fillStyle = COLOR.self
    ctx.fillRect(b - 2, middle + 1, 4, 13)
    write(String(m.score), RIGHT, base, DIGITS(30), COLOR.text, 'right')
  })

  write('長さの%は、身長を100とした割合です。お手本を上回っている指標は100点になります。', TABLE, foot + 24, PLAIN(15), COLOR.dim)

  // Advice
  write('改善ポイント', LEFT, 580, BOLD(20))
  const gap = 40, wide = (RIGHT - LEFT - gap * 2) / 3, left = (n: number) => LEFT + n * (wide + gap)
  const count = r.advice.length
  r.advice.forEach((a, n) => {
    let x = left(n), y = 664
    const paragraph = (text: string) => {
      ctx.font = PLAIN(16)
      for (const part of wrap(ctx, text, wide)) {
        write(part, x, y, PLAIN(16))
        y += 26
      }
    }
    rule(x, 598, wide)
    badge(n, x, 611, 26)
    write(a.title, x + 38, 632, BOLD(24))
    paragraph(a.gap)
    y += 10
    if (count === 1) {
      // A single piece of advice is told across the sheet instead of down one side of it.
      x = left(1)
      y = 632
      rule(x, 598, wide)
    }
    const tag = write('練習', x, y, PLAIN(16), COLOR.dim)
    write(a.drill.name, x + tag + 12, y, BOLD(16))
    y += 26
    paragraph(a.drill.how)
  })
  if (count === 0) {
    rule(LEFT, 598, RIGHT - LEFT)
    write('お手本と比べて、直すところはありません。', LEFT, 700, BOLD(44))
    write('どの指標も、お手本とほぼ同じか、お手本を上回っています。', LEFT, 744, PLAIN(20), COLOR.dim)
  } else if (count < 3) {
    rule(left(2), 598, wide)
    write('ほかの指標に、直すところはありません。', left(2), 632, PLAIN(18), COLOR.dim)
  }
}

function shorten(ctx: Ctx, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text
  const letters = [...text]
  while (ctx.measureText(letters.join('') + '…').width > width) letters.pop()
  return letters.join('') + '…'
}

/** Lines no wider than width. A number keeps its unit, and no line starts with a closing mark or a small letter. */
function wrap(ctx: Ctx, text: string, width: number): string[] {
  const lines = ['']
  for (const [part] of text.matchAll(/[「『（約]*(?:[\w.%°+−〜-]+[度秒回球歩倍分]?|.)[、。」』）！？…ーぁぃぅぇぉっゃゅょァィゥェォッャュョ]*/gu)) {
    const last = lines.length - 1
    if (lines[last] && ctx.measureText(lines[last] + part).width > width) lines.push(part)
    else lines[last] += part
  }
  // A last line of a few characters looks like a mistake, so narrower lines share the text.
  return lines.length > 1 && lines[lines.length - 1].length < 5 ? wrap(ctx, text, width * 0.95) : lines
}
