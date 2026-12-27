const { scope } = registration
const files = list => new Map(Object.entries(list).map(([path, sum]) => [new URL(path, scope).href, sum]))
const page = files({"./":"mmGfdcyCSbJh4mj20XMQOorxxdWNnn6bu6JdR3pVkNs=","assets/index-1LHBWWQi.js":"fmSh3E+qFytfuVaESxu2eV55ODfMGM49gjKVuDVIO7s=","assets/index-yTyF4vQ4.css":"1y3NZY6uYx0F350eoGug5AqVbV1+dCkEa2fp4jJroEo=","assets/jp-400-CtQOXL6n.woff2":"ElK3dl3tBT8RBcyss0lTrNNCjbQGh+HTbfr+W8Wizvk=","assets/jp-700-hmULniHR.woff2":"6iQZ+kvYvdjiMAl0Id3rl1I8fanot1YmjJJu7u+8yqw=","assets/num-600-C_6tGXPN.woff2":"UVwlcgU4e9EZ6ZaQbNgd3m5R4RewjLnQKs5Tt7E2/64=","assets/reader-BPg-3-FZ.js":"Z9sxWBx4HmShOfSD0uZ1SCWn/mhMNfBDPcCdQ/+YE6E=","assets/vision_bundle-DqY2jVGB.js":"oXUzHHJVin/nUpdPzyjne+zoPVHl5gIVWp7ZQ/qHN40=","card-pitching.jpg":"hTwZDJNaIGy3dnQAf3iJVcVdzZN0lBO/MAVSQaqMr0k=","card.jpg":"Fa0KHv332nNbJ387ZTBbmXWdLTtduBUHjOLSBHUu54k=","favicon.svg":"ZrCRYe8DF9pZrP+CvTabnvmCn6uVOuWgPZRM2iiNIsc=","index.html":"mmGfdcyCSbJh4mj20XMQOorxxdWNnn6bu6JdR3pVkNs=","licenses.txt":"9oqYM8HjQ9NU1K5pSa2YGVMhw0YDS2AH7PcQdGdg/EQ=","pitching.html":"z7ZwB+bgUqFgWD/64pyvV7Thjr3reHKMOE6koHCiaCM="})
const model = files({"mediapipe/pose_landmarker_full.task":"Tqpet6mDZSIQh2k/zChjNM8IWOLrbhW1BqpKfs3OxK0=","mediapipe/vision_wasm_internal.js":"5/2YWOjo8iHZuW7dwR+OB38mPgt7vXnTy+iCsTQnT4w=","mediapipe/vision_wasm_internal.wasm":"alxkWEwqthx2O24gSvvbx84cr39SFhhzIryo35T2Rrw="})
// Other sites may share this address and its caches, so the names end with the folder.
const PAGE = 'page VpTSRc1YBroOnIUkgvA2ShaPezjT0WGSZ/jvNg3Z03E= ' + scope
const MODEL = 'model ZG4qzcUUDJEmXanSKBUL4Ve+pj9rEDKgUllREKb/g9Q= ' + scope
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
