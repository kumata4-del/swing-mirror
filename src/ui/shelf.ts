import { shoulders } from '../core/landmarks.ts'
import type { Model } from '../media/library.ts'
import type { Side, Sport } from '../types.ts'
import { place } from '../view/body.ts'
import { drawPanel, stand } from '../view/panel.ts'
import { $, el, icon, press } from './dom.ts'

/** What can be used, in one line: a phone has room for less. */
const tips = () => ['端末のMP4・MOV・画面収録なら', el('span', { className: 'wide' }, 'そのまま解析'), el('span', { className: 'slim' }, 'OK'), '、外部送信ゼロ（YouTube', el('span', { className: 'wide' }, 'などのURL'), 'は不可）']

interface Actions {
  /** The ideal with that id, or the built-in one. */
  onPick(id: number | null): void
  onSave(): void
  onRemove(model: Model): void
}

/** Where the ideals wait that a person keeps, with the button that keeps the present one, and one line about what can be used. */
export function createShelf(act: Actions) {
  const root = $('shelf'), tip = $('tip')
  const save = el('button', { type: 'button', className: 'keep', onclick: act.onSave }, 'この見本を端末に保存（マイ見本）')
  const chip = (id: number | null, ...content: (Node | string)[]) => el('button', { type: 'button', className: 'pick', onclick: () => act.onPick(id) }, ...content)
  const own = chip(null, '内蔵のお手本')
  let entries = new Map<number, ReturnType<typeof entry>>()
  let kept: Model[] | undefined, last: number | null | undefined = null, said: string | null | undefined

  /** Its elements stay as long as it is kept: the press that ends a change of its name may be on one of them. */
  function entry(model: Model) {
    const face = el('img', { alt: '', width: 32, height: 32 }), name = el('span')
    const pick = chip(model.id, face, name), drop = el('button', { type: 'button', className: 'drop-it', title: '削除', onclick: () => act.onRemove(model) }, icon('close'))
    return {
      pick,
      node: el('div', { className: 'model' }, pick, drop),
      set(now: Model) {
        model = now
        face.src = now.face
        name.textContent = now.name || '名前なし'
        drop.setAttribute('aria-label', `${name.textContent}を削除`)
      },
    }
  }

  function say(text: string | null, bad = false) {
    tip.classList.toggle('bad', bad)
    // A screen reader says it again whenever it is written.
    if (text === said) return
    said = text
    tip.replaceChildren(...(text === null ? tips() : [text]))
  }
  say(null)

  return {
    say,
    /** All that are kept, and which one is on show: null for the built-in one, undefined for one that could be kept as well. */
    show(models: Model[], now: number | null | undefined) {
      if (models !== kept) {
        kept = models
        const before = entries
        entries = new Map(models.map(m => [m.id, before.get(m.id) ?? entry(m)]))
        for (const m of models) entries.get(m.id)!.set(m)
        const nodes = [save, own, ...[...entries.values()].map(e => e.node)]
        if (nodes.length !== root.children.length || nodes.some((n, i) => n !== root.children[i])) root.replaceChildren(...nodes)
      }
      root.hidden = !models.length && now === null
      save.hidden = now !== undefined
      press(own, now === null)
      for (const [id, { pick }] of entries) press(pick, id === now)
      if (now === last) return
      last = now
      // Into view within the row. scrollIntoView would move the page as well.
      const chosen = now === undefined ? save : now === null ? own : entries.get(now)?.node ?? own
      const [a, b] = [chosen, root].map(e => e.getBoundingClientRect()), edge = 24
      root.scrollLeft += Math.max(0, a.right + edge - b.right) || Math.min(0, a.left - edge - b.left)
    },
    saving: (on: boolean) => (save.disabled = on),
  }
}

/** The upper body at the anchor, small and square. */
export async function portrait(side: Side, sport: Sport): Promise<string> {
  const at = side.analysis.phases[sport.anchor], canvas = el('canvas', { width: 96, height: 96 }), ctx = canvas.getContext('2d')!
  await side.clip.load(at)
  // Of a panel 240 high the 80 points around the chest, wherever it is by then.
  const box = { x: 0, y: 0, w: 220, h: 240 }, chest = place(stand(box, side, at, sport), shoulders(side.track.frames[at]))
  ctx.scale(1.2, 1.2)
  drawPanel(ctx, { ...box, x: 40 - chest.x, y: 36 - chest.y }, side, at, { picture: true, bones: false, tool: false, trace: false, headLine: false }, sport, true)
  return canvas.toDataURL('image/jpeg', 0.8)
}
