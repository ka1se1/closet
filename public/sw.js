// アプリ本体（index.html と、それが読み込むファイル）だけをキャッシュし、電波がなくても開けるようにする。
// Supabase のデータ・服の写真・天気など、ほかのオリジンへの通信には触らない。
//
// 古い版で詰まらないための決まり:
// * 画面を開くときは、必ずネットワークを先に見る。キャッシュは、つながらないか遅いときだけ使う
// * キャッシュの中身は、取得できた index.html に合わせて入れ替える。このファイルに版番号を
//   持たせないので、デプロイのたびに書き換える必要がなく、更新し忘れも起きない
// * ファイル名にハッシュの付く assets/ だけを、キャッシュ優先にする（中身が変わらないため）
//
// やめるときは、このファイルを消すのではなく、README にある後始末用の内容に差し替える。

const CACHE = 'closet-shell'
const SCOPE = new URL(self.registration.scope)
const NAVIGATION_TIMEOUT = 4000

const isAsset = (url) =>
  url.origin === SCOPE.origin && url.pathname.startsWith(`${SCOPE.pathname}assets/`)

/** index.html が参照する、このアプリ内のファイル */
function referencedFiles(html) {
  const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => new URL(m[1], SCOPE))
  const own = urls.filter((u) => u.origin === SCOPE.origin && u.pathname.startsWith(SCOPE.pathname))
  return [...new Set(own.map((u) => u.href))]
}

/** 取得した index.html に合わせてキャッシュを入れ替える */
async function storeShell(response) {
  const html = await response.clone().text()
  // Wi-Fi のログイン画面などを、アプリとして保存しない
  if (!html.includes('id="root"')) return
  const cache = await caches.open(CACHE)
  const files = referencedFiles(html)
  for (const url of files) {
    // 名前の変わらないファイル（アイコンなど）は、毎回取り直す
    if (isAsset(new URL(url)) && (await cache.match(url))) continue
    const res = await fetch(url, { cache: 'no-cache' })
    if (!res.ok) throw new Error(`${url}: ${res.status}`)
    await cache.put(url, res)
  }
  // 必要なファイルがそろってから index.html を切り替え、最後に古いものを消す。
  // 途中で失敗しても、前の版がそのまま使える
  await cache.put(SCOPE.href, response)
  const keep = new Set([SCOPE.href, ...files])
  for (const request of await cache.keys()) {
    if (!keep.has(request.url)) await cache.delete(request)
  }
}

const fetchShell = () => fetch(SCOPE.href, { cache: 'no-cache' })

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const response = await fetchShell()
      if (!response.ok) throw new Error(`index.html: ${response.status}`)
      await storeShell(response)
      // 版の違いで壊れる作りではないので、古い worker の終了を待たずに入れ替わる
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

async function openApp(event) {
  const network = fetchShell().then((response) => {
    if (!response.ok || response.redirected) throw new Error(`index.html: ${response.status}`)
    const copy = response.clone()
    event.waitUntil(storeShell(copy).catch(() => {}))
    return response
  })
  // 先にキャッシュを返したあとで失敗しても、未処理のエラーにしない
  event.waitUntil(network.catch(() => {}))

  const cached = await (await caches.open(CACHE)).match(SCOPE.href)
  if (!cached) return network.catch(() => fetch(event.request))
  const timeout = new Promise((resolve) => setTimeout(() => resolve(cached), NAVIGATION_TIMEOUT))
  return Promise.race([network.catch(() => cached), timeout])
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return

  const path = url.pathname.slice(SCOPE.pathname.length)
  if (request.mode === 'navigate') {
    if (path === '' || path === 'index.html') event.respondWith(openApp(event))
  } else if (isAsset(url)) {
    event.respondWith(caches.match(request.url).then((hit) => hit ?? fetch(request)))
  } else if (path !== 'sw.js') {
    event.respondWith(
      fetch(request).catch(async (e) => {
        const hit = await caches.match(request.url)
        if (hit) return hit
        throw e
      }),
    )
  }
})
