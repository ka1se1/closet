import { FunctionsHttpError } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import {
  buildLensUrl,
  buildSearchLinks,
  fillFromRecognition,
  isAiBlocked,
  parseRecognition,
  refreshFromRecognition,
  toRecognitionError,
  withManualHint,
  type FillTarget,
  type RecognitionResult,
} from './recognize'

const RESULT: RecognitionResult = {
  name: 'adidas サンバOG',
  category: 'shoes',
  colors: ['グレー', '白'],
  pattern: '無地',
  material: 'スエード',
  season: ['spring', 'autumn'],
  brand: 'adidas',
  formality: 2,
  temp_min: 5,
  temp_max: 25,
  tags: [{ tag: 'ローカット', confidence: 0.9 }],
  search_keywords: ['adidas サンバ OG'],
  confidence: { name: 0.8, category: 0.99, colors: 0.9, pattern: 0.9, material: 0.4, season: 0.5, brand: null },
}
const EMPTY: FillTarget = {
  name: '', category: '', pattern: '', material: '', formality: '', temp_min: '', temp_max: '',
  colors: [], season: [], brand: '',
}

describe('parseRecognition', () => {
  it('正しい応答をそのまま受け取る', () => {
    expect(parseRecognition({ recognition: RESULT })).toEqual(RESULT)
  })
  it('想定外の形なら null、想定外の値なら捨てる', () => {
    for (const body of [null, {}, 'x', { recognition: null }, { recognition: 'x' }]) {
      expect(parseRecognition(body)).toBeNull()
    }
    expect(
      parseRecognition({
        recognition: {
          ...RESULT, category: 'x', formality: 2.5, season: ['winter', 'x'], colors: 'red', extra: 1,
          tags: [null, { tag: 'A' }, { tag: 'B', confidence: 3 }], confidence: null,
        },
      }),
    ).toEqual({
      ...RESULT, category: null, formality: null, season: ['winter'], colors: [],
      tags: [{ tag: 'B', confidence: 1 }],
      confidence: {
        name: null, category: null, colors: null, pattern: null, material: null, season: null, brand: null,
      },
    })
  })
  it('気温は範囲内の整数だけを受け取り、上下が逆なら両方捨てる', () => {
    const temps = (temp_min: unknown, temp_max: unknown) => {
      const r = parseRecognition({ recognition: { ...RESULT, temp_min, temp_max } })
      return [r?.temp_min, r?.temp_max]
    }
    expect(temps(-5, null)).toEqual([-5, null])
    expect(temps('5', 99)).toEqual([null, null])
    expect(temps(1.5, 20)).toEqual([null, 20])
    expect(temps(20, 5)).toEqual([null, null])
  })
})

describe('検索リンク', () => {
  it('キーワードごとに、エンコードしたURLを作る', () => {
    const [first, second] = buildSearchLinks(['白 シャツ', 'A&B/C?#'])
    expect(first.keyword).toBe('白 シャツ')
    expect(first.links.map((l) => l.url)).toEqual([
      'https://www.google.com/search?tbm=shop&q=%E7%99%BD%20%E3%82%B7%E3%83%A3%E3%83%84',
      'https://search.rakuten.co.jp/search/mall/%E7%99%BD%20%E3%82%B7%E3%83%A3%E3%83%84/',
      'https://www.uniqlo.com/jp/ja/search?q=%E7%99%BD%20%E3%82%B7%E3%83%A3%E3%83%84',
    ])
    for (const { url } of second.links) expect(url).toContain('A%26B%2FC%3F%23')
    expect(buildSearchLinks([])).toEqual([])
  })
  it('Googleレンズには画像のURLをエンコードして渡す', () => {
    expect(buildLensUrl('https://a.jp/1.jpg?x=1&y=2')).toBe(
      'https://lens.google.com/uploadbyurl?url=https%3A%2F%2Fa.jp%2F1.jpg%3Fx%3D1%26y%3D2',
    )
  })
})

describe('fillFromRecognition', () => {
  it('空のフォームにはすべて入れ、自信の低い項目に印を付ける', () => {
    const { next, rows } = fillFromRecognition(EMPTY, RESULT)
    expect(next).toEqual({
      name: 'adidas サンバOG', category: 'shoes', pattern: '無地', material: 'スエード', formality: '2',
      temp_min: '5', temp_max: '25',
      colors: ['グレー', '白'], season: ['spring', 'autumn'], brand: 'adidas',
    })
    expect(rows.every((r) => r.filled)).toBe(true)
    expect(rows.filter((r) => r.lowConfidence).map((r) => r.label)).toEqual(['素材', '季節'])
    expect(rows.find((r) => r.key === 'formality')?.value).toBe('カジュアル')
  })
  it('入力済みの項目は変えず、色と季節は重ねずに足す', () => {
    const current: FillTarget = {
      ...EMPTY, name: '自分の名前', brand: 'PUMA', colors: ['white', 'ネイビー'], season: ['秋'],
    }
    const { next, rows } = fillFromRecognition(current, RESULT)
    expect(next).toMatchObject({
      name: '自分の名前', brand: 'PUMA', category: 'shoes',
      colors: ['white', 'ネイビー', 'グレー'], season: ['秋', 'spring'],
    })
    expect(rows.filter((r) => !r.filled).map((r) => r.label)).toEqual(['名前', 'ブランド'])
    // 2回目は何も変わらない
    const again = fillFromRecognition(next, RESULT)
    expect(again.next).toEqual(next)
    expect(again.rows.some((r) => r.filled)).toBe(false)
  })
  it('読み取れなかった項目には触れず、表示もしない', () => {
    const nothing: RecognitionResult = {
      ...RESULT, name: null, category: null, colors: [], pattern: null, material: null, season: [],
      brand: null, formality: null, temp_min: null, temp_max: null,
    }
    expect(fillFromRecognition({ ...EMPTY, colors: ['白'] }, nothing)).toEqual({
      next: { ...EMPTY, colors: ['白'] },
      rows: [],
    })
  })
  it('気温は空いている側だけに入れ、上下が逆になるなら入れない', () => {
    const fill = (temp_min: string, temp_max: string) => {
      const { next } = fillFromRecognition({ ...EMPTY, temp_min, temp_max }, RESULT)
      return [next.temp_min, next.temp_max]
    }
    expect(fill('10', '')).toEqual(['10', '25'])
    expect(fill('30', '')).toEqual(['30', ''])
    expect(fill('0', '3')).toEqual(['0', '3'])
  })
  it('addToLists が false なら、色と季節も空のときだけ入れる', () => {
    const fill = (target: FillTarget) =>
      fillFromRecognition(target, RESULT, { addToLists: false }).next
    expect(fill({ ...EMPTY, colors: ['紺', 'ネイビー'] })).toMatchObject({
      colors: ['紺', 'ネイビー'], season: ['spring', 'autumn'],
    })
    expect(fill({ ...EMPTY, season: ['winter'] })).toMatchObject({
      colors: ['グレー', '白'], season: ['winter'],
    })
  })
})

it('読み直し: 特徴は新しい結果に替え、ほかは空のときだけ入れる。読めなかった特徴は残す', () => {
  const current: FillTarget = {
    name: '自分の名前', category: 'tops', pattern: 'チェック', material: 'ウール', formality: '5',
    temp_min: '-10', temp_max: '0', colors: ['黒'], season: ['winter'], brand: '',
  }
  expect(refreshFromRecognition(current, { ...RESULT, pattern: null, temp_max: null })).toEqual({
    ...current, material: 'スエード', formality: '2', temp_min: '5', temp_max: '', brand: 'adidas',
  })
})

it('失敗の文言と種類を受け取り、フォームでは手入力の案内を重ねずに足す', async () => {
  const http = (message: string, code = 'x') =>
    toRecognitionError(new FunctionsHttpError(Response.json({ error: { code, message } })))
  const notSet = 'AI認識はまだ設定されていません。手で入力して保存できます。'
  const error = await http(notSet, 'not_configured')
  expect(error).toMatchObject({ message: notSet, code: 'not_configured' })
  expect(withManualHint(error.message)).toBe(notSet)
  expect(withManualHint('混み合っています。')).toBe('混み合っています。下の欄に手で入力して保存できます。')
  expect((await toRecognitionError(null)).message).toContain('つながりませんでした')
  // 次の写真でも同じ失敗になるものだけ、一括登録を止める
  expect(isAiBlocked(error)).toBe(true)
  expect(isAiBlocked(await http('上限です。', 'rate_limited'))).toBe(true)
  expect(isAiBlocked(await http('服がありません。', 'not_recognized'))).toBe(false)
  expect(isAiBlocked(new Error('x'))).toBe(false)
})
