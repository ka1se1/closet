// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// 本物の supabase-js を使い、HTTP の応答だけを差し替えて画面を動かす
vi.mock('./lib/image', () => ({ toUploadJpeg: async () => new Blob(['jpeg']) }))

const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'user@example.com', aud: 'authenticated' }
const b64 = (v: object) => btoa(JSON.stringify(v)).replace(/=/g, '')
const TOKEN = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: USER.id, exp: 4102444800 })}.c2ln`

type Call = { method: string; path: string; body: unknown }
type Handler = (call: Call) => { status?: number; body: unknown } | undefined

let root: Root
let calls: Call[]
let handler: Handler

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('scrollTo', () => {})
  URL.createObjectURL = () => 'blob:test'
  URL.revokeObjectURL = () => {}
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  calls = []
  handler = () => undefined
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input)
    const call: Call = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    }
    calls.push(call)
    const { status = 200, body } = handler(call) ?? { body: [] }
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  })
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
  localStorage.clear()
  vi.unstubAllGlobals()
})

function signIn() {
  localStorage.setItem(
    'sb-iieewuqomlyzpuywgais-auth-token',
    JSON.stringify({
      access_token: TOKEN,
      refresh_token: 'r',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: 4102444800,
      user: USER,
    }),
  )
}

async function open(hash: string) {
  window.history.replaceState(null, '', `/closet/${hash}`)
  vi.resetModules()
  const { default: App } = await import('./App')
  const container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
  await act(async () => root.render(<App />))
}

const pageText = () => document.body.textContent ?? ''
const waitFor = (check: () => void) =>
  act(() => vi.waitFor(check, { timeout: 2000, interval: 10 }))
const waitForText = (text: string) => waitFor(() => expect(pageText()).toContain(text))

async function click(label: string) {
  const el = [...document.querySelectorAll<HTMLElement>('button,a')].find(
    (e) => e.textContent?.trim() === label || e.getAttribute('aria-label') === label,
  )
  if (!el) throw new Error(`「${label}」が見つかりません`)
  await act(async () => el.click())
}

async function fill(label: string, value: string) {
  const el = [...document.querySelectorAll('label')]
    .find((l) => l.querySelector('.field-label')?.textContent?.startsWith(label))
    ?.querySelector<HTMLInputElement | HTMLSelectElement>('input,select')
  if (!el) throw new Error(`「${label}」の入力欄が見つかりません`)
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!
  await act(async () => {
    setter.call(el, value)
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  })
}

async function goTo(hash: string) {
  await act(async () => {
    window.location.hash = hash
    await new Promise((r) => setTimeout(r, 20))
  })
}

it('デモ: 一覧・検索・詳細・コーデを閲覧でき、書き込みは案内だけ出す', async () => {
  await open('#/demo')
  await waitForText('デモ表示中')
  expect(document.querySelectorAll('.card')).toHaveLength(9)

  const search = document.querySelector<HTMLInputElement>('.search input')!
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(search, 'navy')
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(document.querySelectorAll('.card')).toHaveLength(1)

  await click('ネイビーテーパードパンツをお気に入りに登録')
  await waitForText('デモでは保存できません')
  expect(document.querySelector('.heart')?.getAttribute('aria-pressed')).toBe('false')

  await goTo('#/demo/item/demo-2')
  for (const text of ['サンバOG', 'オールシーズン', '2026.12.30水', '¥15,400', '¥1,283']) {
    expect(pageText()).toContain(text)
  }
  await click('削除')
  await click('削除する')
  await waitFor(() =>
    expect(document.querySelector('dialog')?.textContent).toContain('デモでは保存できません'),
  )

  await goTo('#/demo/outfits')
  expect(pageText()).toContain('今日のコーデ')
  expect(pageText()).toContain('マッチ度 90%')
  const firstLook = [...document.querySelector('.look')!.children]
  expect(firstLook.map((a) => a.getAttribute('aria-label'))).toEqual([
    'グレーウールコート',
    '白オックスフォードシャツ',
    'ネイビーテーパードパンツ',
    '白レザースニーカー',
  ])
  await click('観戦の日')
  expect(document.querySelectorAll('.look')).toHaveLength(3)
  await goTo('#/demo/profile')
  expect(pageText()).toContain('デモを終了')
  expect(calls).toEqual([])
})

it('ログイン: 失敗の理由を日本語で出す', async () => {
  handler = () => ({ status: 400, body: { error_code: 'invalid_credentials', msg: 'Invalid' } })
  await open('#/')
  await waitForText('パスワードを忘れた方')
  await fill('メールアドレス', 'user@example.com')
  await fill('パスワード', 'wrong')
  await click('ログイン')
  await waitForText('メールアドレスかパスワードが違います')
})

it('再設定リンク: 新パスワード画面を出し、変更できる', async () => {
  handler = ({ path }) => (path === '/auth/v1/user' ? { body: USER } : undefined)
  await open(
    `#access_token=${TOKEN}&refresh_token=r&expires_in=3600&token_type=bearer&type=recovery`,
  )
  await waitForText('新しいパスワードを決めてください')
  expect(window.location.hash).toBe('')
  await fill('新しいパスワード', 'new-password')
  await fill('新しいパスワード（確認）', 'new-password')
  await click('パスワードを変更')
  await waitForText('パスワードを変更しました')
  expect(calls).toContainEqual(
    expect.objectContaining({
      method: 'PUT',
      path: '/auth/v1/user',
      body: expect.objectContaining({ password: 'new-password' }),
    }),
  )
})

it('再設定リンク: 期限切れなら理由を出し、URLを片付ける', async () => {
  await open('#error=access_denied&error_code=otp_expired&error_description=expired')
  await waitForText('リンクの有効期限が切れている')
  expect(window.location.hash).toBe('')
})

it('追加: DBに拒否されたら写真を片付け、再送すると保存される', async () => {
  signIn()
  let reject = true
  handler = ({ method, path, body }) => {
    if (path.startsWith('/storage/')) {
      return { body: method === 'DELETE' ? [{ name: 'x' }] : { Key: 'x', path: 'x', Id: 'x' } }
    }
    if (path === '/rest/v1/closet_items' && method === 'POST') {
      return reject
        ? { status: 403, body: { code: '42501', message: 'denied' } }
        : { status: 201, body: { ...(body as object), wear_count: 0, brands: null, item_tags: [] } }
    }
    return undefined
  }
  await open('#/new')
  await waitForText('アイテムを追加')
  await click('保存する')
  expect(pageText()).toContain('名前を入力してください')

  await fill('名前', 'テストシャツ')
  await fill('カテゴリ', 'tops')
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.png')] })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))

  await click('保存する')
  await waitForText('権限がありません')
  const upload = calls.find((c) => c.method === 'POST' && c.path.startsWith('/storage/'))!
  const objectPath = upload.path.replace('/storage/v1/object/item/', '')
  expect(objectPath).toMatch(new RegExp(`^${USER.id}/[0-9a-f-]{36}/\\d+\\.jpg$`))
  expect(calls).toContainEqual({
    method: 'DELETE',
    path: '/storage/v1/object/item',
    body: { prefixes: [objectPath] },
  })

  reject = false
  await click('保存する')
  await waitForText('着用回数')
  expect(window.location.hash).toMatch(/^#\/item\/[0-9a-f-]{36}$/)
  expect(pageText()).toContain('テストシャツ')
})

it('デモ: 着用を記録して取り消せる。コーデで同じ服を二重に数えない', async () => {
  await open('#/demo/item/demo-9')
  await waitForText('今日着た')
  await click('今日着た')
  await waitForText('今日の着用を記録しました')
  expect(pageText()).toContain('着用回数1回')
  await click('取り消す')
  await waitFor(() => expect(pageText()).toContain('着用回数0回'))

  await goTo('#/demo/item/demo-2')
  await click('今日着た')
  await waitForText('着用回数13回')
  await goTo('#/demo/outfits')
  await click('観戦の日')
  await click('今日着た')
  await waitForText('2点を記録しました（1点は今日すでに記録済み）')
  await goTo('#/demo/log')
  expect(pageText()).toContain('服の情報がない記録')
  expect(document.querySelectorAll('.log section')[0].querySelectorAll('.log-row')).toHaveLength(2)
  await goTo('#/demo/item/demo-2')
  expect(pageText()).toContain('着用回数13回')
  expect(calls).toEqual([])
})

it('デモ: コーデを作って編集し、削除できる', async () => {
  await open('#/demo/outfits/new')
  await waitForText('コーデを作る')
  await click('保存する')
  await waitForText('服を1点以上選んでください')
  await fill('コーデの名前', 'テストコーデ')
  await click('袴を選ぶ')
  await click('サンバOGを選ぶ')
  await click('保存する')
  await waitForText('マイコーデ')
  await click('テストコーデ')
  await click('編集')
  await waitForText('コーデを編集')
  await click('袴を選ぶ')
  expect(pageText()).toContain('服を選ぶ（1点）')
  await click('保存する')
  await waitForText('マイコーデ')
  await click('テストコーデ')
  await click('削除')
  await click('削除する')
  await waitForText('コーデを削除しました')
  expect(pageText()).not.toContain('テストコーデ')
})

it('デモ: 絞り込みと並べ替え、統計', async () => {
  await open('#/demo')
  await waitForText('絞り込み')
  await click('絞り込み')
  await fill('季節', 'winter')
  expect(document.querySelectorAll('.card')).toHaveLength(3)
  await click('お気に入りだけ')
  expect(document.querySelectorAll('.card')).toHaveLength(2)
  await click('絞り込みを解除')
  expect(document.querySelectorAll('.card')).toHaveLength(9)

  await goTo('#/demo/log/stats')
  for (const text of ['しばらく着ていない服', '1回あたりのコスト', '価格が未登録の4点', '色の偏り']) {
    expect(pageText()).toContain(text)
  }
})

it('提案: 天気から3案を出し、保存できる。帰属表示がある', async () => {
  handler = ({ path }) =>
    path === '/v1/forecast'
      ? {
          body: {
            daily: {
              weather_code: [0],
              temperature_2m_max: [10],
              temperature_2m_min: [2],
              precipitation_probability_max: [10],
            },
          },
        }
      : undefined
  await open('#/demo/outfits/suggest')
  await waitForText('3案目')
  expect(pageText()).toContain('東京快晴')
  expect(
    [...document.querySelectorAll('a')].find((a) => a.textContent === 'Weather data by Open-Meteo.com')
      ?.href,
  ).toBe('https://open-meteo.com/')
  // jsdom には位置情報がないので、許可されなかったときと同じ経路を通る
  await click('現在地を使う')
  await waitForText('東京の天気を使います')
  await waitForText('3案目')
  await click('コーデに保存')
  await waitForText('保存済み')
})

it('提案: 天気を取得できなくても、手で入れた気温で続けられる', async () => {
  handler = () => ({ status: 429, body: { error: true } })
  await open('#/demo/outfits/suggest')
  await waitForText('利用上限に達しています')
  await waitForText('1案目')
  expect(pageText()).not.toContain('Weather data by')
  await fill('最低気温', '99')
  expect(pageText()).toContain('気温を確認してください')
  await fill('最高気温', '35')
  await fill('最低気温', '27')
  await waitForText('最高35℃・最低27℃の日向け')
})

it('着用記録: 服とコーデを添えて送り、数え直した値を表示する', async () => {
  signIn()
  const row = {
    id: 'i1', user_id: USER.id, name: 'シャツ', category: 'tops', wear_count: 1,
    formality: null, temp_min: null, temp_max: null, purchase_price: null,
  }
  const wear = { id: 'w1', worn_on: '', item_id: 'i1', outfit_id: null, created_at: null }
  handler = ({ method, path, body }) => {
    if (path === '/rest/v1/closet_items') {
      const worn = calls.some((c) => c.method === 'POST' && c.path === '/rest/v1/wear_logs')
      return { body: [{ ...row, wear_count: worn ? 2 : 1, brands: null, item_tags: [] }] }
    }
    if (path === '/rest/v1/wear_logs' && method === 'POST') {
      wear.worn_on = (body as { worn_on: string }[])[0].worn_on
      return { status: 201, body: [wear] }
    }
    if (path === '/rest/v1/wear_logs') return { body: wear.worn_on ? [wear] : [] }
    return undefined
  }
  await open('#/item/i1')
  await waitForText('着用回数1回')
  await click('今日着た')
  await waitForText('着用回数2回')
  expect(calls).toContainEqual(
    expect.objectContaining({
      method: 'POST',
      path: '/rest/v1/wear_logs',
      body: [{ user_id: USER.id, item_id: 'i1', outfit_id: null, worn_on: wear.worn_on }],
    }),
  )
  expect(pageText()).toContain('今日の着用を記録済み')
})

it('URL取り込み: 空いている項目だけを埋め、失敗したら手入力を案内する', async () => {
  signIn()
  let ok = false
  handler = ({ path }) => {
    if (path !== '/functions/v1/import-url') return undefined
    if (!ok) return { status: 422, body: { error: { code: 'refused', message: 'サイト側に読み取りを断られました（403）。' } } }
    return {
      body: {
        product: {
          url: 'https://shop.jp/1', name: '商品名', brand: 'ACME', price: 1980, currency: 'JPY',
          image_url: 'https://shop.jp/1.jpg', site_name: 'SHOP',
        },
      },
    }
  }
  await open('#/new')
  await waitForText('商品ページURL')
  await fill('名前', '自分で付けた名前')
  const url = document.querySelector<HTMLInputElement>('#page-url')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(url, 'https://shop.jp/1')
    url.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('読み取る')
  await waitForText('断られました（403）。下の欄に手で入力して保存できます。')
  ok = true
  await click('読み取る')
  await waitForText('空いている項目に入れました')
  const values = [...document.querySelectorAll('input')].map((i) => i.value)
  expect(values).toEqual(expect.arrayContaining(['自分で付けた名前', 'ACME', '1980', 'SHOP']))
  expect(values).not.toContain('商品名')
})

const inputValues = () =>
  [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')].map((i) => i.value)

it('AI認識: 写真から空いている項目を埋め、商品ページで名前を確定し、タグも保存する', async () => {
  signIn()
  let configured = false
  handler = ({ method, path, body }) => {
    if (path === '/functions/v1/recognize-item') {
      if (!configured) {
        return { status: 503, body: { error: { code: 'not_configured', message: 'AI認識はまだ設定されていません。手で入力して保存できます。' } } }
      }
      return {
        body: {
          recognition: {
            name: 'AIの名前', category: 'onepiece', colors: ['紺'], pattern: '無地', material: 'ウール',
            season: ['winter'], brand: 'AI BRAND', formality: 3,
            tags: [{ tag: 'Aライン', confidence: 0.8 }], search_keywords: ['紺 ワンピース'],
            confidence: { name: 0.9, material: 0.3 },
          },
        },
      }
    }
    if (path === '/functions/v1/import-url') {
      return { body: { product: { url: 'https://shop.jp/1', name: '商品名', brand: 'ACME', price: 1980, currency: 'JPY' } } }
    }
    if (path.startsWith('/storage/')) return { body: { Key: 'x', path: 'x', Id: 'x' } }
    if (path === '/rest/v1/brands' && method === 'POST') return { status: 201, body: { id: 'b1', name: 'ACME' } }
    if (path === '/rest/v1/closet_items' && method === 'POST') {
      return {
        status: 201,
        body: {
          ...(body as object), wear_count: 0, brands: { name: 'ACME' },
          item_tags: [{ tag: '手入力', source: 'manual' }, { tag: '古いタグ', source: 'ai' }],
        },
      }
    }
    if (path === '/rest/v1/item_tags' && method === 'POST') {
      return { status: 403, body: { code: '42501', message: 'denied' } }
    }
    return undefined
  }
  await open('#/new')
  await waitForText('Gemini APIに送信されます')
  const button = () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'AIで認識')!
  expect(button().disabled).toBe(true)
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.png')] })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
  expect(button().disabled).toBe(false)

  await click('AIで認識')
  await waitForText('まだ設定されていません')
  configured = true
  await fill('素材', 'リネン')
  await click('AIで認識')
  await waitForText('AIの認識結果')
  expect(calls.findLast((c) => c.path === '/functions/v1/recognize-item')!.body).toEqual({
    image: { mime_type: 'image/jpeg', data: btoa('jpeg') },
  })
  expect(inputValues()).toEqual(expect.arrayContaining(['AIの名前', 'onepiece', 'リネン', 'AI BRAND']))
  expect(pageText()).toContain('自信低め')
  expect(pageText()).not.toContain('Googleレンズ') // 未保存の写真には公開URLがない
  const shop = document.querySelector<HTMLAnchorElement>('.search-links a')!
  expect([shop.target, shop.rel]).toEqual(['_blank', 'noopener noreferrer'])

  // AIが入れたままの名前とブランドは、商品ページのものに置き換わる
  const url = document.querySelector<HTMLInputElement>('#page-url')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(url, 'https://shop.jp/1')
    url.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('読み取る')
  await waitForText('空いている項目に入れました')
  expect(inputValues()).toEqual(expect.arrayContaining(['商品名', 'ACME', '1980', 'リネン']))

  // 自動では保存しない。タグの保存に失敗しても、服は保存される
  expect(calls.some((c) => c.path === '/rest/v1/closet_items' && c.method === 'POST')).toBe(false)
  await click('保存する')
  await waitForText('特徴タグは保存できませんでした')
  expect(window.location.hash).toMatch(/^#\/item\//)
  expect(pageText()).not.toContain('古いタグ')
  const tagCalls = calls.filter((c) => c.path === '/rest/v1/item_tags')
  expect(tagCalls.map((c) => c.method)).toEqual(['DELETE', 'POST'])
  expect(tagCalls[1].body).toEqual([
    { item_id: window.location.hash.replace('#/item/', ''), tag: 'Aライン', confidence: 0.8, source: 'ai' },
  ])
})

it('デモ: 写真を選ばなくても、見本と分かる形でAI認識を試せる', async () => {
  await open('#/demo/new')
  await waitForText('見本の結果を入れます')
  await click('AIで認識')
  await waitForText('実際にAIが認識したものではありません')
  expect(inputValues()).toEqual(expect.arrayContaining(['shoes', 'スエード', 'adidas']))
  expect(calls).toEqual([])
})

it('Googleログイン: 未設定なら、移動せずに知らせる', async () => {
  handler = ({ path }) =>
    path === '/auth/v1/settings' ? { body: { external: { google: false } } } : undefined
  await open('#/')
  await waitForText('Googleでログイン')
  await click('Googleでログイン')
  await waitForText('Googleログインはまだ設定されていません')
})

it('Googleログイン: 登録のないアカウントで戻ってきたら理由を出し、URLを片付ける', async () => {
  sessionStorage.setItem('closet:oauth', '1')
  const error = 'error=access_denied&error_code=signup_disabled&error_description=x'
  await open(`?${error}#${error}`)
  await waitForText('利用者が見つかりません')
  expect(window.location.hash + window.location.search).toBe('')
})

const CODE = 'aB3_-'.repeat(8)
const PARTNER = '22222222-2222-4222-8222-222222222222'
const partnerRow = {
  link_id: 'l1', user_id: PARTNER, display_name: 'はな', accepted_at: '2026-12-31T00:00:00Z',
}

it('デモ: パートナーのクローゼットを閲覧だけでき、解除すると見えなくなる', async () => {
  await open('#/demo/profile')
  await waitForText('サンプルパートナー')
  expect(pageText()).not.toContain('プラン')
  await click('招待リンクを作る')
  await waitFor(() =>
    expect(document.querySelector<HTMLInputElement>('.copy-row input[readonly]')?.value).toMatch(
      /\/#\/demo\/invite\/[\w-]{43}$/,
    ),
  )
  await click('この招待を取り消す')
  expect(document.querySelector('input[readonly]')).toBeNull()

  await goTo('#/demo/partner/demo-partner')
  await waitForText('閲覧のみ')
  expect(document.querySelectorAll('.card')).toHaveLength(5)
  expect(document.querySelectorAll('.card a, .card button')).toHaveLength(0)
  await click('コーデ')
  const tabs = [...document.querySelectorAll<HTMLElement>('.partner .segments button')]
  await act(async () => tabs[1].click())
  await click('年末のおでかけ')
  expect(document.querySelector('.look')?.children).toHaveLength(4)
  expect(document.querySelector('.look a')).toBeNull()
  await act(async () =>
    document.querySelectorAll<HTMLElement>('.partner .segments button')[2]?.click(),
  )
  expect(pageText()).toContain('ボルドーカーディガン')
  expect(pageText()).not.toContain('今日着た')

  await goTo('#/demo/profile')
  await waitForText('サンプルパートナー')
  await click('「サンプルパートナー」との共有を解除')
  await click('共有をやめる')
  await waitForText('まだ共有している相手はいません')
  await goTo('#/demo/partner/demo-partner')
  await waitForText('このクローゼットは共有されていません')
  expect(calls).toEqual([])
})

it('共有: 自分と招待コードだけを送って招待し、行を消して解除する', async () => {
  signIn()
  let linked = true
  handler = ({ method, path, body }) => {
    if (path === '/rest/v1/shared_partners') return { body: linked ? [partnerRow] : [] }
    if (path !== '/rest/v1/friend_links') return undefined
    if (method === 'DELETE') linked = false
    if (method !== 'POST') return { body: [] }
    const { invite_code } = body as { invite_code: string }
    return { status: 201, body: { id: 'i1', invite_code, expires_at: '2099-01-01T00:00:00Z' } }
  }
  await open('#/profile')
  await waitForText('はな')
  await click('招待リンクを作る')
  await waitForText('2099.01.01 まで')
  expect(calls.find((c) => c.method === 'POST' && c.path === '/rest/v1/friend_links')?.body).toEqual({
    requester_id: USER.id,
    invite_code: expect.stringMatching(/^[\w-]{43}$/),
  })
  await click('「はな」との共有を解除')
  await click('共有をやめる')
  await waitForText('共有を解除しました')
  expect(pageText()).toContain('まだ共有している相手はいません')
})

it('招待: ログイン中なら承認して相手の画面へ進む。使えない招待は理由を出す', async () => {
  signIn()
  let ok = false
  handler = ({ path }) => {
    if (path === '/rest/v1/rpc/accept_invite') {
      return ok ? { body: PARTNER } : { status: 400, body: { code: 'CL001', message: 'x' } }
    }
    if (path === '/rest/v1/shared_partners') return { body: [partnerRow] }
    return undefined
  }
  await open('#/invite/short')
  await waitForText('この招待リンクは正しくありません')
  await goTo(`#/invite/${CODE}`)
  await click('承認して共有する')
  await waitForText('招待が無効か、期限が切れています')
  ok = true
  await click('承認して共有する')
  await waitForText('閲覧のみ')
  expect(window.location.hash).toBe(`#/partner/${PARTNER}`)
  expect(calls).toContainEqual(
    expect.objectContaining({ path: '/rest/v1/rpc/accept_invite', body: { code: CODE } }),
  )
})

it('招待: 未ログインなら登録し、そのままログインする。登録の失敗は理由を出す', async () => {
  let ok = false
  handler = ({ path }) => {
    if (path === '/functions/v1/invite-signup') {
      return ok
        ? { status: 201, body: { ok: true } }
        : { status: 400, body: { error: { code: 'invalid_invite', message: '招待リンクが無効です。' } } }
    }
    if (path === '/auth/v1/token') {
      return {
        body: { access_token: TOKEN, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, user: USER },
      }
    }
    if (path === '/rest/v1/shared_partners') return { body: [partnerRow] }
    return undefined
  }
  await open(`#/invite/${CODE}`)
  await waitForText('共有に招待されています')
  await click('アカウントを持っている方はログイン')
  await waitForText('招待を承認する画面に進みます')
  await click('新しく登録する')
  await fill('表示名', 'はな')
  await fill('メールアドレス', 'new@example.com')
  await fill('パスワード', 'short')
  await click('登録して共有を始める')
  await waitForText('8文字以上にしてください')
  await fill('パスワード', 'long-password')
  await click('登録して共有を始める')
  await waitForText('招待リンクが無効です')
  ok = true
  await click('登録して共有を始める')
  await waitForText('登録して、共有を始めました')
  await waitForText('から共有中')
  expect(window.location.hash).toBe('#/profile')
  expect(calls).toContainEqual(
    expect.objectContaining({
      path: '/functions/v1/invite-signup',
      body: {
        invite_code: CODE, email: 'new@example.com', password: 'long-password', display_name: 'はな',
      },
    }),
  )
})
