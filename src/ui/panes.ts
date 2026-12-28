import { inside } from '../core/sync.ts'
import { filmed, NAME, type Role } from '../pair.ts'
import type { Side, Sport } from '../types.ts'
import { el, icon, phaseLabel, press } from './dom.ts'

const CHOOSE = { ideal: ['見本動画を選ぶ', '（好きな選手）'], self: ['自分の動画を選ぶ', ''] }
const DROP = { ideal: '見本動画（好きな選手）にする', self: '自分の動画にする' }
const STEP = { model: '解析の準備をしています', search: '動きを探しています', pose: '骨格を読み取っています' }

interface Actions {
  onFiles(role: Role, files: File[]): void
  /** The name of the ideal: with every letter, and `done` once it is complete. */
  onName(name: string, done: boolean): void
  onFlip(role: Role): void
  /** Move this side's anchor by whole frames, or to the frame on screen with 'here', or back to the detected one with 'auto'. */
  onAnchor(role: Role, change: number | 'here' | 'auto'): void
  onRetake(role: Role): void
  onCancel(role: Role): void
}

/** The two pictures with everything that belongs to one of them: name, file, mirror, progress, hand-tuned anchor. */
export function createPanes(root: HTMLElement, sport: Sport, act: Actions) {
  const thisOne = () => `このコマを${phaseLabel(sport, sport.anchor)}に`
  const make = (role: Role) => {
    const [choose, extra] = CHOOSE[role]
    const canvas = el('canvas', { role: 'img', 'aria-label': `${NAME[role]}の映像` })
    const name = el('span', { className: 'file' })
    const who = el('input', {
      className: 'who', type: 'text', maxLength: 20, placeholder: '選手名を入力', autocomplete: 'off', enterKeyHint: 'done', hidden: true, 'aria-label': '見本の選手名',
      oninput: () => act.onName(who.value.trim(), false), onchange: () => act.onName(who.value.trim(), true),
      // Puts the keyboard of a phone away. The first Enter of a Japanese keyboard only ends the word, which Safari tells by nothing but this number.
      onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) who.blur() },
    })
    const when = el('output', { className: 'when num' })
    const input = el('input', { type: 'file', accept: 'video/*,.mp4,.mov,.webm,.m4v', hidden: true })
    const flip = el('button', { type: 'button', title: '左右を反転する', onclick: () => act.onFlip(role) }, icon('flip'), '反転')
    const [earlier, later, here] = ([['−1コマ', -1], ['＋1コマ', 1], [thisOne(), 'here']] as const)
      .map(([label, by]) => el('button', { type: 'button', 'aria-describedby': `why-${role}`, onclick: () => act.onAnchor(role, by) }, label))
    const why = el('p', { className: 'why', id: `why-${role}` })
    const auto = el('button', { type: 'button', onclick: () => act.onAnchor(role, 'auto') })
    const retake = el('button', { type: 'button', className: 'retake', onclick: () => act.onRetake(role) }, '場所と速さを選び直す')
    const step = el('p')
    const share = el('progress', { max: 1 })
    const busy = el('div', { className: 'busy', hidden: true, role: 'status' }, step, share, el('p', { className: 'fine' }, '動画はこの端末の中だけで解析します'), el('button', { type: 'button', className: 'plain', onclick: () => act.onCancel(role) }, 'やめる'))
    const reason = el('p')
    const failed = el('div', { className: 'busy', hidden: true, role: 'alert' }, reason,
      el('div', { className: 'row' }, el('button', { type: 'button', className: 'primary', onclick: () => input.click() }, '別の動画を選ぶ'), el('button', { type: 'button', className: 'plain', onclick: () => (failed.hidden = true) }, '閉じる')))
    const node = el('figure', { className: `pane ${role}` },
      canvas,
      el('figcaption', {}, el('b', {}, NAME[role]), name, who),
      el('div', { className: 'tools' }, flip, el('button', { type: 'button', className: 'choose', onclick: () => input.click() }, icon('add'), el('span', {}, choose, extra && el('small', {}, extra)))),
      el('p', { className: 'hint' }, 'ここに動画を落としてもOK'),
      when,
      el('div', { className: 'tune' }, why, earlier, later, here, auto, retake),
      busy, failed, el('p', { className: 'target', 'aria-hidden': 'true' }, DROP[role]), input)

    input.onchange = () => {
      act.onFiles(role, [...input.files!])
      input.value = ''
    }
    node.ondragover = e => {
      e.preventDefault()
      node.classList.add('drop')
    }
    node.ondragleave = e => {
      if (!node.contains(e.relatedTarget as Node)) node.classList.remove('drop')
    }
    node.ondrop = e => {
      e.preventDefault()
      node.classList.remove('drop')
      act.onFiles(role, [...e.dataTransfer!.files])
    }
    return { node, canvas, name, who, when, flip, earlier, later, here, why, auto, step, share, busy, failed, reason }
  }
  const panes = { ideal: make('ideal'), self: make('self') }
  const both = el('canvas', { role: 'img', 'aria-label': 'お手本と自分を重ねた映像' })
  const notice = el('p', { className: 'notice', role: 'status' })
  root.append(notice, panes.ideal.node, panes.self.node, el('figure', { className: 'pane both' }, both))
  // While a file is over the page both pictures say what it would become. Dropped beside them it must not make the browser leave the page.
  const drag = (on: boolean) => document.body.classList.toggle('dragging', on)
  addEventListener('dragover', e => {
    e.preventDefault()
    drag(e.dataTransfer!.types.includes('Files'))
  })
  addEventListener('dragleave', e => { if (!e.relatedTarget) drag(false) })
  addEventListener('drop', e => {
    e.preventDefault()
    drag(false)
  })

  /** The side the notice above the pictures is about: for five seconds, or until its picture is another one. */
  let told: Side | null = null, timer = 0
  function tell(side: Side | null) {
    told = side
    clearTimeout(timer)
    notice.textContent = side && `${side.name}は体の向きが逆だったので、左右を反転しました`
    if (side) timer = window.setTimeout(tell, 5000, null)
  }

  return {
    use(next: Sport) {
      sport = next
      for (const p of [panes.ideal, panes.self]) p.here.textContent = thisOne()
      tell(null)
    },
    canvases: { ideal: panes.ideal.canvas, self: panes.self.canvas, both },
    /** turned: it was mirrored just now without being asked. */
    show(side: Side, turned: boolean) {
      const p = panes[side.role]
      if (turned) tell(side)
      else if (told?.role === side.role && (told.clip !== side.clip || told.flip !== side.flip)) tell(null)
      const own = filmed(side), named = own && side.role === 'ideal'
      p.name.textContent = p.name.title = p.who.title = side.clip.name
      p.name.hidden = named
      p.who.hidden = !named
      p.who.value = side.name === NAME[side.role] ? '' : side.name
      p.node.classList.toggle('own', own)
      press(p.flip, side.flip)
      const at = side.analysis.phases[sport.anchor], moved = at - side.analysis.auto
      p.earlier.disabled = !inside(side.track, at - 1)
      p.later.disabled = !inside(side.track, at + 1)
      // It keeps its place, so that the picture does not jump when it appears.
      p.auto.style.visibility = moved ? 'visible' : 'hidden'
      p.auto.textContent = `自動に戻す（${moved < 0 ? '−' : '＋'}${Math.abs(moved)}コマ）`
    },
    /** The frame on show: its time, and whether it can be the anchor. */
    frame(role: Role, when: string, free: boolean) {
      const p = panes[role]
      p.when.value = when
      p.here.disabled = !free
      p.why.textContent = [p.earlier, p.later, p.here].some(b => b.disabled) ? '最初と最後のコマは選べません' : ''
    },
    progress(role: Role, share: number | null, step?: keyof typeof STEP | 'wait') {
      const p = panes[role]
      p.busy.hidden = share === null
      p.failed.hidden = true
      if (share === null) return
      p.step.textContent = !step || step === 'wait' ? 'もう1本の解析が終わるのを待っています' : STEP[step]
      p.share.value = share
    },
    fail(role: Role, message: string) {
      panes[role].busy.hidden = true
      panes[role].reason.textContent = message
      panes[role].failed.hidden = false
    },
  }
}
