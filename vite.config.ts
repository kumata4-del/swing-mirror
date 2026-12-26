import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

/** Nothing can be sent to another site. blob: is the pose program, the person's own video and the helper that joins a WebM's picture and transparency, all already in this tab. */
const POLICY = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "connect-src 'self' blob:", "img-src 'self' blob: data:", 'media-src blob:',
  "style-src 'self' 'unsafe-inline'", "font-src 'self'", "worker-src 'self' blob:", "manifest-src 'self'", "base-uri 'none'", "form-action 'none'",
].join('; ')

const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('base64')

/** One worker belongs to one version of the site: it serves only the files it was built with, whole and checked. */
const worker = (page: Record<string, string>, model: Record<string, string>) => `const { scope } = registration
const files = list => new Map(Object.entries(list).map(([path, sum]) => [new URL(path, scope).href, sum]))
const page = files(${JSON.stringify(page)})
const model = files(${JSON.stringify(model)})
// Other sites may share this address and its caches, so the names end with the folder.
const PAGE = 'page ${digest(JSON.stringify(page))} ' + scope
const MODEL = 'model ${digest(JSON.stringify(model))} ' + scope
const coming = new Map()

addEventListener('install', e => e.waitUntil(
  caches.open(PAGE).then(cache => cache.addAll([...page].map(([url, sum]) => new Request(url, { integrity: 'sha256-' + sum, cache: 'no-cache' }))))))

addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(names => Promise.all(names.filter(n => n.endsWith(' ' + scope) && n !== PAGE && n !== MODEL).map(n => caches.delete(n))))
  .then(() => clients.claim())))

addEventListener('fetch', e => {
  const url = e.request.url.split(/[?#]/)[0]
  const kept = page.has(url) ? caches.open(PAGE).then(cache => cache.match(url, { ignoreVary: true })) : model.has(url) && large(url, e)
  // Browsers lose their caches, or fail to open them. The connection may still be there.
  if (kept) e.respondWith(kept.catch(() => {}).then(found => found ?? fetch(e.request)))
})

addEventListener('message', e => e.waitUntil(e.data === 'model'
  ? Promise.all([...model.keys()].map(url => large(url, e)))
  : clients.matchAll({ type: 'window', includeUncontrolled: true }).then(all => all.filter(c => c.url.startsWith(scope)).length > 1 || skipWaiting())))

// Kept when first used or when the page has nothing else to do. Everybody who asks while it is on its way gets the same download.
async function large(url, e) {
  const cache = await caches.open(MODEL)
  const kept = await cache.match(url, { ignoreVary: true })
  if (kept) return kept
  if (!coming.has(url)) {
    const load = fetch(url, { cache: 'no-cache' })
    coming.set(url, load)
    e.waitUntil(load.then(r => keep(cache, url, r.clone())).catch(() => {}).finally(() => coming.delete(url)))
  }
  return (await coming.get(url)).clone()
}

// Only the very file this version was built with: the filter of a school network may answer with a page of its own.
async function keep(cache, url, r) {
  const data = await r.arrayBuffer(), sum = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  if (btoa(String.fromCharCode(...sum)) === model.get(url)) await cache.put(url, new Response(data, { headers: r.headers }))
}
`

const site: Plugin = {
  name: 'site',
  apply: 'build',
  transformIndexHtml: html => html.replace('<head>', `<head>\n<meta http-equiv="Content-Security-Policy" content="${POLICY}">`),
  writeBundle({ dir }) {
    const page: Record<string, string> = {}, model: Record<string, string> = {}
    for (const name of readdirSync(dir!, { recursive: true, encoding: 'utf8' }).map(n => n.replaceAll('\\', '/')).sort()) {
      const file = join(dir!, name)
      if (name.startsWith('.') || name === 'sw.js' || statSync(file).isDirectory()) continue
      const list = name.startsWith('mediapipe/') ? model : page
      list[name] = digest(readFileSync(file))
    }
    writeFileSync(join(dir!, 'sw.js'), worker({ './': page['index.html'], ...page }, model))
  },
}

export default defineConfig({
  base: './',
  build: { assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  plugins: [site],
})
