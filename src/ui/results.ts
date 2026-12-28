import { difference, match, shown } from '../core/score.ts'
import type { FileClip } from '../media/video.ts'
import type { Advice, Metric, Reading, Side, Sport } from '../types.ts'
import { el, phaseLabel } from './dom.ts'

type Sides = Record<Side['role'], Side>

function row(m: Metric, { ideal, self }: Sides, onJump: (phase: string) => void): HTMLElement {
  const { main } = m
  const at = (v: number) => ((v - m.range[0]) / (m.range[1] - m.range[0])) * 100
  const [a, b] = [at(main.ideal), at(main.self)]
  const mark = (side: string, left: number) => el('i', { className: side, style: `left:${left}%` })
  // Colour alone says whose number is whose, so the button is read out with names.
  const spoken = (r: Reading) => `${r.label} ${ideal.name}${shown(r, r.ideal)}${r.unit} ${self.name}${shown(r, r.self)}${r.unit}`
  return el('li', {},
    el('button', { type: 'button', 'aria-label': [m.label, `${m.score}点`, ...[main, ...m.parts].map(spoken)].join(' '), onclick: () => onJump(m.phase) },
      el('span', { className: 'name' }, m.label, ' ', el('small', {}, main.label)),
      el('span', { className: 'score num' }, String(m.score), el('small', {}, '点')),
      el('span', { className: 'num ideal' }, shown(main, main.ideal), el('small', {}, main.unit)),
      el('span', { className: 'scale', 'aria-hidden': 'true' }, el('i', { className: 'span', style: `left:${Math.min(a, b)}%;width:${Math.abs(a - b)}%` }), mark('ideal', a), mark('self', b)),
      el('span', { className: 'num self' }, shown(main, main.self), el('small', {}, main.unit)),
      el('span', { className: 'num diff' }, difference(main)),
      el('span', { className: 'parts' }, ...m.parts.map(p => el('span', {}, p.label, ' ', el('b', { className: 'num ideal' }, shown(p, p.ideal)), ' ', el('b', { className: 'num self' }, shown(p, p.self)), ' ', p.unit))),
    ),
  )
}

function card(a: Advice, rank: number, sport: Sport, onJump: (phase: string) => void): HTMLElement {
  return el('li', {},
    el('span', { className: 'rank num' }, String(rank)),
    el('h3', {}, a.title),
    el('p', {}, a.gap),
    el('dl', {},
      el('dt', {}, '影響'), el('dd', {}, a.why),
      el('dt', {}, '意識'), el('dd', {}, a.cue),
      el('dt', {}, '練習'), el('dd', {}, el('b', {}, a.drill.name), a.drill.how),
    ),
    el('button', { type: 'button', className: 'plain', onclick: () => onJump(a.phase) }, `${phaseLabel(sport, a.phase)}で見比べる`),
  )
}

export function renderResults(root: HTMLElement, sport: Sport, sides: Sides, metrics: Metric[], advice: Advice[], onJump: (phase: string) => void, onReport: () => void): void {
  const notes = (['ideal', 'self'] as const).flatMap(role => {
    const { slow = 1 } = sides[role].clip as Partial<FileClip>
    const all = [slow > 1 && `${slow}倍スローの動画として解析しました。違うときは、「ずれを直す」の「場所と速さを選び直す」で直せます。`, ...sides[role].analysis.notes]
    return all.map(n => n && el('li', {}, el('b', { className: role }, sides[role].name), n))
  }).filter(Boolean)
  const depth = metrics.filter(m => m.depth).map(m => m.label)
  root.replaceChildren(
    el('div', { className: 'total' },
      el('h2', {}, `${sides.ideal.name}との`, el('wbr'), '一致度'),
      el('p', { className: 'num' }, String(match(metrics)), el('small', {}, '点')),
      el('button', { type: 'button', className: 'plain', onclick: onReport }, 'レポートを保存'),
    ),
    ...(notes.length ? [el('ul', { className: 'notes' }, ...notes)] : []),
    el('h2', {}, '改善ポイント'),
    advice.length ? el('ol', { className: 'advice' }, ...advice.map((a, i) => card(a, i + 1, sport, onJump))) : '',
    advice.length < 3 ? el('p', { className: 'fine' }, advice.length ? 'ほかの指標に、直すところはありません。' : 'お手本と比べて、直すところはありません。') : '',
    el('h2', {}, `${metrics.length}つの指標`),
    el('p', { className: 'legend', 'aria-hidden': 'true' }, el('span', { className: 'ideal' }, sides.ideal.name), el('span', { className: 'self' }, sides.self.name), el('span', {}, '差')),
    el('ul', { className: 'metrics' }, ...metrics.map(m => row(m, sides, onJump))),
    el('p', { className: 'fine' }, `長さの%は、身長を100とした割合です。お手本を上回っている指標は100点になります。${depth.length ? `${depth.join('、')}は、1台のカメラから奥行きを推定するため、ほかより誤差が大きくなります。` : ''}`),
  )
}
