import { FunctionsHttpError } from '@supabase/supabase-js'
import { expect, it } from 'vitest'
import {
  describeCandidate,
  lacksCloseMatch,
  parseProducts,
  productsErrorMessage,
  suggestionDocument,
  toPickedProduct,
} from './products'

const CANDIDATE = {
  title: 'サンバ', url: 'https://www.shop.jp/1', shop: null, image_url: null, similarity: null,
}
const PHOTO = 'https://cdn.shop.jp/found.jpg'

it('見比べた候補の最高が低ければ、よく似た候補がないとみなす', () => {
  const lacks = (...scores: (number | null)[]) => lacksCloseMatch(scores.map((similarity) => ({ similarity })))
  for (const scores of [[0.4], [0.49, 0.3], [0.4, null]]) expect(lacks(...scores)).toBe(true)
  // 見比べていないことは別に知らせるので、二重に出さない
  for (const scores of [[], [null], [0.5], [0.3, 0.8, null]]) expect(lacks(...scores)).toBe(false)
})

it('候補の応答を確かめ、使えないものと重複を捨てる', () => {
  expect(parseProducts({ candidates: [] })).toEqual({ candidates: [], suggestions: [] })
  for (const body of [null, {}, 'x', { candidates: 'x' }]) expect(parseProducts(body)).toBeNull()
  expect(
    parseProducts({
      candidates: [
        null,
        { ...CANDIDATE, extra: 1 },
        CANDIDATE,
        { ...CANDIDATE, url: 'javascript:alert(1)' },
        { ...CANDIDATE, title: ' ' },
        { ...CANDIDATE, url: 'https://www.shop.jp/2', price: 100 }, // 以前の Edge Function の応答
      ],
    })?.candidates,
  ).toEqual([CANDIDATE, { ...CANDIDATE, url: 'https://www.shop.jp/2' }])
})

it('候補の画像は http(s) のURLだけを受け取り、なければ null にする', () => {
  const image = (image_url: unknown) =>
    parseProducts({ candidates: [{ ...CANDIDATE, image_url }] })?.candidates[0].image_url
  expect(image(` ${PHOTO} `)).toBe(PHOTO)
  for (const v of [undefined, null, '', 1, {}, 'x', 'javascript:alert(1)', 'data:image/png;base64,AA']) {
    expect(image(v)).toBeNull()
  }
})

it('似ている度は0〜1の数だけを受け取り、なければ null にする', () => {
  const similarity = (v: unknown) =>
    parseProducts({ candidates: [{ ...CANDIDATE, similarity: v }] })?.candidates[0].similarity
  expect([0, 0.82, 3, -1].map(similarity)).toEqual([0, 0.82, 1, 0])
  for (const v of [undefined, null, '0.8', NaN]) expect(similarity(v)).toBeNull()
})

it('Search Suggestions を受け取り、リンクが新しいタブで開く文書に、変えずに入れる', () => {
  const html = '<div><a href="https://g.test/?a=1&b=2">サンバ</a></div>'
  expect(parseProducts({ candidates: [], search_suggestions: [html, 1, ' ', null] })?.suggestions).toEqual([html])
  expect(parseProducts({ candidates: [], search_suggestions: html })?.suggestions).toEqual([])
  const doc = suggestionDocument(html)
  expect(doc).toContain(`<body>${html}</body>`)
  expect(doc).toContain('<base target="_blank">')
  expect(doc).toContain("default-src 'none'")
})

it('商品ページの内容を優先し、なければ検索時の情報を出す', () => {
  expect(describeCandidate(CANDIDATE, null)).toEqual({ title: 'サンバ', shop: 'shop.jp', image: null })
  const product = {
    url: CANDIDATE.url, name: '正式名称', brand: null, image_url: 'https://www.shop.jp/1.jpg',
    site_name: 'SHOP',
  }
  expect(describeCandidate(CANDIDATE, product)).toEqual({
    title: '正式名称', shop: 'SHOP', image: 'https://www.shop.jp/1.jpg',
  })

  // 写真は、商品ページになければ検索時のものを出す
  const found = { ...CANDIDATE, image_url: PHOTO }
  expect(describeCandidate(found, null).image).toBe(PHOTO)
  expect(describeCandidate(found, { ...product, image_url: null }).image).toBe(PHOTO)
  expect(describeCandidate(found, product).image).toBe('https://www.shop.jp/1.jpg')
})

it('取り込む内容は商品ページを優先し、読めなければ検索時の情報を使う', () => {
  const found = { ...CANDIDATE, shop: 'SHOP', image_url: PHOTO }
  expect(toPickedProduct(found, null)).toEqual({
    url: CANDIDATE.url, name: 'サンバ', brand: null, image_url: PHOTO, site_name: 'SHOP',
  })
  const product = {
    url: CANDIDATE.url, name: '正式名称', brand: null, image_url: 'https://www.shop.jp/1.jpg',
    site_name: null,
  }
  expect(toPickedProduct(found, product)).toEqual(product)
  expect(toPickedProduct(found, { ...product, image_url: null })).toEqual({ ...product, image_url: PHOTO })
})

it('失敗の文言は、理由とほかの探し方を伝える', async () => {
  const limited = new FunctionsHttpError(
    Response.json({ error: { code: 'rate_limited', message: '合わせて1日20回までです。' } }),
  )
  expect(await productsErrorMessage(limited)).toMatch(/^合わせて1日20回までです。下のリンクから/)
  expect(await productsErrorMessage(null)).toContain('つながりませんでした')
})
