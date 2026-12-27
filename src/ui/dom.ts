import type { Sport } from '../types.ts'

type Child = Node | string | null | undefined | false

/** Names with a dash become attributes, everything else is a property. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (key.includes('-')) node.setAttribute(key, String(value))
    else (node as unknown as Record<string, unknown>)[key] = value
  }
  node.append(...children.filter(c => c != null && c !== false) as (Node | string)[])
  return node
}

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

const SVG = 'http://www.w3.org/2000/svg'

export function icon(name: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg')
  const use = document.createElementNS(SVG, 'use')
  use.setAttribute('href', `#i-${name}`)
  svg.append(use)
  return svg
}

export const press = (button: Element, on: boolean) => button.setAttribute('aria-pressed', String(on))

export const phaseLabel = (sport: Sport, id: string) => [...sport.phases, sport.end].find(p => p?.id === id)!.label

/** Seconds around the anchor, always the same width: −0.32, 0.00, +0.40. */
export function signed(value: number, digits = 2): string {
  const text = Math.abs(value).toFixed(digits)
  return Number(text) === 0 ? text : (value < 0 ? '−' : '+') + text
}
