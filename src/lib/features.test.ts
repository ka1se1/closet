import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemoRepo } from './demo'
import { activeFilterCount, EMPTY_FILTER, filterItems, filterOptions, sortItems, UNSET, type SortKey } from './filter'
import { dateKey, daysSince } from './format'
import { parseImported, priceInYen } from './importUrl'
import { seasonKeys } from './labels'
import { suggestOutfits, tempRange } from './recommendation'
import { parseHash } from './router'
import { categoryShares, colorShares, costRanking, dormantItems } from './stats'
import type { ClosetItem, WearLog } from './types'
import { compareLogs, groupLogs, mergeLogs, outfitWear, recount } from './wear'
import { fetchWeather, parseForecast, TOKYO, weatherLabel, type Weather } from './weather'

const NOW = new Date(2027, 0, 15)

const item = (id: string, category: string, extra: Partial<ClosetItem> = {}): ClosetItem => ({
  id,
  user_id: 'u',
  name: id,
  category,
  colors: [],
  wear_count: 0,
  brand_id: null,
  brand_name: null,
  tags: [],
  pattern: null,
  material: null,
  season: [],
  size: null,
  formality: null,
  temp_min: null,
  temp_max: null,
  image_url: null,
  image_path: null,
  original_url: null,
  purchase_price: null,
  purchase_date: null,
  purchase_place: null,
  last_worn_at: null,
  favorite: false,
  created_at: '2026-01-01T00:00:00Z',
  ...extra,
})
const log = (id: string, worn_on: string, item_id: string | null, outfit_id: string | null = null): WearLog => ({
  id,
  worn_on,
  item_id,
  outfit_id,
  created_at: null,
})
const ids = (items: { id: string }[]) => items.map((i) => i.id).join('')

describe('絞り込みと並べ替え', () => {
  const items = [
    item('a', 'tops', {
      colors: ['navy'], season: ['冬', 'fall'], brand_name: 'X', favorite: true,
      wear_count: 3, last_worn_at: '2026-12-01', purchase_price: 100, created_at: '2026-01-02',
    }),
    item('b', 'tops', {
      colors: ['白', 'ネイビー'], season: ['winter'], wear_count: 9, last_worn_at: '2026-12-20',
      created_at: '2026-01-03',
    }),
    item('c', 'shoes', { colors: ['white'], brand_name: 'X', purchase_price: 900, created_at: null }),
  ]
  const by = (f: Partial<typeof EMPTY_FILTER>) => ids(filterItems(items, { ...EMPTY_FILTER, ...f }))
  const sorted = (key: SortKey) => ids(sortItems(items, key))

  it('色は別名を同じ色として絞る', () => {
    expect(by({ color: 'ネイビー' })).toBe('ab')
    expect(by({ color: '白' })).toBe('bc')
  })
  it('季節は表記ゆれをそろえ、未設定だけを選べる', () => {
    expect(by({ season: 'winter' })).toBe('ab')
    expect(by({ season: 'autumn' })).toBe('a')
    expect(by({ season: UNSET })).toBe('c')
    expect(seasonKeys(['オールシーズン'])).toHaveLength(4)
  })
  it('ブランド・お気に入り・カテゴリ・検索を AND で組み合わせる', () => {
    expect(by({ brand: 'X' })).toBe('ac')
    expect(by({ brand: UNSET })).toBe('b')
    expect(by({ favorite: true })).toBe('a')
    expect(by({ brand: 'X', category: 'shoes' })).toBe('c')
    expect(by({ brand: 'X', query: 'navy' })).toBe('a')
    expect(activeFilterCount({ ...EMPTY_FILTER, brand: 'X', favorite: true })).toBe(2)
  })
  it('並べ替え。値のないものは最後、未着用は「古い順」の先頭', () => {
    expect(sorted('newest')).toBe('bac')
    expect(sorted('worn-most')).toBe('bac')
    expect(sorted('worn-least')).toBe('cab')
    expect(sorted('stale')).toBe('cab')
    expect(sorted('recent')).toBe('bac')
    expect(sorted('price-high')).toBe('cab')
    expect(sorted('price-low')).toBe('acb')
    expect(ids(items)).toBe('abc') // 元の配列は変えない
  })
  it('選択肢は持っている色とブランドだけ', () => {
    const { colors, brands } = filterOptions(items)
    expect(new Set(colors)).toEqual(new Set(['白', 'ネイビー']))
    expect(brands).toEqual(['X'])
  })
})

describe('着用記録', () => {
  it('ログ以前の回数に足し、最終着用日は新しいほうを使う', () => {
    const logs = [log('1', '2027-01-01', 'a'), log('2', '2026-12-01', 'a'), log('3', '2027-01-09', 'b')]
    expect(recount('a', { count: 2, last: '2026-07-14' }, logs)).toEqual({
      id: 'a', wear_count: 4, last_worn_at: '2027-01-01',
    })
    expect(recount('a', { count: 2, last: '2026-07-14' }, [])).toEqual({
      id: 'a', wear_count: 2, last_worn_at: '2026-07-14',
    })
  })
  it('履歴を日付とコーデでまとめ、服の分からない記録は分ける', () => {
    const days = groupLogs([
      log('1', '2026-07-14', null),
      log('2', '2027-01-01', 'a', 'o'),
      log('3', '2027-01-01', 'b', 'o'),
      log('4', '2027-01-01', 'c'),
    ])
    expect(days.map((d) => d.date)).toEqual(['2027-01-01', '2026-07-14'])
    expect(days[0].entries.map((e) => [e.kind, e.logs.length])).toEqual([['outfit', 2], ['item', 1]])
    expect(days[1].entries[0].kind).toBe('unknown')
  })
  it('同じIDのログを重ねない', () => {
    const merged = mergeLogs([log('1', '2026-01-01', 'a')], [log('1', '2026-01-01', 'a'), log('2', '2026-01-02', 'a')])
    expect(ids(merged)).toBe('21')
    expect([...merged].sort(compareLogs)).toEqual(merged)
  })
  it('デモ: 単品とコーデで同じ服を二重に数えず、取り消すと元に戻る', async () => {
    const repo = createDemoRepo()
    const before = await repo.load()
    const outfit = before.outfits[0] // ユニフォーム・パンツ・サンバ
    const samba = outfit.items[2].item_id
    const count = async (id: string) => (await repo.load()).items.find((i) => i.id === id)!

    const single = await repo.logWear({ itemIds: [samba], outfitId: null, wornOn: '2027-01-15' })
    expect(single.added).toBe(1)
    expect((await count(samba)).wear_count).toBe(13)
    const all = await repo.logWear({
      itemIds: outfit.items.map((i) => i.item_id), outfitId: outfit.id, wornOn: '2027-01-15',
    })
    expect(all.added).toBe(2)
    expect((await count(samba)).wear_count).toBe(13)

    const worn = outfitWear(outfit, (await repo.load()).wearLogs, '2027-01-15')
    expect(worn.complete).toBe(true)
    expect(worn.own).toHaveLength(2) // 単品で先に記録した分は、コーデの取り消しでは消さない
    await repo.deleteWear(worn.own)
    expect((await count(samba)).wear_count).toBe(13)
    await repo.deleteWear(single.logs)
    expect((await repo.load()).items).toEqual(before.items)
  })
  it('デモ: コーデの作成・編集・削除。削除しても着用回数は残る', async () => {
    const repo = createDemoRepo()
    const base = { name: 'x', scene: null, weather: null, reason: null, score: null }
    const items = [{ item_id: 'demo-1', role: 'top' }]
    const saved = await repo.saveOutfit({ id: 'n', previous: null, ...base, items })
    await repo.saveOutfit({ id: 'n', previous: saved, ...base, name: 'y', items })
    expect((await repo.load()).outfits[0]).toMatchObject({ id: 'n', name: 'y', items })
    await repo.logWear({ itemIds: ['demo-1'], outfitId: 'n', wornOn: '2027-01-15' })
    await repo.deleteOutfit('n')
    const after = await repo.load()
    expect(after.outfits.some((o) => o.id === 'n')).toBe(false)
    expect(after.items[0].wear_count).toBe(2)
    expect(after.wearLogs[0]).toMatchObject({ item_id: 'demo-1', outfit_id: null })
  })
  it('日付は端末の時刻で決める', () => {
    expect(dateKey(new Date(2027, 0, 5, 0, 30))).toBe('2027-01-05')
    expect(daysSince('2027-01-01', new Date(2027, 0, 15, 23, 59))).toBe(14)
  })
})

describe('統計', () => {
  const items = [
    item('a', 'tops', { colors: ['白', 'white', '黒'], last_worn_at: '2026-10-01', wear_count: 2, purchase_price: 3000 }),
    item('b', 'tops', { colors: ['白'], purchase_price: 5000 }),
    item('c', 'shoes', { last_worn_at: '2027-01-14', wear_count: 10 }),
    item('d', 'shoes', { created_at: '2027-01-10T00:00:00Z', purchase_price: 0, wear_count: 1, last_worn_at: '2027-01-14' }),
    item('e', 'shoes', { created_at: '2027-01-10T00:00:00Z' }),
    item('f', 'shoes', { wear_count: 3 }),
  ]
  it('長く着ていない順。登録直後の未着用と、日付の分からない服は含めない', () => {
    const d = dormantItems(items, 90, NOW)
    expect(d.map((x) => [x.item.id, x.neverWorn])).toEqual([['b', true], ['a', false]])
    expect(d[1].days).toBe(106)
  })
  it('1回あたりコストは高い順で、計算できない服を理由別に数える', () => {
    const { ranked, noPrice, notWorn } = costRanking(items)
    expect(ranked.map((r) => [r.item.id, r.cost])).toEqual([['a', 1500], ['d', 0]])
    expect([noPrice, notWorn]).toEqual([3, 1])
  })
  it('カテゴリと色の偏り', () => {
    expect(categoryShares(items)[0]).toEqual({ key: 'shoes', count: 4, ratio: 4 / 6, worn: 14 })
    const colors = Object.fromEntries(colorShares(items).map((s) => [s.key, s.count]))
    expect(colors).toEqual({ 白: 2, 黒: 1, '': 4 })
    expect(categoryShares([])).toEqual([])
  })
})

describe('天気', () => {
  afterEach(() => vi.unstubAllGlobals())
  const body = (over = {}) => ({
    daily: {
      weather_code: [61], temperature_2m_max: [9.6], temperature_2m_min: [-0.4],
      precipitation_probability_max: [70], ...over,
    },
  })
  it('予報を読み取る', () => {
    expect(parseForecast(body())).toMatchObject({ high: 10, rain: 70, rainy: true, label: '雨' })
    expect(parseForecast(body({ precipitation_probability_max: [null] })).rainy).toBe(true)
    expect(parseForecast(body({ precipitation_probability_max: [20] })).rainy).toBe(false)
    expect(weatherLabel(12345)).toBe('雷雨')
  })
  it('想定外の応答と上限超過は、日本語のエラーにする', async () => {
    for (const bad of [null, {}, body({ temperature_2m_max: [] })]) {
      expect(() => parseForecast(bad)).toThrow('読み取れませんでした')
    }
    vi.stubGlobal('fetch', async () => new Response('{"error":true}', { status: 429 }))
    await expect(fetchWeather(TOKYO)).rejects.toThrow('上限')
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch') })
    await expect(fetchWeather(TOKYO)).rejects.toThrow('天気を取得できませんでした')
  })
  it('続けて開いても、1回しか取得しない', async () => {
    const fetchMock = vi.fn(async () => Response.json(body()))
    vi.stubGlobal('fetch', fetchMock)
    await fetchWeather(TOKYO)
    await fetchWeather(TOKYO)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('コーデの提案', () => {
  const cold: Weather = { high: 9, low: 1, rain: 0, rainy: false, label: '晴れ' }
  const hot: Weather = { high: 33, low: 25, rain: 0, rainy: false, label: '晴れ' }
  const f = { formality: 2, season: ['winter'] }
  const basic = [
    item('top', 'tops', { ...f, colors: ['白'], temp_min: 0, temp_max: 20 }),
    item('bottom', 'bottoms', { ...f, colors: ['黒'] }),
    item('shoes', 'shoes', { ...f, colors: ['黒'] }),
    item('coat', 'outer', { ...f, colors: ['グレー'], material: 'ウール' }),
  ]
  const run = (items: ClosetItem[], over: Partial<Parameters<typeof suggestOutfits>[1]> = {}) =>
    suggestOutfits(items, { weather: cold, style: 'casual', now: NOW, ...over })
  const scoreOf = (items: ClosetItem[], over = {}) => run(items, over).suggestions[0].score
  const replace = (id: string, extra: Partial<ClosetItem>) =>
    basic.map((i) => (i.id === id ? { ...i, ...extra } : i))

  it('寒い日はアウターを足し、理由と推定した服を添える', () => {
    const { suggestions, shortages } = run(basic)
    expect(suggestions).toHaveLength(1)
    expect(suggestions[0].items.map((i) => i.id)).toEqual(['coat', 'top', 'bottom', 'shoes'])
    expect(suggestions[0].reasons.join()).toContain('coatを重ねます')
    expect(suggestions[0].estimated.map((i) => i.id)).toEqual(['coat', 'bottom', 'shoes'])
    expect(shortages).toEqual(['条件に合う組み合わせは1通りだけでした。'])
  })
  it('アウターがなくても組むが、足りないことを知らせる', () => {
    const { suggestions, shortages } = run(basic.slice(0, 3))
    expect(suggestions).toHaveLength(1)
    expect(shortages[0]).toBe('アウターが登録されていません。')
  })
  it('気温・季節・フォーマル度に合わない服を外し、理由ごとの点数を出す', () => {
    const items = [
      ...basic.filter((i) => i.id !== 'bottom'),
      item('b1', 'bottoms', { ...f, temp_min: 20, temp_max: 35 }),
      item('b2', 'bottoms', { formality: 2, season: ['summer'] }),
      item('b3', 'bottoms', { ...f, formality: 5 }),
    ]
    const { suggestions, shortages } = run(items)
    expect(suggestions).toEqual([])
    expect(shortages[0]).toBe(
      'ボトムスは3点ありますが、条件に合いません（合わない理由: 気温 1点、季節 1点、フォーマル度 1点）。',
    )
  })
  it('目安から少し外れる服は、外さずに理由で知らせる', () => {
    const warm = { ...cold, high: 27, low: 19 } // 平均23℃
    const items = basic.map((i) => ({ ...i, season: [] }))
    const { suggestions } = run(items, { weather: warm })
    expect(suggestions[0].reasons.join()).toContain('topは、今日には少し暑いかもしれません')
  })
  it('登録がないものを知らせる', () => {
    expect(run([]).shortages.slice(0, 3)).toEqual([
      'トップスが登録されていません。', 'ボトムスが登録されていません。', '靴が登録されていません。',
    ])
  })
  it('季節が空なら外さず減点、変わり目の隣の季節も減点で許す', () => {
    expect(scoreOf(replace('top', { season: [] }))).toBeLessThan(scoreOf(basic))
    const spring = replace('top', { season: ['spring'] })
    expect(run(spring).suggestions).toEqual([]) // 1月
    expect(run(spring, { now: new Date(2027, 1, 15) }).suggestions).toHaveLength(1) // 2月
  })
  it('直近に着た服は減点し、靴は弱める。長く着ていない服は加点する', () => {
    const base = scoreOf(replace('top', { last_worn_at: '2027-01-05', wear_count: 1 }))
    const top = scoreOf(replace('top', { last_worn_at: '2027-01-14', wear_count: 1 }))
    const rested = scoreOf(replace('top', { last_worn_at: '2026-10-01', wear_count: 1 }))
    expect(top).toBeLessThan(base)
    expect(rested).toBeGreaterThan(base)
    const shoesBase = scoreOf(replace('shoes', { last_worn_at: '2027-01-05', wear_count: 1 }))
    const shoes = scoreOf(replace('shoes', { last_worn_at: '2027-01-14', wear_count: 1 }))
    expect(shoesBase - shoes).toBeLessThan(base - top)
  })
  it('強い色は1点まで。上下のフォーマル度の差は減点する', () => {
    const one = scoreOf(replace('top', { colors: ['赤'] }))
    const two = scoreOf(basic.map((i) => (i.id === 'top' ? { ...i, colors: ['赤'] } : i.id === 'bottom' ? { ...i, colors: ['緑'] } : i)))
    expect(two).toBeLessThan(one)
    const gap = run(replace('top', { formality: 1 }).map((i) => (i.id === 'bottom' ? { ...i, formality: 3 } : i)))
    expect(gap.suggestions[0].reasons.join()).toContain('上下のきちんと感に差')
  })
  it('雨の日は革靴を避ける', () => {
    const items = [...basic, item('leather', 'shoes', { ...f, colors: ['黒'], material: 'レザー' })]
    const rainy = { ...cold, rain: 80, rainy: true }
    const { suggestions } = run(items, { weather: rainy })
    expect(ids(suggestions[0].items)).toContain('shoes')
    expect(suggestions[0].reasons.join()).toContain('降水確率80%')
  })
  it('暑い日はアウターを足さない', () => {
    const summer = ['top', 'bottom', 'shoes', 'coat'].map((id, n) =>
      item(id, ['tops', 'bottoms', 'shoes', 'outer'][n], { formality: 2, temp_min: 0, temp_max: 40 }),
    )
    const { suggestions } = run(summer, { weather: hot, now: new Date(2027, 7, 1) })
    expect(suggestions[0].items).toHaveLength(3)
  })
  it('ワンピースは、トップスとボトムスなしで組める', () => {
    const { suggestions } = run([item('dress', 'onepiece', { ...f, material: 'ウール' }), basic[2], basic[3]])
    expect(suggestions[0].items.map((i) => i.id)).toEqual(['coat', 'dress', 'shoes'])
  })
  it('最大3案で、同じ組み合わせを繰り返さず、トップスも散らす', () => {
    const more = ['t2', 't3', 's2', 's3'].map((id) =>
      item(id, id[0] === 't' ? 'tops' : 'shoes', { ...f, colors: ['白'], temp_min: 0, temp_max: 20 }),
    )
    const { suggestions } = run([...basic, ...more])
    expect(suggestions).toHaveLength(3)
    expect(new Set(suggestions.map((s) => s.key)).size).toBe(3)
    expect(new Set(suggestions.map((s) => s.items[1].id)).size).toBe(3)
  })
  it('気温の目安は、入力があればそれを、なければ素材と名前から', () => {
    expect(tempRange(item('x', 'tops', { temp_min: 5 }), 'top')).toEqual({ range: [5, 60], estimated: false })
    expect(tempRange(item('x', 'tops', { material: 'ウール' }), 'top').range[1]).toBe(18)
    expect(tempRange(item('半袖シャツ', 'tops'), 'top').range[0]).toBe(18)
  })
  it('デモの服だけで、冬の日に3案出る', async () => {
    const { items } = await createDemoRepo().load()
    expect(run(items, { now: new Date(2027, 0, 1) }).suggestions.length).toBeGreaterThan(0)
    expect(run(items, { now: new Date(2027, 0, 1), style: 'smart' }).suggestions.length).toBeGreaterThan(0)
  })
})

describe('画面のアドレスと取り込み結果', () => {
  it('新しい画面', () => {
    expect(parseHash('#/outfits/new').page).toBe('outfit-new')
    expect(parseHash('#/demo/outfits/suggest')).toEqual({ page: 'suggest', demo: true })
    expect(parseHash('#/outfits/x/edit')).toEqual({ page: 'outfit-edit', id: 'x', demo: false })
    expect(parseHash('#/log/stats').page).toBe('stats')
    expect(parseHash('#/log/other').page).toBe('notfound')
  })
  it('取り込み結果の形を確かめ、円以外の価格は使わない', () => {
    expect(parseImported({ product: { name: 'x' } })).toBeNull()
    const p = parseImported({ product: { url: 'https://a.jp/', name: ' x ', price: 100.4, currency: 'JPY', brand: 1 } })!
    expect(p).toMatchObject({ name: 'x', brand: null })
    expect(priceInYen(p)).toBe(100)
    expect(priceInYen({ ...p, currency: 'USD' })).toBeNull()
  })
})
