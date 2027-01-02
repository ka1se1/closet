import { describe, expect, it } from 'vitest'
import { garmentTone, parseColors, resolveColor } from './colors'
import { demoRepo } from './demo'
import { errorMessage } from './errors'
import { filterItems } from './filter'
import { formatDate, formatLongDate, formatTempRange, safeHttpUrl } from './format'
import { fitWithin } from './image'
import { categoryList } from './labels'
import { parsePayload } from './recommendation'
import { href, parseHash } from './router'

describe('colors', () => {
  it('日本語と英語を同じ色にまとめる', () => {
    expect(resolveColor('navy')).toEqual(resolveColor('ネイビー'))
    expect(resolveColor(' White ').label).toBe('白')
    expect(resolveColor('Light Blue').label).toBe('水色')
  })
  it('未知の色は原文を残す', () => {
    expect(resolveColor('玉虫色')).toEqual({ label: '玉虫色', hex: null })
  })
  it('区切り文字を問わず、同じ色の重複を除く', () => {
    expect(parseColors('白、ネイビー, white,, ')).toEqual(['白', 'ネイビー'])
  })
  it('タイルの色は服の色相に合わせ、無彩色は生成りにする', () => {
    expect(garmentTone('#27324a')).toEqual({ tile: 'hsl(221 15% 86%)', dark: true })
    expect(garmentTone('#b4292f')).toEqual({ tile: 'hsl(357 30% 86%)', dark: false })
    expect(garmentTone('#ffffff').tile).toBe('hsl(40 19% 84%)')
  })
})

describe('filterItems', () => {
  const items = [
    { name: 'Oxford シャツ', category: 'tops', colors: ['white'], brand_name: 'ACME', tags: ['定番'] },
    { name: null, category: 'shoes', colors: null, brand_name: null, tags: [] },
  ]
  const search = (query: string, category: string | null = null) =>
    filterItems(items, { query, category }).length

  it('空の検索は全件、カテゴリで絞れる', () => {
    expect(search('')).toBe(2)
    expect(search('', 'shoes')).toBe(1)
  })
  it('名前・ブランド・タグ・色の別名で探せる', () => {
    for (const q of ['ｏｘｆｏｒｄ', 'acme', '定番', '白', '白 シャツ']) expect(search(q)).toBe(1)
    expect(search('白 パンツ')).toBe(0)
  })
})

describe('fitWithin', () => {
  it('長辺を1200に収め、拡大はしない', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 1200, height: 900 })
    expect(fitWithin(3024, 4032)).toEqual({ width: 900, height: 1200 })
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
    expect(fitWithin(10000, 1).height).toBe(1)
  })
})

describe('router', () => {
  it('各ルートを解釈する', () => {
    expect(parseHash('#/item/abc/edit')).toEqual({ page: 'edit', id: 'abc', demo: false })
    expect(parseHash('#/demo/item/demo-1')).toEqual({ page: 'item', id: 'demo-1', demo: true })
    expect(parseHash('#/new/bulk')).toEqual({ page: 'bulk', demo: false })
    expect(parseHash('#/new/other').page).toBe('notfound')
    expect(parseHash('#/nope').page).toBe('notfound')
    expect(href(true, '/')).toBe('#/demo')
  })
  it('認証コールバックのハッシュをルートと誤認しない', () => {
    expect(parseHash('#access_token=x&type=recovery')).toEqual({ page: 'closet', demo: false })
  })
})

describe('parsePayload', () => {
  it('役割キーの # を外し、match_rate を百分率にする', () => {
    const p = parsePayload({
      item_ids: ['a', 'a', 1],
      roles: { '#a': 'top' },
      score: 50,
      match_rate: 0.8,
    })
    expect(p).toMatchObject({ itemIds: ['a'], score: 50, matchRate: 80 })
    expect(p.roles.get('a')).toBe('top')
  })
  it('想定外の形でも落ちない', () => {
    for (const bad of [null, 'x', [], { item_ids: 'x', roles: [] }]) {
      expect(parsePayload(bad).itemIds).toEqual([])
    }
  })
})

describe('format ほか', () => {
  it('日付・気温・URL', () => {
    expect(formatDate('2026-01-05')).toBe('2026.01.05')
    expect(formatTempRange(0, null)).toBe('0℃ 以上')
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull()
    expect(safeHttpUrl('https://example.com/a')).toBe('https://example.com/a')
  })
  it('実データにだけあるカテゴリを末尾に足す', () => {
    expect(categoryList([{ category: 'bag' }, { category: 'tops' }])).toEqual([
      'tops',
      'outer',
      'bottoms',
      'shoes',
      'bag',
    ])
  })
  it('エラーを日本語にする', () => {
    expect(errorMessage({ code: 'invalid_credentials', message: 'x' })).toContain('違います')
    expect(errorMessage(new TypeError('Failed to fetch'))).toContain('通信できませんでした')
  })
  it('曜日つきの日付', () => {
    const now = new Date(2027, 0, 1)
    expect(formatLongDate('2027-01-01', now)).toBe('1月1日 金曜日')
    expect(formatLongDate('2026-12-30', now)).toBe('2026年12月30日 水曜日')
  })
  it('デモのコーデと提案は、すべてクローゼットのアイテムからできている', async () => {
    const { items, outfits, recommendations } = await demoRepo.load()
    const ids = new Set(items.map((i) => i.id))
    expect(ids.size).toBe(9)
    const used = [
      ...outfits.flatMap((o) => o.items.map((i) => i.item_id)),
      ...recommendations.flatMap((r) => parsePayload(r.payload).itemIds),
    ]
    expect(used.filter((id) => !ids.has(id))).toEqual([])
  })
  it('デモは書き込みを拒否する', async () => {
    await expect(demoRepo.setFavorite('demo-1', true)).rejects.toThrow('デモでは保存できません')
  })
})
