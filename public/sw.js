// 서비스 워커: 앱 뼈대 캐시 · 오프라인 열기. BUILD · PRECACHE 는 빌드가 채운다(vite.config.ts)
const BUILD = '__BUILD__'
const PRECACHE = /*PRECACHE*/ []
const PREFIX = 'hyeonsangsil-app-'
const CACHE = PREFIX + BUILD
const SCOPE = new URL('./', self.location.href)
const INDEX = SCOPE.href

const isShell = (url) => url.href === INDEX || url.href === INDEX + 'index.html'
const storable = (res) => res.ok && res.status === 200 && res.type === 'basic'

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      const put = async (path) => {
        const url = new URL(path, SCOPE).href
        const res = await fetch(url, { cache: 'no-cache' })
        if (!storable(res)) throw new Error(`precache ${path}: ${res.status}`)
        await cache.put(url, res)
      }
      await put('./')
      await Promise.all(PRECACHE.map(put))
    }),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      // 앱 캐시만 — 모델 캐시는 남김
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

async function shellFirstNetwork(request) {
  const cache = await caches.open(CACHE)
  try {
    const res = await fetch(request)
    if (storable(res)) await cache.put(INDEX, res.clone())
    return res
  } catch (err) {
    const hit = await cache.match(INDEX)
    if (hit) return hit
    throw err
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE)
  const hit = await cache.match(request)
  if (hit) return hit
  const res = await fetch(request)
  if (storable(res)) await cache.put(request, res.clone())
  return res
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || request.headers.has('range')) return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || !url.href.startsWith(INDEX)) return
  url.search = ''
  url.hash = ''
  event.respondWith(isShell(url) ? shellFirstNetwork(request) : cacheFirst(request))
})
