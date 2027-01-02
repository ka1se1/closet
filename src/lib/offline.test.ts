// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { AUTH_STORAGE_KEY } from './config'
import { demoRepo } from './demo'
import { formatDateTime } from './format'
import {
  clearOfflineData,
  hasOthersSnapshot,
  loadSnapshot,
  OFFLINE_MESSAGE,
  offlineRepo,
  saveSnapshot,
  storedUser,
} from './offline'
import type { AppData } from './types'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const dataOf = (user_id: string): AppData => ({
  items: [],
  brands: [{ id: 'b1', name: 'ブランド' }],
  outfits: [],
  recommendations: [],
  wearLogs: [],
  profile: {
    user_id,
    display_name: null,
    gender: null,
    height_cm: null,
    weight_kg: null,
    skeleton_type: null,
    personal_color: null,
  },
})

it('スナップショット: ユーザーごとに保存し、時刻と一緒に戻す', () => {
  saveSnapshot('u1', dataOf('u1'), 1000)
  expect(loadSnapshot('u1')).toEqual({ savedAt: 1000, data: dataOf('u1') })
  expect(loadSnapshot('u2')).toBeNull()
  expect(hasOthersSnapshot('u1')).toBe(false)
  expect(hasOthersSnapshot('u2')).toBe(true)
})

it('スナップショット: 壊れたもの・古い形のもの・別の人のものは使わない', () => {
  const key = 'closet:snapshot:u1'
  const data = dataOf('u1')
  for (const value of [
    '{',
    'null',
    JSON.stringify({ version: 0, savedAt: 1, data }),
    JSON.stringify({ version: 1, data }),
    JSON.stringify({ version: 1, savedAt: 1, data: dataOf('u2') }),
  ]) {
    localStorage.setItem(key, value)
    expect(loadSnapshot('u1')).toBeNull()
  }
})

it('スナップショット: 前の版が残した購入情報は取り除き、ほかの項目はそのまま使う', async () => {
  const { items } = await demoRepo.load()
  const data = { ...dataOf('u1'), items }
  const old = {
    ...data,
    items: items.map((i) => ({
      ...i, purchase_price: 15400, purchase_date: '2026-01-02', purchase_place: '古い店', resale_estimate: 3000,
    })),
  }
  localStorage.setItem('closet:snapshot:u1', JSON.stringify({ version: 1, savedAt: 1, data: old }))
  const loaded = loadSnapshot('u1')!
  expect(loaded).toEqual({ savedAt: 1, data })
  expect(loaded.data.items.flatMap(Object.keys).filter((key) => /^(purchase|resale)_/.test(key))).toEqual([])

  // 読んだものを保存し直しても、戻ってこない
  saveSnapshot('u1', loaded.data, 2)
  expect(localStorage.getItem('closet:snapshot:u1')).not.toMatch(/purchase_|resale_|古い店/)
})

it('スナップショット: 容量不足で保存できなくても、例外にしない', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  expect(() => saveSnapshot('u1', dataOf('u1'), 1)).not.toThrow()
})

it('削除: 全員分のデータと写真を消し、ほかの設定は残す', () => {
  const remove = vi.fn(async () => true)
  vi.stubGlobal('caches', { delete: remove })
  localStorage.setItem('closet:use-location', '1')
  saveSnapshot('u1', dataOf('u1'), 1)
  saveSnapshot('u2', dataOf('u2'), 1)
  clearOfflineData()
  expect(Object.keys(localStorage)).toEqual(['closet:use-location'])
  expect(remove.mock.calls).toEqual([['closet-photos'], ['closet-photos-external']])
})

it('保存済みのログインから、持ち主を読む', () => {
  expect(storedUser()).toBeNull()
  localStorage.setItem(AUTH_STORAGE_KEY, '{')
  expect(storedUser()).toBeNull()
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ user: { id: 'u1', email: 'a@b.c' } }))
  expect(storedUser()).toEqual({ id: 'u1', email: 'a@b.c' })
})

it('オフライン用の repo: 読み込みと画像のURL以外は、理由を付けて失敗する', async () => {
  const repo = offlineRepo(demoRepo)
  expect(repo.load).toBe(demoRepo.load)
  expect(repo.imageUrl).toBe(demoRepo.imageUrl)
  expect(Object.keys(repo).sort()).toEqual(Object.keys(demoRepo).sort())
  for (const [key, value] of Object.entries(repo)) {
    if (['demo', 'load', 'imageUrl'].includes(key)) continue
    await expect((value as () => Promise<unknown>)()).rejects.toThrow(OFFLINE_MESSAGE)
  }
})

it('時点の表示: 今年以外は年も付ける', () => {
  const time = new Date(2027, 0, 2, 9, 5).getTime()
  expect(formatDateTime(time, new Date(2027, 5, 1))).toBe('1月2日 9:05')
  expect(formatDateTime(time, new Date(2028, 0, 1))).toBe('2027年1月2日 9:05')
})
