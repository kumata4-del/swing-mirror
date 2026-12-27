import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadImage } from '@napi-rs/canvas'
import { BRAND, PAGES, SITE } from '../src/brand.ts'
import { sports } from '../src/sports/index.ts'

const skip = !existsSync('docs/sw.js') && 'run the build first'
const sent = (name: string) => readFileSync(join('docs', name), 'utf8')

test('every sport has a page of its own, and the first one is the front page', () => {
  assert.deepEqual(PAGES.map(p => p.sport), sports.map(s => s.id))
  assert.equal(PAGES[0].file, 'index.html')
})

test('the name of the app stands in one place only', () => {
  const sources = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(f => /\.(ts|css)$/.test(f)).map(f => join('src', f)).concat('index.html', 'vite.config.ts', join('tools', 'make_cards.ts'), join('tests', 'browser.py'))
  assert.deepEqual(sources.filter(f => readFileSync(f, 'utf8').includes(BRAND)), [join('src', 'brand.ts')])
})

test('a page says what it is about, shows its own card and opens its own sport', { skip }, async () => {
  const front = sent('index.html')
  assert.doesNotMatch(front, /\{\{|data-sport/)
  for (const { sport, file, card, title, about } of PAGES) {
    const html = sent(file), said = (name: string) => html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)">`))?.[1]
    assert.equal(html.match(/<title>(.*?)<\/title>/)?.[1], title)
    assert.deepEqual(['description', 'og:site_name', 'og:title', 'og:description', 'og:url', 'og:image', 'twitter:card'].map(said), [about, BRAND, title, about, SITE + file.replace('index.html', ''), SITE + card, 'summary_large_image'])
    const { width, height } = await loadImage(join('docs', card))
    assert.deepEqual([width, height], [1200, 630])
    if (file !== 'index.html') assert.match(html, new RegExp(`<html lang="ja" data-sport="${sport}">`))
    // Everything else is the same page, with the same files and the same protection.
    const rest = (page: string) => page.slice(page.indexOf('<body')) + page.match(/Content-Security-Policy" content="[^"]*"/)![0] + [...page.matchAll(/(?:src|href)="[^"]*"/g)]
    assert.equal(rest(html), rest(front))
  }
})
