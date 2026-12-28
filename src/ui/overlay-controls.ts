import type { Sport } from '../types.ts'
import type { Layers, OverlayOptions } from '../view/overlay.ts'
import { el } from './dom.ts'

export function layerControls(options: OverlayOptions, sport: Sport, onChange: () => void): HTMLElement[] {
  const { tool, joint } = sport
  const layers: [keyof Layers, string | undefined][] = [['picture', '映像'], ['bones', '骨格'], ['tool', tool?.label], ['trace', sport.traceLabel], ['joint', joint?.label], ['level', joint?.level.label], ['headLine', '頭の基準線']]
  return layers.filter(([, label]) => label).map(([key, label]) => {
    const box = el('input', { type: 'checkbox', checked: !!options.layers[key], onchange: () => { options.layers[key] = box.checked; onChange() } })
    return el('label', {}, box, label!)
  })
}

/** Under the overlay: whose picture is stronger, and the small shifts for footage where the automatic fit is off. */
export function overlayControls(options: OverlayOptions, onChange: () => void): HTMLElement {
  const slider = (label: string, key: 'mix' | 'dx' | 'dy' | 'zoom', min: number, max: number, step: number) => {
    const input = el('input', { type: 'range', min, max, step, 'aria-label': label, oninput: () => { options[key] = Number(input.value); onChange() } })
    input.value = String(options[key])
    return input
  }
  const mix = slider('お手本と自分の濃さ', 'mix', 0, 1, 0.01)
  const shifts = [slider('横の位置', 'dx', -20, 20, 0.2), slider('縦の位置', 'dy', -20, 20, 0.2), slider('大きさ', 'zoom', 0.8, 1.25, 0.005)]
  const start = shifts.map(s => s.value)
  const reset = el('button', {
    type: 'button', className: 'plain', onclick: () => {
      shifts.forEach((s, i) => { s.value = start[i]; s.dispatchEvent(new Event('input')) })
    },
  }, '元に戻す')
  const shift = el('div', { className: 'shift', popover: 'auto' }, ...['横', '縦', '大きさ'].map((label, i) => el('label', {}, label, shifts[i])), reset)
  return el('div', { className: 'blend' },
    el('div', { className: 'mix' }, el('b', { className: 'ideal' }, 'お手本'), mix, el('b', { className: 'self' }, '自分')),
    el('button', { type: 'button', className: 'quiet', popoverTargetElement: shift }, '位置を合わせる'),
    shift,
  )
}
