import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

test('the bundled typefaces hold every character the app shows', () => {
  const have = new Set(readFileSync('src/assets/fonts/glyphs.txt', 'utf8'))
  const sources = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts')).map(f => join('src', f)).concat('index.html')
  const missing = new Set(sources.flatMap(f => [...readFileSync(f, 'utf8')]).filter(c => c >= ' ' && !have.has(c)))
  assert.deepEqual([...missing], [], 'run tools/make_fonts.py')
})
