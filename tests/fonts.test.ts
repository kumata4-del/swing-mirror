import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { brotliDecompressSync } from 'node:zlib'
import { BRAND } from '../src/brand.ts'

test('the bundled typefaces hold every character the app shows', () => {
  const have = new Set(readFileSync('src/assets/fonts/glyphs.txt', 'utf8'))
  const sources = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts')).map(f => join('src', f)).concat('index.html')
  // The browser writes the date on the report.
  const date = new Date(2026, 11, 27).toLocaleDateString('ja-JP', { dateStyle: 'long' })
  assert.equal(date, '2026年12月27日')
  const missing = new Set([...sources.map(f => readFileSync(f, 'utf8')), date].flatMap(text => [...text]).filter(c => c >= ' ' && !have.has(c)))
  assert.deepEqual([...missing], [], 'run tools/make_fonts.py')
})

test('they go by the name of the app, because their licence keeps their own for the whole ones', () => {
  for (const name of ['jp-400', 'jp-700', 'num-600']) {
    const file = readFileSync(`src/assets/fonts/${name}.woff2`)
    let at = 48
    const number = () => { while (file[at++] & 128); }
    // The list of tables: a known or a written tag, the length, and once more the length of those that are stored in another way.
    for (let left = file.readUInt16BE(12); left; left--) {
      const flags = file[at++], tag = flags & 63, outlines = tag === 10 || tag === 11
      if (tag === 63) at += 4
      number()
      if (flags >> 6 !== (outlines ? 3 : 0)) number()
    }
    const all = brotliDecompressSync(file.subarray(at, at + file.readUInt32BE(20)))
    const named = (name: string) => [Buffer.from(name), Buffer.from(name, 'utf16le').swap16()].some(bytes => all.includes(bytes))
    assert.ok(named(BRAND) && !named('SwingMirror'), name)
  }
})
