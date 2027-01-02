import { readFileSync } from 'node:fs'
import { beforeEach, expect, it, vi } from 'vitest'

// public/sw.js の写真のキャッシュを、Cache API と fetch を差し替えて動かす
const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')

const STORED = 'https://x.supabase.co/storage/v1/object/public/item/u/i/1.jpg'
const EXTERNAL = 'https://shop.jp/1.jpg'

let stores
let listeners
let fetchMock

beforeEach(() => {
  stores = new Map()
  listeners = {}
  fetchMock = vi.fn(async () => new Response('photo'))
  const openCache = (name) => {
    if (!stores.has(name)) stores.set(name, new Map())
    const entries = stores.get(name)
    const keyOf = (key) => (typeof key === 'string' ? key : key.url)
    return {
      match: async (key) => entries.get(keyOf(key))?.clone(),
      put: async (key, response) => void entries.set(keyOf(key), response),
      delete: async (key) => entries.delete(keyOf(key)),
      keys: async () => [...entries.keys()].map((url) => ({ url })),
    }
  }
  const caches = {
    open: async (name) => openCache(name),
    delete: async (name) => stores.delete(name),
  }
  const self = {
    registration: { scope: 'https://app.test/closet/' },
    addEventListener: (type, listener) => (listeners[type] = listener),
  }
  new Function('self', 'caches', 'fetch', source)(self, caches, (...args) => fetchMock(...args))
})

/** イベントを送り、waitUntil に渡された処理が済むまで待つ。応答しなければ undefined を返す */
async function dispatch(type, props) {
  const waiting = []
  let response
  listeners[type]({
    ...props,
    waitUntil: (p) => waiting.push(p),
    respondWith: (p) => (response = p),
  })
  const result = await response?.then((r) => r.text())
  await Promise.all(waiting)
  return result
}
const show = (url, destination = 'image') =>
  dispatch('fetch', { request: { url, destination, method: 'GET', mode: 'no-cors' } })
const cached = (name) => [...(stores.get(name)?.keys() ?? [])]

it('保存済みの写真は、一度出せば通信せずに出す', async () => {
  expect(await show(STORED)).toBe('photo')
  expect(cached('closet-photos')).toEqual([STORED])
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
  expect(await show(STORED)).toBe('photo')
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it('ほかのサイトの画像は、残したものを出しつつ裏で新しくする', async () => {
  await show(EXTERNAL)
  fetchMock.mockImplementation(async () => new Response('new'))
  expect(await show(EXTERNAL)).toBe('photo')
  expect(await show(EXTERNAL)).toBe('new')
  expect(cached('closet-photos-external')).toEqual([EXTERNAL])
})

it('取得できなかった画像は残さない。画像の表示以外の通信には触らない', async () => {
  fetchMock.mockImplementation(async () => new Response('none', { status: 404 }))
  await show(STORED)
  expect(cached('closet-photos')).toEqual([])
  expect(await show(STORED, '')).toBeUndefined()
  expect(await show('https://x.supabase.co/rest/v1/closet_items', '')).toBeUndefined()
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it('上限を超えたら、古いものから消す', async () => {
  for (let i = 0; i < 52; i++) await show(`https://shop.jp/${i}.jpg`)
  const urls = cached('closet-photos-external')
  expect(urls).toHaveLength(50)
  expect(urls[0]).toBe('https://shop.jp/2.jpg')
})

it('ログアウトで消し、取得の途中だった写真も残さない', async () => {
  await show(EXTERNAL)
  let respond
  fetchMock.mockImplementation(() => new Promise((resolve) => (respond = resolve)))
  const pending = show(STORED)
  await vi.waitFor(() => expect(respond).toBeDefined())
  await dispatch('message', { data: 'clear-photos' })
  respond(new Response('late'))
  expect(await pending).toBe('late')
  expect(cached('closet-photos')).toEqual([])
  expect(cached('closet-photos-external')).toEqual([])
})
