import { athlete, STUFFS } from '../../../core/figure/athlete.ts'
import type { Axes } from '../../../core/figure/motion.ts'
import { hoop, loft } from '../../../core/figure/solid.ts'
import type { Solid, Stuff } from '../../../core/figure/solid.ts'
import { add, cross, mul } from '../../../core/figure/vec.ts'
import { pose } from './swing.ts'
import type { Style } from './swing.ts'

const NAMES = [...STUFFS, 'wood', 'tape'] as const
const matt = (color: string, shine = 0.05, tight = 12): Stuff => ({ color, shine, tight })
const SAME = { glove: matt('#39434e', 0.12, 20), skin: matt('#b98f78', 0.1, 18), sole: matt('#20262d'), belt: matt('#2b333c'), shoe: matt('#39434e', 0.15, 24), wood: matt('#c8a374', 0.3, 40), tape: matt('#242b33', 0.08) }
const kit = (own: Omit<Record<(typeof NAMES)[number], Stuff>, keyof typeof SAME>): Stuff[] => { const all = { ...SAME, ...own }; return NAMES.map(name => all[name]) }

/** Plain clothes without a name, a number or a sign. Teal is the ideal, orange the athlete, as everywhere on the page. */
export const KIT = {
  ideal: kit({ shirt: matt('#dfe4e8'), trousers: matt('#d3d9de'), sleeve: matt('#343e49'), helmet: matt('#2f3943', 0.35, 40), trim: matt('#14a897') }),
  self: kit({ shirt: matt('#7d8894'), trousers: matt('#a9b2ba'), sleeve: matt('#3b454f'), helmet: matt('#434e5a', 0.35, 40), trim: matt('#f0752a') }),
}

/** Metres from the knob, radius. */
const HANDLE = [[0, 0.018], [0.003, 0.0235], [0.011, 0.0255], [0.019, 0.0225], [0.03, 0.0155], [0.045, 0.0136], [0.15, 0.0134], [0.27, 0.0142]]
const BARREL = [[0.268, 0.0126], [0.34, 0.0138], [0.42, 0.017], [0.5, 0.0222], [0.58, 0.0282], [0.65, 0.0318], [0.72, 0.0332], [0.78, 0.0328], [0.81, 0.0306], [0.827, 0.0262], [0.836, 0.019], [0.84, 0.009]]

/** The batter and the bat at time t, all in metres. */
export function batter(style: Style, t: number, size: number): Solid[] {
  const p = pose(style, t, size), hands = p.knuckles.map((front): Axes => ({ side: cross(p.bat, front), up: p.bat, front })) as [Axes, Axes]
  const rod = (rows: number[][], stuff: number) => loft(rows.map(([at, r]) => hoop(add(p.knob, mul(p.bat, at)), p.bat, hands[0].front, r)), 20, stuff)
  return [athlete(p, size, hands), rod(BARREL, NAMES.indexOf('wood')), rod(HANDLE, NAMES.indexOf('tape'))]
}
