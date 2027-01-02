// アプリ本体（index.html と、それが読み込むファイル）と、画面に出した服の写真をキャッシュし、
// 電波がなくても見られるようにする。服のデータは src/lib/offline.ts が残すので、ここでは扱わない。
// Supabase への読み書きや天気など、画像以外のほかのオリジンへの通信には触らない。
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

// 写真のキャッシュ。アプリ本体の入れ替えで消えないよう、別の名前にする。src/lib/offline.ts と合わせる。
// ほかのサイトの画像は中身を確かめられず、1枚で数MB使ったと数えるブラウザもあるので、少なめにする
const PHOTOS = { name: 'closet-photos', limit: 400 }
const EXTERNAL = { name: 'closet-photos-external', limit: 50 }

/** ログアウトの回数。取得の途中で消されたら、そのあとで入れないために使う */
let cleared = 0

self.addEventListener('message', (event) => {
  if (event.data !== 'clear-photos') return
  cleared++
  event.waitUntil(Promise.all([PHOTOS, EXTERNAL].map(({ name }) => caches.delete(name))))
})

async function storePhoto({ name, limit }, url, response, before) {
  if (!response.ok && response.type !== 'opaque') return
  if (cleared !== before) return
  const cache = await caches.open(name)
  await cache.put(url, response)
  const keys = await cache.keys()
  // 古く入れたものから消す
  for (const request of keys.slice(0, Math.max(0, keys.length - limit))) await cache.delete(request)
  if (cleared !== before) await caches.delete(name)
}

/** <img> は中身を確かめられない形で取得するので、CORS に対応した Storage からは取り直す */
const fetchStored = (request) =>
  // <img> がブラウザに残したキャッシュは CORS の確認に通らないことがあるため、使わない
  fetch(request.url, { mode: 'cors', credentials: 'omit', cache: 'reload' }).catch(() => fetch(request))

async function openPhoto(event, isStored) {
  const { request } = event
  const store = isStored ? PHOTOS : EXTERNAL
  const before = cleared
  const hit = await caches
    .open(store.name)
    .then((cache) => cache.match(request.url, { ignoreVary: true }))
    .catch(() => undefined)
  // Storage の写真は、差し替えるとファイル名も変わるので、確かめ直さない
  if (hit && isStored) return hit

  const network = isStored ? fetchStored(request) : fetch(request)
  event.waitUntil(
    // 容量不足などで残せなくても、表示には影響させない
    network.then((res) => storePhoto(store, request.url, res.clone(), before)).catch(() => {}),
  )
  // ほかのサイトの画像は、残したものをすぐ出し、裏で新しくする
  return hit ?? network
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  // 写真は <img> の表示だけを扱う。編集で使う fetch は CORS の確認が要るので、そのまま通す
  if (url.origin !== SCOPE.origin && request.destination === 'image') {
    event.respondWith(openPhoto(event, url.pathname.startsWith('/storage/v1/object/public/')))
    return
  }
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
