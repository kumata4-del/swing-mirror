import type { FileClip } from '../media/video.ts'
import { el } from './dom.ts'

/** Opens a modal that cleans up after itself, however it is closed. */
function modal(label: string, content: HTMLElement[], onClose: () => void): HTMLDialogElement {
  document.querySelector('dialog')?.close()
  const dialog = el('dialog', { 'aria-label': label }, ...content)
  dialog.onclose = () => {
    dialog.remove()
    onClose()
  }
  // Braces, because a handler that returns false cancels the click, and with it the download.
  dialog.onclick = e => {
    const { left, right, top, bottom } = dialog.getBoundingClientRect()
    if (e.target === dialog && (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom)) dialog.close()
  }
  document.body.append(dialog)
  dialog.showModal()
  return dialog
}

/** The finished sheet, to look at before saving it. */
export function reportDialog(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const file = new File([blob], name, { type: blob.type })
  const share = matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })
  const dialog = modal('レポート', [
    el('img', { src: url, alt: 'お手本と自分の比較、6つの指標、改善ポイントをまとめたレポート', width: 1600, height: 900 }),
    el('div', { className: 'row' },
      el('a', { className: 'button primary', href: url, download: name }, 'PNGを保存'),
      share && el('button', { type: 'button', className: 'plain', onclick: () => navigator.share({ files: [file] }).catch(() => {}) }, '共有'),
      el('button', { type: 'button', className: 'plain', onclick: () => dialog.close() }, '閉じる')),
  ], () => URL.revokeObjectURL(url))
}

/** Asks once before a kept ideal is gone for good. */
export function removeDialog(name: string, onRemove: () => void): void {
  const dialog = modal('見本の削除', [
    el('p', {}, `${name}をマイ見本から削除しますか？ 端末に保存した動画も消えます。`),
    el('div', { className: 'row' },
      el('button', { type: 'button', className: 'primary', onclick: () => { onRemove(); dialog.close() } }, '削除する'),
      el('button', { type: 'button', className: 'plain', onclick: () => dialog.close() }, 'やめる')),
  ], () => {})
}

/** For footage with several swings, or where the wrong moment was found. Slow motion is corrected here too. */
export function retakeDialog(clip: FileClip, moment: string, onTake: (at: number, slow: number | undefined) => void): void {
  const url = URL.createObjectURL(clip.file)
  const video = el('video', { src: url, controls: true, muted: true, playsInline: true, preload: 'auto' })
  video.onloadedmetadata = () => (video.currentTime = clip.at)
  const slow = el('select', {}, ...[[1, '等速'], [2, '2倍スロー'], [4, '4倍スロー'], [8, '8倍スロー']].map(([value, label]) => el('option', { value }, String(label))))
  slow.value = String(clip.slow)
  const dialog = modal('解析する場所', [
    el('p', {}, `${moment}の近くで止めて、「ここを解析」を押してください。`),
    video,
    el('label', { className: 'row' }, '動画の速さ', slow),
    el('div', { className: 'row' },
      el('button', { type: 'button', className: 'primary', onclick: () => { onTake(video.currentTime, Number(slow.value)); dialog.close() } }, 'ここを解析'),
      el('button', { type: 'button', className: 'plain', onclick: () => dialog.close() }, '閉じる')),
  ], () => URL.revokeObjectURL(url))
}
