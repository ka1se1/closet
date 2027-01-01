import { FunctionsHttpError } from '@supabase/supabase-js'
import { expect, it } from 'vitest'
import { describeCandidate, parseProducts, productsErrorMessage, suggestionDocument } from './products'

const CANDIDATE = { title: 'サンバ', url: 'https://www.shop.jp/1', shop: null, price: 15400 }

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
        { ...CANDIDATE, url: 'https://www.shop.jp/2', price: '100' },
      ],
    })?.candidates,
  ).toEqual([CANDIDATE, { ...CANDIDATE, url: 'https://www.shop.jp/2', price: null }])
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

it('商品ページの内容を優先し、なければ検索時の情報と分かるように出す', () => {
  expect(describeCandidate(CANDIDATE, null)).toEqual({
    title: 'サンバ', shop: 'shop.jp', price: '¥15,400（検索時の情報）', image: null,
  })
  const product = {
    url: CANDIDATE.url, name: '正式名称', brand: null, image_url: 'https://www.shop.jp/1.jpg',
    price: 12000, currency: 'JPY', site_name: 'SHOP',
  }
  expect(describeCandidate(CANDIDATE, product)).toEqual({
    title: '正式名称', shop: 'SHOP', price: '¥12,000', image: 'https://www.shop.jp/1.jpg',
  })
})

it('失敗の文言は、理由とほかの探し方を伝える', async () => {
  const limited = new FunctionsHttpError(
    Response.json({ error: { code: 'rate_limited', message: '合わせて1日20回までです。' } }),
  )
  expect(await productsErrorMessage(limited)).toMatch(/^合わせて1日20回までです。下のリンクから/)
  expect(await productsErrorMessage(null)).toContain('つながりませんでした')
})
