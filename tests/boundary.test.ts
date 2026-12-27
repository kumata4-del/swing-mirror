import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const files = (dir: string) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts')).map(f => join(dir, f))

test('the shared parts do not know which sport they serve', () => {
  for (const file of ['core', 'media', 'view', 'ui'].flatMap(d => files(join('src', d))).concat('src/types.ts', 'src/pair.ts', 'src/main.ts')) {
    const code = readFileSync(file, 'utf8')
    assert.doesNotMatch(code, /from '[^']*sports\/(batting|pitching)/, file)
    assert.doesNotMatch(code, /phases\.(stance|load|stride|contact|follow)|'(stance|load|stride|contact|follow)'/, `${file} names a batting phase`)
    assert.doesNotMatch(code, /phases\.(set|lift|land|cock|release)|'(set|lift|land|cock|release)'/, `${file} names a pitching phase`)
    assert.doesNotMatch(code, /打|スイング|グリップ|バット|インパクト/, `${file} speaks of batting`)
    assert.doesNotMatch(code, /投|ピッチ|リリース|肘|手首|グラブ/, `${file} speaks of pitching`)
  }
})

test('a sport only uses the shared core and its own folder', () => {
  for (const sport of ['batting', 'pitching']) for (const file of files(`src/sports/${sport}`)) {
    for (const [, from] of readFileSync(file, 'utf8').matchAll(/from '(\.[^']+)'/g)) {
      const path = join(file, '..', from).replaceAll('\\', '/')
      assert.match(path, new RegExp(`^src/(core/|sports/${sport}/|types\\.ts|theme\\.ts)`), `${file} reads ${path}`)
    }
  }
})

test('nothing that ships can report to another site', { skip: !existsSync('docs/index.html') }, () => {
  const html = readFileSync('docs/index.html', 'utf8')
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)?.[1] ?? ''
  assert.match(csp, /default-src 'none'/)
  assert.doesNotMatch(csp, /https?:|\*/)
  for (const f of readdirSync('docs', { recursive: true, encoding: 'utf8' }).filter(f => /\.(js|css|html)$/.test(f))) {
    assert.doesNotMatch(readFileSync(join('docs', f), 'utf8'), /odml\.pa\.googleapis|google-analytics|gstatic\.com\/mediapipe|cdn\.jsdelivr|unpkg\.com/, f)
  }
})

test('the pose library stays at the last version without usage reports', () => {
  assert.equal(JSON.parse(readFileSync('package.json', 'utf8')).dependencies['@mediapipe/tasks-vision'], '0.10.35')
  assert.equal(JSON.parse(readFileSync('node_modules/@mediapipe/tasks-vision/package.json', 'utf8')).version, '0.10.35')
  assert.deepEqual(readFileSync('public/mediapipe/vision_wasm_internal.wasm'), readFileSync('node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm'))
})
