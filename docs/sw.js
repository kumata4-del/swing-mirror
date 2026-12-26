const { scope } = registration
const files = list => new Map(Object.entries(list).map(([path, sum]) => [new URL(path, scope).href, sum]))
const page = files({"./":"VRXQc/NPF0pmuPMKPw0Ih9FoCcw2pdwn9Y2IY8KUAJk=","assets/index-Co3Zpcon.js":"OjRU9+CN+4xcxjh7FTjayfhU3Lqb4cQIRpy+ta27SWw=","assets/index-DC-wdmE1.css":"4VU7KssRr9SSGywxoAeP548EXZMmgnFd/ZsGCGMH9Jc=","assets/jp-400-BAWdSvVx.woff2":"z7EEP2/Cm4wbWRiAeD/NTzQez5vFnECBZ2hJ/yDTjgM=","assets/jp-700-DlhNT4-3.woff2":"Uv6RkWWWFzLquL3RkcJA0+XA9GuPifp41SDaEuFq+fw=","assets/num-600-4X42sQQ7.woff2":"3EDy4DgCY8bltUWY0YmZEhPzAZZSQI7CEX4+e3yoUfs=","assets/reader-Dp1Jte_x.js":"zYdHQYj3ogb9u+i2t39vbBwgIvo0hohdtVfPt7nRhPI=","assets/vision_bundle-DqY2jVGB.js":"oXUzHHJVin/nUpdPzyjne+zoPVHl5gIVWp7ZQ/qHN40=","favicon.svg":"ZrCRYe8DF9pZrP+CvTabnvmCn6uVOuWgPZRM2iiNIsc=","index.html":"VRXQc/NPF0pmuPMKPw0Ih9FoCcw2pdwn9Y2IY8KUAJk=","licenses.txt":"PP8tH7vBpqSW5fm2R729XNhbL5O9OdHUjO2UdVA3e6g="})
const model = files({"mediapipe/pose_landmarker_lite.task":"WZKeHR7pUodzXd2DOxnPSsRtKbx6/du/Z1PEWWkNV0o=","mediapipe/vision_wasm_internal.js":"5/2YWOjo8iHZuW7dwR+OB38mPgt7vXnTy+iCsTQnT4w=","mediapipe/vision_wasm_internal.wasm":"alxkWEwqthx2O24gSvvbx84cr39SFhhzIryo35T2Rrw="})
// Other sites may share this address and its caches, so the names end with the folder.
const PAGE = 'page GCpNLLQPaOx1wRy+qZPLSUdpLR/Z1wP2+O/54o4mnaI= ' + scope
const MODEL = 'model nNSqbsh6ZfZQTmI5mY96WqZ/IaXKc8WK4nne3KeY4zw= ' + scope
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
