import type { FileClip } from '../media/video.ts'
import type { Side, Sport } from '../types.ts'
import { el, icon, phaseLabel, press } from './dom.ts'

type Role = Side['role']
const NAME = { ideal: 'お手本', self: '自分' }
const STEP = { model: '解析の準備をしています', search: '動きを探しています', pose: '骨格を読み取っています' }

interface Actions {
  onFiles(role: Role, files: File[]): void
  onFlip(role: Role): void
  /** Move this side's anchor by whole frames, or to the frame on screen with 'here', or back to the detected one with 'auto'. */
  onAnchor(role: Role, change: number | 'here' | 'auto'): void
  onRetake(role: Role): void
  onCancel(role: Role): void
}

/** The two pictures with everything that belongs to one of them: name, file, mirror, progress, hand-tuned anchor. */
export function createPanes(root: HTMLElement, sport: Sport, act: Actions) {
  const make = (role: Role) => {
    const canvas = el('canvas', { role: 'img', 'aria-label': `${NAME[role]}の映像` })
    const name = el('span', { className: 'file' })
    const notice = el('p', { className: 'notice', role: 'status' })
    const when = el('output', { className: 'when num' })
    const input = el('input', { type: 'file', accept: 'video/*,.mp4,.mov,.webm,.m4v', hidden: true })
    const flip = el('button', { type: 'button', title: '左右を反転する', onclick: () => act.onFlip(role) }, icon('flip'), '反転')
    const auto = el('button', { type: 'button', onclick: () => act.onAnchor(role, 'auto') })
    const retake = el('button', { type: 'button', hidden: true, onclick: () => act.onRetake(role) }, '場所と速さを選び直す')
    const step = el('p')
    const share = el('progress', { max: 1 })
    const busy = el('div', { className: 'busy', hidden: true, role: 'status' }, step, share, el('p', { className: 'fine' }, '動画はこの端末の中だけで解析します'), el('button', { type: 'button', className: 'plain', onclick: () => act.onCancel(role) }, 'やめる'))
    const reason = el('p')
    const failed = el('div', { className: 'busy', hidden: true, role: 'alert' }, reason,
      el('div', { className: 'row' }, el('button', { type: 'button', className: 'primary', onclick: () => input.click() }, '別の動画を選ぶ'), el('button', { type: 'button', className: 'plain', onclick: () => (failed.hidden = true) }, '閉じる')))
    const node = el('figure', { className: `pane ${role}` },
      canvas,
      el('figcaption', {}, el('b', {}, NAME[role]), name, notice),
      el('div', { className: 'tools' }, flip, el('button', { type: 'button', className: role === 'self' ? 'primary' : '', onclick: () => input.click() }, '動画を選ぶ')),
      when,
      el('div', { className: 'tune' },
        el('button', { type: 'button', onclick: () => act.onAnchor(role, -1) }, '−1コマ'),
        el('button', { type: 'button', onclick: () => act.onAnchor(role, 1) }, '＋1コマ'),
        el('button', { type: 'button', onclick: () => act.onAnchor(role, 'here') }, `このコマを${phaseLabel(sport, sport.anchor)}に`),
        auto, retake),
      busy, failed, input)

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
    return { node, canvas, name, notice, when, flip, auto, retake, step, share, busy, failed, reason }
  }
  const panes = { ideal: make('ideal'), self: make('self') }
  const both = el('canvas', { role: 'img', 'aria-label': 'お手本と自分を重ねた映像' })
  const over = el('p', { className: 'notice', role: 'status' })
  root.append(panes.ideal.node, panes.self.node, el('figure', { className: 'pane both' }, both, over))
  // A file dropped beside a pane must not make the browser leave the page.
  addEventListener('dragover', e => e.preventDefault())
  addEventListener('drop', e => e.preventDefault())

  /** The side that says it was mirrored: for five seconds, or until its picture is another one. */
  let told: Side | null = null, timer = 0
  function tell(side: Side | null) {
    told = side
    clearTimeout(timer)
    for (const p of [panes.ideal.notice, panes.self.notice, over]) p.textContent = ''
    if (!side) return
    panes[side.role].notice.textContent = over.textContent = '体の向きが逆だったので、左右を反転しました'
    timer = window.setTimeout(tell, 5000, null)
  }

  return {
    canvases: { ideal: panes.ideal.canvas, self: panes.self.canvas, both },
    /** turned: it was mirrored just now without being asked. */
    show(side: Side, turned: boolean) {
      const p = panes[side.role]
      if (turned) tell(side)
      else if (told?.role === side.role && (told.clip !== side.clip || told.flip !== side.flip)) tell(null)
      p.name.textContent = p.name.title = side.clip.name
      press(p.flip, side.flip)
      p.retake.hidden = !(side.clip as Partial<FileClip>).file
      const moved = side.analysis.phases[sport.anchor] - side.analysis.auto
      // It keeps its place, so that the picture does not jump when it appears.
      p.auto.style.visibility = moved ? 'visible' : 'hidden'
      p.auto.textContent = `自動に戻す（${moved < 0 ? '−' : '＋'}${Math.abs(moved)}コマ）`
    },
    when: (role: Role, text: string) => (panes[role].when.value = text),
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
