import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { build } from 'vite'

const skip = !existsSync('docs/sw.js') && 'run the build first'
const worker = skip ? '' : readFileSync('docs/sw.js', 'utf8')
const sent = (name: string) => readFileSync(join('docs', name === './' ? 'index.html' : name))
const files = (folder: string) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => join(f.parentPath, f.name).replaceAll('\\', '/').slice(folder.length + 1)).sort()

test('docs/ is what the present source builds to', { skip }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'site-'))
  try {
    await build({ logLevel: 'silent', build: { outDir: folder } })
    assert.deepEqual(files('docs'), files(folder), 'run the build again')
    for (const name of files(folder)) assert.ok(readFileSync(join(folder, name)).equals(sent(name)), `${name}: run the build again`)
  } finally {
    rmSync(folder, { recursive: true })
  }
})

test('the offline copy knows every built file and its content', { skip }, () => {
  const lists = [...worker.matchAll(/files\((\{.*?\})\)/g)].map((m): Record<string, string> => JSON.parse(m[1])), known = Object.assign({}, ...lists)
  assert.equal(lists.length, 2)
  assert.deepEqual(Object.keys(known).sort(), ['./', ...files('docs').filter(name => name !== 'sw.js' && name !== '.nojekyll')].sort())
  for (const [name, sum] of Object.entries(known)) assert.equal(createHash('sha256').update(sent(name)).digest('base64'), sum, `${name}: run the build again`)
})

test('the worker keeps only the right files, answers without a connection and lives without its cache', { skip }, async () => {
  const scope = 'https://a.test/app/', page = 'index.html', model = 'mediapipe/pose_landmarker_full.task'
  const kept = new Map<string, Response>(), on: Record<string, (e: object) => void> = {}
  let online = true, broken = false, filter = false, asked = 0
  const from = (url: string) => {
    asked++
    if (!online) throw new TypeError('no connection')
    return new Response(filter ? 'blocked by the school' : new Uint8Array(sent(url.slice(scope.length) || './')))
  }
  const cache = {
    match: async (url: string) => kept.get(url)?.clone(),
    put: async (url: string, r: Response) => void kept.set(url, r),
    addAll: async (all: Request[]) => all.forEach(r => kept.set(r.url, from(r.url))),
  }
  runInNewContext(worker, {
    registration: { scope }, URL, Request, Response, crypto, btoa,
    caches: { open: async () => { if (broken) throw new Error('internal error'); return cache } },
    fetch: async (what: string | { url: string }) => from(typeof what === 'string' ? what : what.url),
    addEventListener: (type: string, listen: (e: object) => void) => (on[type] = listen),
  })
  /** The length of what the worker answers, once everything it does along the way is done. */
  const ask = async (name: string) => {
    const work: Promise<unknown>[] = []
    let answer: Promise<Response> | undefined
    on.fetch({ request: { url: scope + name }, respondWith: (r: Promise<Response>) => (answer = r), waitUntil: (p: Promise<unknown>) => work.push(p) })
    const size = (await (await answer!).arrayBuffer()).byteLength
    await Promise.all(work)
    return size
  }
  const work: Promise<unknown>[] = []
  on.install({ waitUntil: (p: Promise<unknown>) => work.push(p) })
  await Promise.all(work)

  filter = true
  assert.equal(await ask(model), 21)
  filter = false
  const size = sent(model).length
  assert.equal(await ask(model), size, 'the page of the filter was kept')
  online = false
  asked = 0
  assert.deepEqual([await ask(`${page}?demo=door`), await ask('pitching.html?demo=elbow'), await ask(model), asked], [sent(page).length, sent('pitching.html').length, size, 0])
  online = broken = true
  assert.deepEqual([await ask(page), await ask(model)], [sent(page).length, size])
})
