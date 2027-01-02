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
/** binary なら、JSON にせず application/octet-stream で返す */
type Handler = (call: Call) => { status?: number; body: unknown; binary?: boolean } | undefined

let root: Root
let calls: Call[]
let handler: Handler
/** true の間は圏外。通信はすべて失敗する */
let disconnected = false

beforeEach(() => {
  disconnected = false
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => !disconnected })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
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
    if (disconnected) throw new TypeError('Failed to fetch')
    const url = new URL(input instanceof Request ? input.url : input)
    const call: Call = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    }
    calls.push(call)
    const { status = 200, body, binary = false } = handler(call) ?? { body: [] }
    return new Response(binary ? String(body) : JSON.stringify(body), {
      status,
      headers: { 'content-type': binary ? 'application/octet-stream' : 'application/json' },
    })
  })
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function signIn(expires_at = 4102444800) {
  localStorage.setItem(
    'sb-iieewuqomlyzpuywgais-auth-token',
    JSON.stringify({
      access_token: TOKEN,
      refresh_token: 'r',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at,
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
  const labels = [...document.querySelectorAll('label')]
  const textOf = (l: Element) => l.querySelector('.field-label')?.textContent
  // 「ブランド」と「ブランド・モデル名のヒント」を取り違えないよう、同じ名前のものを優先する
  const el = (labels.find((l) => textOf(l) === label) ?? labels.find((l) => textOf(l)?.startsWith(label)))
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
  vi.setSystemTime('2027-01-01T03:00:00Z') // 見本の「今日のコーデ」を作った日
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
  for (const text of ['サンバOG', 'オールシーズン', '2026.12.30水']) {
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
  // なくした列を送ると、0008 の適用後に保存できなくなる
  const sent = calls.findLast((c) => c.path === '/rest/v1/closet_items' && c.method === 'POST')!.body
  expect(Object.keys(sent as object).filter((key) => /^(purchase|resale)_/.test(key))).toEqual([])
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
  for (const text of ['しばらく着ていない服', 'カテゴリの偏り', '色の偏り']) {
    expect(pageText()).toContain(text)
  }
})

/** 購入情報の画面に出ていた言葉と金額 */
const PURCHASE_TEXT = /購入|価格|コスト|1回あたり|[¥￥]|\d円/

it('購入情報: 詳細・フォーム・統計・並べ替え・共有の説明のどこにも出さない', async () => {
  await open('#/demo')
  for (const [hash, text] of [
    ['#/demo', '最後に着た日が古い順'],
    ['#/demo/item/demo-2', '着用回数'],
    ['#/demo/item/demo-2/edit', 'アイテムを編集'],
    ['#/demo/new', '基本情報'],
    ['#/demo/new/bulk', '写真をまとめて登録'],
    ['#/demo/log', '統計'],
    ['#/demo/log/stats', '色の偏り'],
    ['#/demo/profile', '見えないもの'],
  ]) {
    await goTo(hash)
    await waitForText(text)
    expect(pageText(), hash).not.toMatch(PURCHASE_TEXT)
    expect(document.querySelector('input[type=date]'), hash).toBeNull()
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
    formality: null, temp_min: null, temp_max: null,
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
  await waitForText('名前・ブランドを読み取り、空いている項目に入れました')
  const values = [...document.querySelectorAll('input')].map((i) => i.value)
  expect(values).toEqual(expect.arrayContaining(['自分で付けた名前', 'ACME']))
  // 以前の Edge Function が価格を返しても、価格と店の名前は入れない
  for (const unused of ['商品名', '1980', 'SHOP']) expect(values).not.toContain(unused)
  expect(pageText()).not.toMatch(PURCHASE_TEXT)
  expect(values).toContain('https://shop.jp/1.jpg')
  expect(pageText()).toContain('画像は「サイトの画像」に入れました')
  expect(pressed('サイトの画像')).toBe('true')
})

const pressed = (label: string) =>
  document.querySelector(`[aria-label="${label}をメインにする"]`)?.getAttribute('aria-pressed')

async function choosePhoto() {
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.png')], configurable: true })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
}

const RECOGNIZE = '/functions/v1/recognize-item'
const recognizeCalls = () => calls.filter((c) => c.path === RECOGNIZE)
const findButton = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)

it('画像の選択: サイトの画像をメインにすると、認識も保存もその画像になる', async () => {
  signIn()
  handler = ({ method, path, body }) => {
    if (path === '/functions/v1/import-url') return { body: 'image-bytes', binary: true }
    if (path === RECOGNIZE) {
      return { body: { recognition: { name: 'AIの名前', tags: [{ tag: '無地', confidence: 0.9 }] } } }
    }
    if (path.startsWith('/storage/')) return { body: { Key: 'x', path: 'x', Id: 'x' } }
    if (path === '/rest/v1/closet_items' && method === 'POST') {
      return { status: 201, body: { ...(body as object), wear_count: 0, brands: null, item_tags: [] } }
    }
    return undefined
  }
  await open('#/new')
  await waitForText('アイテムを追加')
  await fill('名前', 'テストシャツ')
  await fill('カテゴリ', 'tops')
  await choosePhoto()
  await fill('画像URL', 'https://shop.jp/1.jpg')
  // 後から足しても、先に選んだほうがメインのまま
  expect([pressed('自分の写真'), pressed('サイトの画像')]).toEqual(['true', 'false'])

  await click('サイトの画像をメインにする')
  expect([pressed('自分の写真'), pressed('サイトの画像')]).toEqual(['false', 'true'])
  await click('AIで商品候補を探す')
  await waitForText('AIの認識結果')
  // メインを変えると、前の画像の認識結果は消える
  await click('自分の写真をメインにする')
  expect(pageText()).not.toContain('AIの認識結果')
  await click('サイトの画像をメインにする')

  await click('保存する')
  await waitForText('着用回数')
  // 捨てた結果は使わず、保存するときに、いまのメインの画像を読み取る
  expect(recognizeCalls()).toHaveLength(2)
  // 認識のときに取得した画像を、保存でも使う
  const fetched = calls.filter((c) => c.path === '/functions/v1/import-url')
  expect(fetched.map((c) => c.body)).toEqual([{ image_url: 'https://shop.jp/1.jpg' }])
  const uploads = calls.filter((c) => c.method === 'POST' && c.path.startsWith('/storage/'))
  expect(uploads).toHaveLength(1)
  expect(calls.find((c) => c.method === 'POST' && c.path === '/rest/v1/closet_items')?.body).toMatchObject({
    image_url: 'https://shop.jp/1.jpg',
    image_path: uploads[0].path.replace('/storage/v1/object/item/', ''),
  })
  expect(uploads[0].path).toMatch(/-site\.jpg$/)
})

const STORED = {
  id: 'i1', user_id: USER.id, name: 'シャツ', category: 'tops', wear_count: 0,
  formality: null, temp_min: null, temp_max: null,
  image_path: `${USER.id}/i1/1.jpg`, image_url: 'https://shop.jp/1.jpg', brands: null, item_tags: [],
}

const countGets = (path: string) => calls.filter((c) => c.method === 'GET' && c.path === path).length

/**
 * 保存済みの服を編集する。サイトの画像の取り込みは必ず失敗する。
 * latest は、画面を開いたあとにほかの端末で変わった行。null なら削除された
 */
function editStored(images: Partial<typeof STORED> | object = {}, latest?: object | null) {
  const opened = { ...STORED, ...images }
  signIn()
  handler = ({ method, path, body }) => {
    if (path === '/functions/v1/import-url') {
      return { status: 422, body: { error: { code: 'refused', message: '断られました。' } } }
    }
    if (path.startsWith('/storage/')) return { body: [{ name: 'x' }] }
    if (path === '/rest/v1/closet_items') {
      const changed = latest !== undefined && countGets(path) > 1
      if (changed && latest === null) return { body: [] }
      const row = changed ? { ...opened, ...latest } : opened
      return { body: method === 'PATCH' ? { ...row, ...(body as object) } : [row] }
    }
    return undefined
  }
  return open('#/item/i1/edit')
}
const writes = () =>
  calls.filter((c) => /^\/(rest|storage)\//.test(c.path) && c.method !== 'GET')
const patchBody = () => calls.find((c) => c.method === 'PATCH')?.body
/** 保存済みの写真への書き込み。AIに渡すための読み込み（GET）は含めない */
const storageCalls = () =>
  writes().filter((c) => c.path.startsWith('/storage/')).map((c) => [c.method, c.body])

/** 読み取り済みで、項目がそろっている服。画像を変えなければ、保存でAIを使わない */
const COMPLETE = {
  colors: ['白'], season: ['summer'], pattern: '無地', material: '綿', formality: 2,
  temp_min: 20, temp_max: 30,
}

it('画像の選択: サイトの画像を取り込めなければ、保存を中止して自分の写真を残す', async () => {
  await editStored()
  await waitForText('自分の写真（保存済み）')
  expect(pressed('自分の写真（保存済み）')).toBe('true')
  await click('サイトの画像をメインにする')
  expect(pageText()).toContain('保存済みの自分の写真は削除され')
  await fill('ブランド', '(new)')
  await fill('新しいブランド名', 'ACME')
  await click('保存する')
  await waitForText('保存済みの写真は残してあります')
  expect(window.location.hash).toBe('#/item/i1/edit')
  // ブランドの追加も含めて、何も書き込まない
  expect(calls.filter((c) => c.path.startsWith('/rest/') && c.method !== 'GET')).toEqual([])
  expect(storageCalls()).toEqual([])
})

it('画像の選択: 保存済みの写真がなければ、取り込めなくても保存し、直接表示すると知らせる', async () => {
  await editStored({ image_path: null })
  await waitForText('アイテムを編集')
  expect(pressed('サイトの画像')).toBe('true')
  await fill('名前', '新しい名前')
  await click('保存する')
  await waitForText('取り込めなかったため')
  // 画像は変えていないので、image_path も image_url も送らない
  expect(patchBody()).toEqual({ name: '新しい名前' })
  expect(storageCalls()).toEqual([])
})

it('画像の選択: 保存済みがサイトの画像なら、別の画像を取り込めなくても保存する', async () => {
  const image_path = `${USER.id}/i1/1-site.jpg`
  await editStored({ image_path })
  await waitForText('アイテムを編集')
  await fill('画像URL', 'https://shop.jp/2.jpg')
  await click('保存する')
  await waitForText('取り込めなかったため')
  expect(patchBody()).toMatchObject({ image_path: null, image_url: 'https://shop.jp/2.jpg' })
  expect(storageCalls()).toEqual([['DELETE', { prefixes: [image_path] }]])
})

it.each([
  ['写真あり', {}],
  ['写真なし', { image_path: null, image_url: null }],
])('編集: 写真を変えなければ image_path を送らず、写真も消さない（%s）', async (_, images) => {
  await editStored(images)
  await waitForText('アイテムを編集')
  await fill('名前', '新しい名前')
  await click('保存する')
  await waitForText('着用回数')
  expect(patchBody()).toMatchObject({ name: '新しい名前' })
  expect(patchBody()).not.toHaveProperty('image_path')
  expect(storageCalls()).toEqual([])
})

it('編集: 写真を外すと image_path を空にし、ファイルも消す', async () => {
  await editStored({ image_url: null })
  await waitForText('自分の写真（保存済み）')
  await click('自分の写真を外す')
  await click('保存する')
  await waitForText('着用回数')
  expect(patchBody()).toMatchObject({ image_path: null })
  expect(storageCalls()).toEqual([['DELETE', { prefixes: [STORED.image_path] }]])
})

it('古い画面: 変えた項目だけを送り、ほかの端末で変えた項目は新しい値を表示する', async () => {
  await editStored({ colors: ['紺', 'ネイビー'] }, { name: '別端末の名前', material: '綿' })
  await waitForText('アイテムを編集')
  await fill('サイズ', 'L')
  await click('保存する')
  await waitForText('着用回数')
  expect(patchBody()).toEqual({ size: 'L' })
  expect(pageText()).toContain('別端末の名前')
})

it('古い画面: 何も変えずに保存したら、何も書き込まない', async () => {
  await editStored()
  await waitForText('アイテムを編集')
  await click('保存する')
  await waitForText('着用回数')
  expect(writes()).toEqual([])
})

it('古い画面: ブランドは、名前を変えたときだけ送る', async () => {
  await editStored({ brand_id: 'b1', brands: { name: 'ACME' } })
  await waitForText('アイテムを編集')
  await fill('ブランド', '')
  await click('保存する')
  await waitForText('着用回数')
  expect(patchBody()).toEqual({ brand_id: null })
})

it('古い画面: 服がほかの端末で消えていたら、理由を出して何も書き込まない', async () => {
  await editStored({}, null)
  await waitForText('アイテムを編集')
  await fill('ブランド', '(new)')
  await fill('新しいブランド名', 'ACME')
  await choosePhoto()
  await click('保存する')
  await waitForText('ほかの端末などで削除されています')
  expect(window.location.hash).toBe('#/item/i1/edit')
  expect(writes()).toEqual([])
})

it('古い画面: 写真なし・画像URLありで開いていても、別の端末で足した写真を残す', async () => {
  await editStored({ ...COMPLETE, image_path: null }, { image_path: `${USER.id}/i1/2.jpg` })
  await waitForText('アイテムを編集')
  await fill('名前', '新しい名前')
  await click('保存する')
  await waitForText('着用回数')
  expect(patchBody()).toEqual({ name: '新しい名前' })
  expect(calls.some((c) => c.path === '/functions/v1/import-url')).toBe(false)
  expect(storageCalls()).toEqual([])
})

it('古い画面: 写真を差し替えても、別の端末が入れた新しいファイルは消さない', async () => {
  await editStored({}, { image_path: `${USER.id}/i1/2.jpg` })
  await waitForText('アイテムを編集')
  await choosePhoto()
  await click('保存する')
  await waitForText('着用回数')
  expect(patchBody()).toEqual({ image_path: expect.stringMatching(/\/i1\/\d+\.jpg$/) })
  expect(storageCalls().map(([method]) => method)).toEqual(['POST'])
})

it('古い画面: コーデも変えた分だけを送り、別の端末で足した服を消さない', async () => {
  signIn()
  const items = ['i1', 'i2', 'i3', 'i4'].map((id) => ({ ...STORED, id, name: `服${id}` }))
  const row = {
    id: 'o1', user_id: USER.id, name: '街歩き', scene: '休日', weather: null, reason: null, score: null,
    ai_generated: false, created_at: '2026-12-20T03:00:00Z',
  }
  const member = (item_id: string) => ({ item_id, role: 'top' })
  let gone = false
  handler = ({ method, path, body }) => {
    if (path === '/rest/v1/closet_items') return { body: items }
    if (path !== '/rest/v1/outfits') return undefined
    if (method === 'PATCH') return { body: { ...row, scene: '別端末のシーン', ...(body as object) } }
    if (countGets(path) === 1) return { body: [{ ...row, outfit_items: [member('i1'), member('i2')] }] }
    if (gone) return { body: [] }
    return {
      body: [{ ...row, scene: '別端末のシーン', outfit_items: ['i1', 'i2', 'i4'].map(member) }],
    }
  }
  await open('#/outfits/o1/edit')
  await waitForText('コーデを編集')
  await fill('コーデの名前', '新しい名前')
  await click('服i2を選ぶ')
  await click('服i3を選ぶ')
  gone = true
  await click('保存する')
  await waitForText('このコーデは、ほかの端末などで削除されています')
  expect(writes()).toEqual([])

  gone = false
  await click('保存する')
  await waitForText('マイコーデ')
  expect(writes().map((c) => [c.method, c.path, c.body])).toEqual([
    ['PATCH', '/rest/v1/outfits', { name: '新しい名前' }],
    ['POST', '/rest/v1/outfit_items', [{ item_id: 'i3', role: 'top', outfit_id: 'o1' }]],
    ['DELETE', '/rest/v1/outfit_items', null],
  ])
  await click('新しい名前')
  expect(pageText()).toContain('別端末のシーン')
  const look = [...document.querySelector('.look')!.children].map((a) => a.getAttribute('aria-label'))
  expect(look).toEqual(['服i1', '服i4', '服i3'])
})

/** 画面に戻ってきたことにする */
const comeBack = () =>
  act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise((r) => setTimeout(r, 20))
  })
const loads = () => countGets('/rest/v1/ai_recommendations')
const MINUTE = 60_000

it('読み直し: 5分以上たって戻ると最新にする。失敗しても今の表示を保ち、次に試す', async () => {
  signIn()
  let name = 'シャツ'
  let fail = false
  handler = ({ path }) => {
    if (path !== '/rest/v1/closet_items') return undefined
    return fail ? { status: 400, body: { message: 'x' } } : { body: [{ ...STORED, name }] }
  }
  const start = Date.now()
  await open('#/')
  await waitForText('シャツ')
  name = '別端末の名前'
  vi.setSystemTime(start + 4 * MINUTE)
  await comeBack()
  expect(loads()).toBe(1)

  vi.setSystemTime(start + 6 * MINUTE)
  fail = true
  await comeBack()
  expect(loads()).toBe(2)
  expect(pageText()).toContain('シャツ')

  fail = false
  await comeBack()
  await waitForText('別端末の名前')
  await comeBack()
  expect(loads()).toBe(3)
})

it('読み直し: 編集中に値が変わったり行が消えたりしても、入力を保ち、変えた項目だけを送る', async () => {
  signIn()
  let rows: object[] = [STORED]
  handler = ({ method, path, body }) => {
    if (path !== '/rest/v1/closet_items') return undefined
    return { body: method === 'PATCH' ? { ...rows[0], ...(body as object) } : rows }
  }
  const start = Date.now()
  await open('#/item/i1/edit')
  await waitForText('アイテムを編集')
  await fill('サイズ', 'L')

  rows = []
  vi.setSystemTime(start + 6 * MINUTE)
  await comeBack()
  expect(loads()).toBe(2)
  expect(inputValues()).toEqual(expect.arrayContaining(['シャツ', 'L']))
  await click('保存する')
  await waitForText('ほかの端末などで削除されています')

  rows = [{ ...STORED, name: '別端末の名前' }]
  vi.setSystemTime(start + 12 * MINUTE)
  await comeBack()
  expect(loads()).toBe(3)
  expect(inputValues()).toEqual(expect.arrayContaining(['シャツ', 'L']))
  await click('保存する')
  await waitForText('着用回数')
  expect(patchBody()).toEqual({ size: 'L' })
  expect(pageText()).toContain('別端末の名前')
})

it('読み直し: 待っている間に保存したら、それより古い結果で戻さない', async () => {
  signIn()
  let release = () => {}
  const start = Date.now()
  handler = ({ method, path }) => {
    if (path !== '/rest/v1/closet_items') return undefined
    return { body: method === 'PATCH' ? { id: 'i1' } : [{ ...STORED, favorite: false }] }
  }
  await open('#/')
  await waitForText('シャツ')
  const respond = window.fetch
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const res = await respond(input, init)
    if (String(input).includes('ai_recommendations')) await new Promise<void>((r) => (release = r))
    return res
  })
  vi.setSystemTime(start + 6 * MINUTE)
  await comeBack()
  expect(loads()).toBe(2)
  await click('シャツをお気に入りに登録')
  await act(async () => {
    release()
    await new Promise((r) => setTimeout(r, 20))
  })
  expect(document.querySelector('.heart')?.getAttribute('aria-pressed')).toBe('true')
})

it('読み直し: デモでは、試した内容が残る', async () => {
  const start = Date.now()
  await open('#/demo/item/demo-9')
  await waitForText('今日着た')
  await click('今日着た')
  await waitForText('着用回数1回')
  vi.setSystemTime(start + 6 * MINUTE)
  await comeBack()
  expect(pageText()).toContain('着用回数1回')
})

/** 確認には answer で答える */
function stubConfirm(answer: boolean) {
  const confirm = vi.fn(() => answer)
  vi.stubGlobal('confirm', confirm)
  return confirm
}
/** 再読み込みやタブを閉じる操作で、ブラウザが確認を出すか */
const warnsOnUnload = () => {
  const e = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(e)
  return e.defaultPrevented
}

it.each([
  ['アイテム', '#/demo/new', '名前'],
  ['コーデ', '#/demo/outfits/new', 'コーデの名前'],
])('離脱の確認: 未保存の変更があるときだけ確認する（%s）', async (_, hash, label) => {
  let confirm = stubConfirm(false)
  await open(hash)
  await waitForText('キャンセル')
  expect(warnsOnUnload()).toBe(false)
  await click('記録')
  await waitFor(() => expect(window.location.hash).toBe('#/demo/log'))
  expect(confirm).not.toHaveBeenCalled()

  await goTo(hash)
  await fill(label, 'テスト')
  expect(warnsOnUnload()).toBe(true)
  for (const link of ['記録', '戻る', 'キャンセル']) await click(link)
  expect(confirm).toHaveBeenCalledTimes(3)
  expect(window.location.hash).toBe(hash)
  expect(inputValues()).toContain('テスト')

  // 元に戻せば、変更なしとして扱う
  await fill(label, '')
  expect(warnsOnUnload()).toBe(false)
  await fill(label, 'テスト')

  confirm = stubConfirm(true)
  await click('記録')
  await waitFor(() => expect(window.location.hash).toBe('#/demo/log'))
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(warnsOnUnload()).toBe(false)
})

it('離脱の確認: AIが入れた内容も未保存とみなし、外部リンクと同じ画面へのリンクでは確認しない', async () => {
  const confirm = stubConfirm(false)
  await open('#/demo/new')
  await waitForText('見本の結果を入れます')
  await click('AIで商品候補を探す')
  await waitForText('認識結果の見本')
  expect(warnsOnUnload()).toBe(true)
  await act(async () => document.querySelector<HTMLElement>('.search-links a')!.click())
  await click('アイテムを追加')
  expect(confirm).not.toHaveBeenCalled()
  await click('記録')
  expect(confirm).toHaveBeenCalledTimes(1)
})

it('離脱の確認: 保存に成功したら確認せずに移動する', async () => {
  const confirm = stubConfirm(false)
  await editStored()
  await waitForText('アイテムを編集')
  await fill('名前', '新しい名前')
  await click('保存する')
  await waitForText('着用回数')
  expect(window.location.hash).toBe('#/item/i1')

  await goTo('#/demo/outfits/new')
  await waitForText('コーデを作る')
  await click('袴を選ぶ')
  await click('保存する')
  await waitForText('コーデを保存しました')
  expect(window.location.hash).toBe('#/demo/outfits')
  expect(confirm).not.toHaveBeenCalled()
})

it('コーデ作成: プレビューの服はリンクにしない', async () => {
  await open('#/demo/outfits/new')
  await waitForText('コーデを作る')
  await click('袴を選ぶ')
  expect(document.querySelector('.look')?.children).toHaveLength(1)
  expect(document.querySelector('.look a')).toBeNull()
})

/** 提案だけがあるコーデタブを開く */
async function openOutfits(recs: { id: string; type: string; created_at: string }[]) {
  signIn()
  handler = ({ path, method }) => {
    if (path !== '/rest/v1/ai_recommendations') return undefined
    if (method === 'PATCH') return { body: { id: recs[0].id } }
    return { body: recs.map((r) => ({ ...r, user_id: USER.id, accepted: null, reason: `理由${r.id}`, payload: {} })) }
  }
  await open('#/outfits')
  await waitForText('マイコーデ')
}
const daysAgo = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d.toISOString()
}
const suggestLink = () =>
  [...document.querySelectorAll('a')].find((a) => a.textContent === '天気から提案を見る')
const heading = () => document.querySelector('h1')?.textContent
const earlierText = () =>
  [...document.querySelectorAll('section')].find((s) => s.textContent?.startsWith('これまでの提案'))
    ?.textContent

it('コーデタブ: 今日の提案は先頭に出す。今日作った旅行の提案は先頭に出さない', async () => {
  await openOutfits([
    { id: 'A', type: 'trip', created_at: daysAgo(0) },
    { id: 'B', type: 'today', created_at: daysAgo(0) },
  ])
  expect(heading()).toBe('今日のコーデ')
  expect(document.querySelector('.outfit-latest')?.textContent).toContain('理由B')
  expect(suggestLink()).toBeUndefined()
  expect(earlierText()).toContain('理由A')
  expect(earlierText()).not.toContain('理由B')
})

it('コーデタブ: 昨日の提案は「これまでの提案」に入れ、天気からの提案へ案内する', async () => {
  await openOutfits([{ id: 'A', type: 'today', created_at: daysAgo(1) }])
  expect(heading()).toBe('コーデ')
  expect(pageText()).not.toContain('今日のコーデ')
  expect(earlierText()).toContain('理由A')
  expect(suggestLink()?.getAttribute('href')).toBe('#/outfits/suggest')
  await click('採用')
  await waitFor(() => expect(patchBody()).toEqual({ accepted: true }))
})

it('コーデタブ: 提案が1つもなくても、天気からの提案へ案内する', async () => {
  await openOutfits([])
  expect(heading()).toBe('コーデ')
  expect(suggestLink()).toBeDefined()
  expect(earlierText()).toBeUndefined()
})

it('デモ: 2つの画像候補が並び、切り替えと取り外しを試せる', async () => {
  await open('#/demo/item/demo-2/edit')
  await waitForText('自分の写真（保存済み）')
  expect(pressed('サイトの画像')).toBe('false')
  await click('サイトの画像をメインにする')
  expect(pressed('サイトの画像')).toBe('true')
  await click('サイトの画像を外す')
  expect(pressed('自分の写真（保存済み）')).toBe('true')
  expect(pressed('サイトの画像')).toBeUndefined()
  await click('保存する')
  await waitForText('デモでは保存できません')
  expect(calls).toEqual([])
})

const inputValues = () =>
  [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')].map((i) => i.value)

it('AIの商品候補: 写真から空いている項目を埋め、商品ページで名前を確定し、保存では読み直さずタグも入れる', async () => {
  signIn()
  let configured = false
  handler = ({ method, path, body }) => {
    if (path === RECOGNIZE) {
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
      return { body: { product: { url: 'https://shop.jp/1', name: '商品名', brand: 'ACME' } } }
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
  expect(pageText()).toContain('2回分（読み取りと候補の検索で1回ずつ）')
  const button = () => findButton('AIで商品候補を探す')!
  expect(button().disabled).toBe(true)
  await choosePhoto()
  expect(button().disabled).toBe(false)

  await click('AIで商品候補を探す')
  await waitForText('まだ設定されていません')
  configured = true
  await fill('サイズ', 'L')
  await click('AIで商品候補を探す')
  await waitForText('AIの認識結果')
  expect(recognizeCalls().at(-1)!.body).toEqual({
    image: { mime_type: 'image/jpeg', data: btoa('jpeg') },
    quality: 'high',
  })
  expect(inputValues()).toEqual(expect.arrayContaining(['AIの名前', 'onepiece', 'L', 'AI BRAND']))
  expect(pageText()).toContain('写真をもう一度AIに送ることはありません')
  expect(pageText()).toContain('自信低め')
  expect(pageText()).toContain('Googleレンズで探す') // 未保存の写真でも使える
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
  expect(inputValues()).toEqual(expect.arrayContaining(['商品名', 'ACME', 'L']))
  // AIが入れた色を外したら、保存で読み取り結果を使い回しても戻らない
  await click('ネイビーを外す')

  // 自動では保存しない。タグの保存に失敗しても、服は保存される
  expect(calls.some((c) => c.path === '/rest/v1/closet_items' && c.method === 'POST')).toBe(false)
  await click('保存する')
  await waitForText('特徴タグは保存できませんでした')
  expect(recognizeCalls()).toHaveLength(2)
  expect(savedItem()).toMatchObject({
    name: '商品名', category: 'onepiece', colors: [], season: ['winter'], size: 'L',
    pattern: '無地', material: 'ウール', formality: 3,
  })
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
  await click('AIで商品候補を探す')
  await waitForText('実際にAIが認識したものではありません')
  expect(inputValues()).toEqual(expect.arrayContaining(['shoes', 'adidas']))
  expect(document.querySelector('.recognition-rows')?.textContent).toContain('スエード')
  expect(document.querySelector('.recognition-rows')?.textContent).toContain('5 – 25℃')
  expect(calls).toEqual([])
})

/** 描き直しと通信が交互に続く処理を待つ。1つの act の中で待ち続けると、描き直しが進まないため */
const settleText = (text: string) =>
  vi.waitFor(
    async () => {
      await act(() => new Promise<void>((r) => setTimeout(r, 10)))
      expect(pageText()).toContain(text)
    },
    { timeout: 2000, interval: 10 },
  )

const READ = {
  name: 'AIの名前', category: 'shoes', colors: ['紺'], pattern: '無地', material: 'ウール',
  season: ['winter'], brand: 'AI BRAND', formality: 3, temp_min: -5, temp_max: 12,
  tags: [{ tag: 'ローカット', confidence: 0.9 }], search_keywords: ['紺 スニーカー'],
}
/** 服の保存で送った行（新規登録） */
const savedItem = () =>
  calls.findLast((c) => c.path === '/rest/v1/closet_items' && c.method === 'POST')?.body

/** 写真の保存と服の登録は成功し、認識は read の応答を返す */
function saveHandler(read: Handler): Handler {
  return (call) => {
    const { method, path, body } = call
    if (path === RECOGNIZE) return read(call)
    if (path.startsWith('/storage/')) return { body: UPLOADED }
    if (path === '/rest/v1/brands' && method === 'POST') {
      return { status: 201, body: { id: 'b1', name: (body as { name: string }).name } }
    }
    if (path === '/rest/v1/closet_items' && method === 'POST') {
      return { status: 201, body: { ...(body as object), wear_count: 0, brands: null, item_tags: [] } }
    }
    return undefined
  }
}

it('保存時のAI入力: 空いている項目とタグだけを埋めて保存する', async () => {
  signIn()
  let release = () => {}
  const waiting = new Promise<void>((resolve) => (release = resolve))
  handler = saveHandler(() => ({ body: { recognition: READ } }))
  await open('#/new')
  await waitForText('アイテムを追加')
  await fill('名前', '自分の名前')
  await click('白を追加')
  await choosePhoto()
  // 送り先と無料枠の扱いを、保存ボタンのそばで知らせる
  const hint = document.querySelector('.form > .hint')!.textContent
  expect(hint).toContain('GoogleのGemini APIに送信されます')
  expect(hint).toContain('サービス改善に使われることがある')

  const respond = globalThis.fetch
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    if (String(args[0]).includes(RECOGNIZE)) await waiting
    return respond(...args)
  })
  await click('保存する')
  expect(isDisabled('AIで読み取っています…')).toBe(true)
  expect(savedItem()).toBeUndefined()
  release()
  await waitForText('着用回数')
  expect(recognizeCalls().map((c) => (c.body as { quality: string }).quality)).toEqual(['normal'])
  expect(calls.some((c) => c.path === FIND)).toBe(false)
  expect(savedItem()).toMatchObject({
    name: '自分の名前', category: 'shoes', colors: ['白', '紺'], season: ['winter'], brand_id: 'b1',
    pattern: '無地', material: 'ウール', formality: 3, temp_min: -5, temp_max: 12,
  })
  expect(calls.findLast((c) => c.path === '/rest/v1/item_tags')?.body).toMatchObject([
    { tag: 'ローカット', source: 'ai' },
  ])
})

it('保存時のAI入力: 失敗しても、名前なし・other で保存し、理由を1つのトーストで知らせる', async () => {
  signIn()
  handler = saveHandler(() => ({
    status: 429, body: { error: { code: 'rate_limited', message: 'AI認識は1日100回までです。' } },
  }))
  await open('#/new')
  await waitForText('アイテムを追加')
  await choosePhoto()
  await click('保存する')
  await waitForText('着用回数')
  expect(savedItem()).toMatchObject({ name: null, category: 'other', colors: [], material: null })
  expect(document.querySelector('.detail-name')?.textContent).toBe('名前なし')
  expect(document.querySelector('.toast')?.textContent).toMatch(
    /^保存しました。AIでは読み取れませんでした（AI認識は1日100回までです）。/,
  )
})

it('保存時のAI入力: 保存に失敗してやり直しても、もう一度読み取らない', async () => {
  signIn()
  let reject = true
  const respond = saveHandler(() => ({ body: { recognition: READ } }))
  handler = (call) =>
    reject && call.path === '/rest/v1/closet_items' && call.method === 'POST'
      ? { status: 403, body: { code: '42501', message: 'denied' } }
      : respond(call)
  await open('#/new')
  await waitForText('アイテムを追加')
  await choosePhoto()
  await click('保存する')
  await waitForText('権限がありません')
  expect(inputValues()).toContain('AIの名前')
  expect(calls.some((c) => c.path === FIND)).toBe(false)
  reject = false
  await click('保存する')
  await waitForText('着用回数')
  expect(recognizeCalls()).toHaveLength(1)
})

it('保存時のAI入力: 待っている間に画面を離れたら、保存しない', async () => {
  signIn()
  stubConfirm(true)
  let release = () => {}
  const waiting = new Promise<void>((resolve) => (release = resolve))
  handler = saveHandler(() => ({ body: { recognition: READ } }))
  await open('#/new')
  await waitForText('アイテムを追加')
  await choosePhoto()
  const respond = globalThis.fetch
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    if (String(args[0]).includes(RECOGNIZE)) await waiting
    return respond(...args)
  })
  await click('保存する')
  await click('記録')
  await waitFor(() => expect(window.location.hash).toBe('#/log'))
  release()
  await settleText('保存を中止しました')
  expect(savedItem()).toBeUndefined()
  expect(window.location.hash).toBe('#/log')
})

it('新規登録: 写真がなければAIを使わず、すべて空のままでも保存できる', async () => {
  signIn()
  handler = saveHandler(() => ({ body: { recognition: READ } }))
  await open('#/new')
  await waitForText('画像がないため、AIは使いません')
  await click('保存する')
  await waitForText('着用回数')
  expect(savedItem()).toMatchObject({ name: null, category: 'other' })
  expect(recognizeCalls()).toEqual([])
})

it('編集: 項目がそろっていて画像も同じなら、AIを使わない。画像を変えたら使い、空欄だけを埋める', async () => {
  signIn()
  const row = { ...STORED, ...COMPLETE, name: null, category: 'outer', brands: { name: 'ACME' } }
  let current: object = { ...row, name: 'シャツ' }
  handler = ({ method, path, body }) => {
    if (path === RECOGNIZE) return { body: { recognition: READ } }
    if (path.startsWith('/storage/')) return { body: [{ name: 'x' }] }
    if (path === '/rest/v1/closet_items') {
      if (method === 'PATCH') current = { ...current, ...(body as object) }
      return { body: method === 'PATCH' ? current : [current] }
    }
    return undefined
  }
  await open('#/item/i1/edit')
  await waitForText('この保存ではAIを使いません')
  await fill('サイズ', 'L')
  await click('保存する')
  await waitForText('着用回数')
  expect(recognizeCalls()).toEqual([])
  // 入力欄のない特徴も、消えずに残る
  expect(patchBody()).toEqual({ size: 'L' })

  await click('編集')
  await waitForText('アイテムを編集')
  await fill('名前', '')
  await choosePhoto()
  await click('保存する')
  await waitForText('AIの名前')
  expect(recognizeCalls()).toHaveLength(1)
  expect(calls.findLast((c) => c.method === 'PATCH')?.body).toEqual({
    name: 'AIの名前', image_path: expect.stringMatching(/\/i1\/\d+\.jpg$/),
  })
})

it('フォーム: 特徴の入力欄と必須の表示がなく、保存時にAIが入れると案内する', async () => {
  await open('#/demo/new')
  await waitForText('保存時にAIが写真から読み取って入れます')
  const labels = [...document.querySelectorAll('.field-label')].map((e) => e.textContent)
  expect(labels).toEqual(['ブランド・モデル名のヒント（任意）', '商品ページURL', '画像URL', '名前', 'カテゴリ', '色', '季節', 'ブランド', 'サイズ'])
  // 「探す」操作のあとに、見つけたURLを貼る欄を置く。画像URLは折りたたんでおく
  const order = [...document.querySelectorAll('.recognize, #page-url, details')]
  expect(order.map((e) => e.id || e.className)).toEqual(['recognize', 'page-url', 'url-direct'])
  expect(document.querySelector('details')!.open).toBe(false)
  expect(document.querySelector('details .field-label')?.textContent).toBe('画像URL')
  expect(pageText()).not.toContain('必須')
  expect(pageText()).toContain('空欄は保存時にAIが埋めます')
})

/** 保存済みの服の詳細を開く。認識は read の応答を返す */
async function openStored(row: object, read: Handler) {
  signIn()
  const stored = { ...STORED, ...COMPLETE, ...row }
  handler = (call) => {
    const { method, path, body } = call
    if (path === RECOGNIZE) return read(call)
    if (path === '/rest/v1/closet_items') {
      return { body: method === 'PATCH' ? { ...stored, ...(body as object) } : [stored] }
    }
    return undefined
  }
  await open('#/item/i1')
  await waitForText('着用回数')
}

it('読み直し: 特徴は新しい結果に替え、名前などは空のときだけ入れ、写真は変えない', async () => {
  await openStored(
    { colors: [], item_tags: [{ tag: '古いタグ', source: 'ai' }, { tag: '手入力', source: 'manual' }] },
    () => ({ body: { recognition: { ...READ, brand: null } } }),
  )
  expect(document.querySelector('.reread')?.textContent).toContain('GoogleのGemini APIに送信されます')
  await click('AIで読み直す')
  await waitForText('AIで読み直して、特徴を更新しました')
  // 本人が入れた名前・カテゴリ・季節も、画像の列も送らない
  expect(patchBody()).toEqual({
    colors: ['紺'], material: 'ウール', formality: 3, temp_min: -5, temp_max: 12,
  })
  expect(storageCalls()).toEqual([])
  for (const text of ['シャツ', 'ウール', '-5 – 12℃', 'ローカット', '手入力']) {
    expect(pageText()).toContain(text)
  }
  expect(pageText()).not.toContain('古いタグ')
})

it('読み直し: 名前なし・other の服には名前とカテゴリも入れる。失敗は理由を出し、何も書き込まない', async () => {
  let ok = false
  await openStored({ name: null, category: 'other' }, () =>
    ok
      ? { body: { recognition: { ...READ, brand: null, tags: [] } } }
      : { status: 502, body: { error: { code: 'ai_unavailable', message: '混み合っています。' } } },
  )
  await click('AIで読み直す')
  await waitFor(() =>
    expect(document.querySelector('.reread [role=alert]')?.textContent).toBe('混み合っています。'),
  )
  expect(writes()).toEqual([])
  ok = true
  await click('AIで読み直す')
  await waitForText('AIの名前')
  expect(patchBody()).toMatchObject({ name: 'AIの名前', category: 'shoes' })
  // タグを読み取れなかったときは、前のタグを消さない
  expect(calls.some((c) => c.path === '/rest/v1/item_tags')).toBe(false)
})

it('読み直し: 画像がなければ出さず、オフラインでは押せない。デモでは保存しない', async () => {
  await openStored({}, () => undefined)
  expect(isDisabled('AIで読み直す')).toBe(false)
  await setOnline(false)
  expect(isDisabled('AIで読み直す')).toBe(true)
  await setOnline(true)
  await waitFor(() => expect(document.querySelector('.offline-bar')).toBeNull())

  calls = []
  await goTo('#/demo/item/demo-9')
  await waitForText('袴')
  expect(findButton('AIで読み直す')).toBeUndefined()
  await goTo('#/demo/item/demo-2')
  await click('AIで読み直す')
  await waitForText('デモでは保存できません')
  expect(calls).toEqual([])
})

const BULK_INPUT = 'input[type=file][multiple]'
async function chooseMany(names: string[]) {
  const input = document.querySelector<HTMLInputElement>(BULK_INPUT)!
  const files = names.map((name) => new File([name], name))
  Object.defineProperty(input, 'files', { value: files, configurable: true })
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
}
const bulkRows = () => [...document.querySelectorAll('.bulk-list li')].map((li) => li.textContent)
const savedItems = () =>
  calls.filter((c) => c.path === '/rest/v1/closet_items' && c.method === 'POST').map((c) => c.body)

it('一括登録: 1枚ずつ読み取って保存する。一部が失敗しても続け、失敗した分だけやり直せる', async () => {
  signIn()
  let reject = true
  let reads = 0
  const respond = saveHandler(() => {
    reads++
    return reads === 2
      ? { status: 422, body: { error: { code: 'not_recognized', message: '服を見つけられませんでした。' } } }
      : { body: { recognition: { ...READ, name: `服${reads}` } } }
  })
  handler = (call) => {
    const { name } = (call.body ?? {}) as { name?: string }
    return reject && call.path === '/rest/v1/closet_items' && name === '服3'
      ? { status: 403, body: { code: '42501', message: 'denied' } }
      : respond(call)
  }
  await open('#/new')
  await waitForText('アイテムを追加')
  await click('写真をまとめて登録')
  await waitFor(() => expect(document.querySelector(BULK_INPUT)).not.toBeNull())
  await chooseMany(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'])
  expect(bulkRows()).toHaveLength(4)
  expect(pageText()).toContain('写真1枚につきAI認識を1回使います（1日100回まで、商品候補の検索と共通）')
  await click('4枚目を外す')
  expect(bulkRows()).toHaveLength(3)
  expect(warnsOnUnload()).toBe(true)

  // 1枚目の読み取りの途中で、進み具合を確かめる
  const original = globalThis.fetch
  let release = () => {}
  const waiting = new Promise<void>((resolve) => (release = resolve))
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    if (String(args[0]).includes(RECOGNIZE)) await waiting
    return original(...args)
  })
  await click('まとめて保存（3枚）')
  expect(pageText()).toContain('3枚中1枚目: AIで読み取り中…')
  expect(bulkRows()[1]).toContain('待機中')
  release()
  await settleText('2枚を登録しました')
  expect(pageText()).toContain('うち1枚はAIで読み取れなかったため')
  expect(pageText()).toContain('1枚は保存できませんでした')
  const [first, second, third] = bulkRows()
  expect(first).toMatch(/服1.*登録しました・Shoes/)
  expect(second).toMatch(/名前なし.*登録しました・Other.*服を見つけられませんでした/)
  expect(third).toMatch(/保存できませんでした.*権限がありません/)
  expect(savedItems()[1]).toMatchObject({
    name: null, category: 'other', image_path: expect.stringMatching(/\.jpg$/),
  })
  expect(warnsOnUnload()).toBe(true)

  // 読み取りは済んでいるので、やり直しでは回数を使わない
  reject = false
  await click('保存できなかった1枚をやり直す')
  await waitForText('3枚を登録しました')
  expect(recognizeCalls()).toHaveLength(3)
  const ids = savedItems().map((b) => (b as { id: string }).id)
  expect(ids).toHaveLength(4)
  expect(ids[3]).toBe(ids[2])
  expect(warnsOnUnload()).toBe(false)
  await click('クローゼットへ戻る')
  await waitFor(() => expect(document.querySelectorAll('.card')).toHaveLength(3))
})

it('一括登録: AIの上限に達したら止まり、残りをAIなしで保存するか選べる', async () => {
  signIn()
  let reads = 0
  handler = saveHandler(() =>
    ++reads === 1
      ? { body: { recognition: READ } }
      : { status: 429, body: { error: { code: 'rate_limited', message: '1日100回までです。' } } },
  )
  await open('#/new/bulk')
  await waitForText('写真をまとめて登録')
  await chooseMany(['a.jpg', 'b.jpg', 'c.jpg'])
  await click('まとめて保存（3枚）')
  await waitForText('1日100回までです。残りの2枚をどうするか選んでください')
  expect(savedItems()).toHaveLength(1)
  await click('ここで止める')
  expect(findButton('残りの2枚を保存')).toBeDefined()
  await click('残りの2枚を保存')
  await waitForText('どうするか選んでください')
  expect(savedItems()).toHaveLength(1)
  await click('残りはAIなしで保存')
  await waitForText('3枚を登録しました')
  expect(recognizeCalls()).toHaveLength(3)
  expect(savedItems().slice(1)).toMatchObject([
    { name: null, category: 'other' },
    { name: null, category: 'other' },
  ])
})

it('一括登録: 途中でオフラインになったら、残りを登録せずに止まり、つながると続けられる', async () => {
  signIn()
  let reads = 0
  handler = saveHandler(() => {
    if (++reads === 2) {
      disconnected = true
      window.dispatchEvent(new Event('offline'))
      return { status: 502, body: { error: { code: 'x', message: '切れました。' } } }
    }
    return { body: { recognition: READ } }
  })
  await open('#/new/bulk')
  await waitForText('写真をまとめて登録')
  await chooseMany(['a.jpg', 'b.jpg'])
  await click('まとめて保存（2枚）')
  await settleText('残りの写真は、まだ登録していません')
  expect(savedItems()).toHaveLength(1)
  expect(isDisabled('残りの1枚を保存')).toBe(true)
  await setOnline(true)
  await waitFor(() => expect(isDisabled('残りの1枚を保存')).toBe(false))
  await click('残りの1枚を保存')
  await waitForText('2枚を登録しました')
  expect(savedItems()).toHaveLength(2)
})

it('一括登録: 30枚までに絞る。デモでは選べるが、送信も保存もしない', async () => {
  await open('#/demo/new/bulk')
  await waitForText('写真をまとめて登録')
  await chooseMany(Array.from({ length: 32 }, (_, i) => `${i}.jpg`))
  expect(bulkRows()).toHaveLength(30)
  expect(pageText()).toContain('2枚は追加していません')
  await click('まとめて保存（30枚）')
  await waitForText('デモでは保存できません')
  expect(bulkRows()[0]).toContain('待機中')
  expect(calls).toEqual([])
})

const LENS_UPLOAD = `/storage/v1/object/item/${USER.id}/lens/`
const LENS_LIST = '/storage/v1/object/list/item'
const UPLOADED = { Key: 'x', path: 'x', Id: 'x' }
const lensUploads = () => calls.filter((c) => c.method === 'POST' && c.path.startsWith(LENS_UPLOAD))
const lensLink = () =>
  [...document.querySelectorAll('a')].find((a) => a.textContent === 'Googleレンズで探す')
/** アップロードしたファイルの公開URLを渡す、レンズのURL */
const lensUrlOf = ({ path }: Call) =>
  `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(
    `https://iieewuqomlyzpuywgais.supabase.co${path.replace('/object/', '/object/public/')}`,
  )}`

/** 新しいタブの代わり。blocked なら、ポップアップとして止められたことにする */
function stubTab(blocked = false) {
  const tab = { opener: window as unknown, close: vi.fn(), location: { replace: vi.fn() } }
  const openTab = vi.fn(() => (blocked ? null : tab))
  vi.stubGlobal('open', openTab)
  return { tab, openTab }
}

/** 未保存の写真を選んだフォームを開く。storage は Storage への通信の応答 */
async function openWithPhoto(storage: Handler) {
  signIn()
  handler = (call) => (call.path.startsWith('/storage/') ? storage(call) : undefined)
  await open('#/new')
  await waitForText('アイテムを追加')
  expect(pageText()).not.toContain('Googleレンズで探す')
  await choosePhoto()
}

it('Googleレンズ: 未保存の写真を一時保存して新しいタブで開く。同じ写真は送り直さない', async () => {
  const { tab, openTab } = stubTab()
  await openWithPhoto(({ path }) => ({ body: path === LENS_LIST ? [] : UPLOADED }))
  // 主ボタンはレンズだけで、AIの商品候補は格下げしてある
  const accents = [...document.querySelectorAll('.button-accent')].map((b) => b.textContent)
  expect(accents).toEqual(['Googleレンズで探す'])
  expect(findButton('AIで商品候補を探す')?.className).toContain('button-outline')
  expect(pageText()).toContain('URLを知る人は写真を見られます')
  expect(pageText()).toContain('7日以上たつと')
  expect(lensUploads()).toHaveLength(0) // 押すまでは送らない

  await click('Googleレンズで探す')
  await waitFor(() => expect(tab.location.replace).toHaveBeenCalled())
  expect(openTab.mock.calls).toEqual([['about:blank', '_blank']])
  expect(tab.opener).toBeNull()
  expect(lensUploads()).toHaveLength(1)
  expect(lensUploads()[0].path).toMatch(/\/lens\/[0-9a-f-]{36}\.jpg$/)
  expect(tab.location.replace.mock.calls).toEqual([[lensUrlOf(lensUploads()[0])]])
  expect(tab.close).not.toHaveBeenCalled()

  // 2回目からは、作ったURLへのただのリンクになる
  expect(lensLink()?.href).toBe(lensUrlOf(lensUploads()[0]))
  await click('Googleレンズで探す')
  expect(lensUploads()).toHaveLength(1)

  // 写真を変えたら作り直す
  await choosePhoto()
  expect(lensLink()).toBeUndefined()
  await click('Googleレンズで探す')
  await waitFor(() => expect(tab.location.replace).toHaveBeenCalledTimes(2))
  expect(lensUploads()).toHaveLength(2)
  expect(tab.location.replace).toHaveBeenLastCalledWith(lensUrlOf(lensUploads()[1]))
})

it('Googleレンズ: 準備中は押せない。一時保存に失敗したら、タブを閉じて理由を出す', async () => {
  const { tab, openTab } = stubTab()
  await openWithPhoto(() => ({ status: 403, body: { statusCode: '403', error: 'Unauthorized', message: 'denied' } }))
  const respond = globalThis.fetch
  let release = () => {}
  const waiting = new Promise<void>((resolve) => (release = resolve))
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    await waiting
    return respond(...args)
  })
  await click('Googleレンズで探す')
  const preparing = [...document.querySelectorAll('button')].find(
    (b) => b.textContent === '写真を準備しています…',
  )
  expect(preparing?.disabled).toBe(true)
  expect(openTab).toHaveBeenCalledTimes(1) // 通信を待たずに開いている

  release()
  // act の中で待つと、失敗を受けての描き直しが進まないため、外で待つ
  await vi.waitFor(
    () => expect(document.querySelector('.lens [role=alert]')?.textContent).toBeTruthy(),
    { timeout: 2000, interval: 10 },
  )
  expect(tab.close).toHaveBeenCalledTimes(1)
  expect(tab.location.replace).not.toHaveBeenCalled()
  expect(lensLink()).toBeUndefined()
  expect(calls.some((c) => c.path === LENS_LIST)).toBe(false)
})

it('Googleレンズ: 新しいタブを開けなければ、準備ができてからリンクを出す', async () => {
  stubTab(true)
  await openWithPhoto(({ path }) => ({ body: path === LENS_LIST ? [] : UPLOADED }))
  await click('Googleレンズで探す')
  await waitForText('新しいタブを開けなかったため')
  expect(lensLink()?.href).toBe(lensUrlOf(lensUploads()[0]))
})

it('Googleレンズ: 一時ファイルのうち、7日以上前のものだけを片付ける', async () => {
  const { tab } = stubTab()
  await openWithPhoto(({ method, path }) => {
    if (path === LENS_LIST) {
      return {
        body: [
          { name: 'old.jpg', id: '1', created_at: daysAgo(8) },
          { name: 'new.jpg', id: '2', created_at: daysAgo(6) },
          // 端末の時計が進んでいると、いま上げたファイルも古く見える
          { name: lensUploads()[0].path.replace(LENS_UPLOAD, ''), id: '3', created_at: daysAgo(8) },
          { name: 'folder', id: null, created_at: null },
        ],
      }
    }
    return { body: method === 'DELETE' ? [{ name: 'x' }] : UPLOADED }
  })
  await click('Googleレンズで探す')
  await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true))
  // 見るのも消すのも lens フォルダの中だけで、アイテムの写真には触れない
  const lists = calls.filter((c) => c.path === LENS_LIST)
  expect(lists.map((c) => (c.body as { prefix: string }).prefix)).toEqual([`${USER.id}/lens`])
  expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.body)).toEqual([
    { prefixes: [`${USER.id}/lens/old.jpg`] },
  ])
  expect(tab.location.replace).toHaveBeenCalledTimes(1)
})

it('Googleレンズ: 片付けに失敗しても開ける', async () => {
  const { tab } = stubTab()
  await openWithPhoto(({ path }) =>
    path === LENS_LIST ? { status: 500, body: { message: 'error' } } : { body: UPLOADED },
  )
  await click('Googleレンズで探す')
  await waitFor(() => expect(calls.some((c) => c.path === LENS_LIST)).toBe(true))
  await waitFor(() => expect(tab.location.replace).toHaveBeenCalledTimes(1))
  expect(document.querySelector('.lens [role=alert]')).toBeNull()
})

it('デモ: 写真を選んでも、Googleレンズは出さない', async () => {
  await open('#/demo/new')
  await waitForText('アイテムを追加')
  await choosePhoto()
  expect(pressed('自分の写真')).toBe('true')
  expect(pageText()).not.toContain('Googleレンズで探す')
  expect(calls).toEqual([])
})

const FIND = '/functions/v1/find-product'
const RECOGNIZED = {
  name: 'AIの名前', category: 'shoes', brand: 'AI BRAND', tags: [{ tag: 'ローカット', confidence: 0.9 }],
  search_keywords: ['グレー スニーカー'],
}

it('商品候補: 写真も送って似ている度つきで並べ、選んだ候補の写真と情報が入る。選び直すと入れ替わる', async () => {
  signIn()
  handler = ({ path, body }) => {
    if (path === RECOGNIZE) return { body: { recognition: RECOGNIZED } }
    if (path === FIND) {
      return {
        body: {
          // price は以前の Edge Function の応答。届いても使わない
          candidates: [
            { title: '候補A', url: 'https://a.jp/1', shop: 'A店', price: 9999, similarity: 0.82 },
            { title: '候補B', url: 'https://b.jp/1', shop: null, price: 2000, similarity: 0.3 },
            { title: '候補C', url: 'https://c.jp/1', shop: 'C店', price: 3000, image_url: 'https://cdn.c.jp/1.jpg' },
          ],
          search_suggestions: ['<b id="chip">関連</b>'],
        },
      }
    }
    if (path === '/functions/v1/import-url') {
      const { url } = body as { url: string }
      if (url === 'https://a.jp/1') {
        return {
          body: {
            product: {
              url, name: '商品A', brand: 'ACME', price: 1980, currency: 'JPY', site_name: 'A店',
              image_url: 'https://a.jp/1.jpg',
            },
          },
        }
      }
      if (url === 'https://b.jp/1') {
        return { body: { product: { url, name: '商品B', brand: 'BETA', image_url: 'https://b.jp/1.jpg' } } }
      }
      return { status: 422, body: { error: { code: 'refused', message: '断られました。' } } }
    }
    return undefined
  }
  await open('#/new')
  await waitForText('アイテムを追加')
  await choosePhoto()
  expect(calls.some((c) => c.path === RECOGNIZE || c.path === FIND)).toBe(false) // 自動では探さない
  await click('AIで商品候補を探す')
  await waitForText('3件の候補があります')
  expect(calls.filter((c) => c.path === FIND)).toHaveLength(1)
  const scores = [...document.querySelectorAll('.candidate-similarity')].map((e) => e.textContent)
  expect(scores).toEqual(['似ている度 82%', '似ている度 30%別の商品かもしれません', '写真と見比べていません'])
  await waitForText('ページを読み取れませんでした')
  await waitForText('商品A')
  await waitForText('商品B')
  expect(calls.find((c) => c.path === FIND)!.body).toEqual({
    query: {
      name: 'AIの名前', brand: 'AI BRAND', category: 'shoes', pattern: null, material: null, colors: [],
      tags: ['ローカット'], search_keywords: ['グレー スニーカー'],
    },
    image: { mime_type: 'image/jpeg', data: btoa('jpeg') },
  })
  const shops = [...document.querySelectorAll('.candidate-title + .recognition-note')].map((e) => e.textContent)
  expect(shops).toEqual(['A店', 'b.jp', 'C店'])
  expect(pageText()).not.toMatch(PURCHASE_TEXT)
  expect(document.querySelector('.candidate-image img')?.getAttribute('src')).toBe('https://a.jp/1.jpg')
  // Search Suggestions は、スクリプトも同一オリジンも許可しない枠の中にだけ出す
  const frames = document.querySelectorAll<HTMLIFrameElement>('iframe.search-suggestions')
  expect(frames).toHaveLength(1)
  expect(frames[0].getAttribute('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox')
  expect(frames[0].getAttribute('srcdoc')).toContain('<b id="chip">関連</b>')
  expect(document.querySelector('#chip')).toBeNull()
  // 正解がないときの逃げ道は残る
  expect(document.querySelectorAll('.search-links a')).toHaveLength(3)

  // ページを読み取れない候補も、検索時の写真と情報で取り込める
  const thumbnails = [...document.querySelectorAll('.candidate-image img')].map((i) => i.getAttribute('src'))
  expect(thumbnails).toEqual(['https://a.jp/1.jpg', 'https://b.jp/1.jpg', 'https://cdn.c.jp/1.jpg'])
  await click('「候補C」（C店）を選ぶ')
  await waitForText('ページは読み取れなかったため、検索時の情報で取り込みました。')
  expect(document.querySelector('.candidate[aria-pressed=true]')?.textContent).toMatch(/候補C.*取り込みました/)
  expect(pageText()).toContain('名前を空いている項目に入れました。画像は「サイトの画像」に入れました。')
  expect(inputValues()).toEqual(
    expect.arrayContaining(['候補C', 'AI BRAND', 'https://c.jp/1', 'https://cdn.c.jp/1.jpg']),
  )
  for (const unused of ['3000', 'C店']) expect(inputValues()).not.toContain(unused)
  expect([pressed('自分の写真'), pressed('サイトの画像')]).toEqual(['true', 'false'])

  // 続けてほかの候補を選ぶと、入れ替わる
  await click('「商品A」（A店）を選ぶ')
  await waitFor(() => expect(inputValues()).toContain('商品A'))
  expect(document.querySelector('.candidate[aria-pressed=true]')?.textContent).toMatch(/商品A.*取り込みました/)
  expect(pageText()).not.toContain('検索時の情報で取り込みました')
  for (const old of ['候補C', 'https://cdn.c.jp/1.jpg']) expect(inputValues()).not.toContain(old)
  expect(inputValues()).toEqual(
    expect.arrayContaining(['商品A', 'ACME', 'https://a.jp/1', 'https://a.jp/1.jpg']),
  )
  for (const unused of ['1980', 'A店']) expect(inputValues()).not.toContain(unused)
  // サイトの画像は候補に入るだけで、メインは自分の写真のまま。認識結果と候補も残る
  expect([pressed('自分の写真'), pressed('サイトの画像')]).toEqual(['true', 'false'])
  expect(pageText()).toContain('タップすると切り替わります')

  // 選び直したら、前の候補の名前やブランド、画像を残さない
  await click('「商品B」（b.jp）を選ぶ')
  await waitFor(() => expect(inputValues()).toContain('商品B'))
  const values = inputValues()
  expect(values).toEqual(expect.arrayContaining(['BETA', 'https://b.jp/1', 'https://b.jp/1.jpg']))
  for (const old of ['商品A', 'ACME', 'https://a.jp/1.jpg']) expect(values).not.toContain(old)
  // 一覧で読み取った分を使い回す。読み取れなかったCだけ、選んだときに取り直す
  const fetched = calls.filter((c) => c.path === '/functions/v1/import-url').map((c) => c.body)
  expect(fetched).toEqual(['a', 'b', 'c', 'c'].map((h) => ({ url: `https://${h}.jp/1` })))

  // メインの画像が変わると、認識結果と一緒に候補も捨てる
  await click('サイトの画像をメインにする')
  expect(document.querySelector('.candidates')).toBeNull()
  expect(document.querySelector('.search-suggestions')).toBeNull()
})

it('商品候補: 上限・候補なし・全滅のそれぞれで、理由とほかの探し方を示す', async () => {
  signIn()
  let found: { status?: number; body: unknown } = {
    status: 429,
    body: { error: { code: 'rate_limited', message: '合わせて1日20回までです。' } },
  }
  handler = ({ path }) => {
    if (path === '/functions/v1/recognize-item') return { body: { recognition: RECOGNIZED } }
    if (path === FIND) return found
    if (path === '/functions/v1/import-url') {
      return { status: 422, body: { error: { code: 'refused', message: '断られました。' } } }
    }
    return undefined
  }
  await open('#/new')
  await waitForText('アイテムを追加')
  await choosePhoto()
  await click('AIで商品候補を探す')
  await waitForText('AIの認識結果')
  await waitForText('合わせて1日20回までです。下のリンクから')
  found = { body: { candidates: [], search_suggestions: ['<b>関連</b>'] } }
  await click('商品候補を探す')
  await waitForText('写真とよく似た候補は見つかりませんでした。上の「Googleレンズで探す」のほうが')
  expect(document.querySelectorAll('.search-suggestions')).toHaveLength(1)

  // 似ていない候補しかなければ、件数だけで終わらせない
  found = { body: { candidates: [{ title: '無地', url: 'https://b.jp/1', similarity: 0.4 }] } }
  await click('候補を探し直す')
  await waitForText('1件の候補があります')
  expect(pageText()).toContain('よく似た候補は見つかっていません。下の候補は別の商品かもしれません。上の「Googleレンズで探す」')

  found = { body: { candidates: [{ title: '候補', url: 'https://a.jp/1', shop: null }] } }
  await click('候補を探し直す')
  await waitForText('どの候補もページを読み取れませんでした。断られました。')
  expect(pageText()).toContain('写真とは見比べられなかったため')
  expect(pageText()).not.toContain('よく似た候補は見つかっていません')
  expect(document.querySelector('.candidate-similarity')).toBeNull()
  expect(pageText()).toContain('検索時の情報（名前や写真など）だけを取り込めます')
  expect(document.querySelector('.search-suggestions')).toBeNull() // 前の検索の分は残さない
  expect(document.querySelectorAll('.search-links a')).toHaveLength(3)

  // 写真が見つかっていない候補でも、情報は取り込み、写真がないことを伝える
  await click('「候補」（a.jp）を選ぶ')
  await waitForText('検索時の情報で取り込みました')
  expect(pageText()).toContain('画像は見つかりませんでした')
  expect(inputValues()).toEqual(expect.arrayContaining(['候補', 'https://a.jp/1']))
})

const HINT = 'ブランド・モデル名のヒント'
const findCalls = () => calls.filter((c) => c.path === FIND)

it('ヒント: 保存時の認識に整えて渡し、ヒントの文字は服に保存しない', async () => {
  signIn()
  handler = saveHandler(() => ({ body: { recognition: { ...READ, brand: 'adidas' } } }))
  await open('#/new')
  await waitForText('アイテムを追加')
  const field = [...document.querySelectorAll('label')].find((l) => l.textContent?.startsWith(HINT))!
  expect(field.querySelector('input')!.placeholder).toBe('例: adidas サンバOG')
  for (const text of ['Gemini API', 'Tavily', '保存しません']) expect(field.textContent).toContain(text)
  await choosePhoto()
  await fill(HINT, '  adidas　"サンバOG" ')
  await click('保存する')
  await waitForText('着用回数')
  expect(recognizeCalls().map((c) => c.body)).toEqual([
    { image: { mime_type: 'image/jpeg', data: btoa('jpeg') }, quality: 'normal', hint: 'adidas サンバOG' },
  ])
  // ブランドは、認識結果を通して入る
  expect(calls.find((c) => c.path === '/rest/v1/brands' && c.method === 'POST')?.body).toMatchObject({
    name: 'adidas',
  })
  expect(JSON.stringify(savedItem())).not.toContain('サンバOG')
})

it('ヒント: 候補の検索に渡し、読み取ったあとで変えたら、探し直すときに新しいものを使う', async () => {
  signIn()
  handler = ({ path }) => {
    if (path === RECOGNIZE) return { body: { recognition: RECOGNIZED } }
    if (path === FIND) return { body: { candidates: [{ title: '候補', url: 'https://a.jp/1' }] } }
    return undefined
  }
  await open('#/new')
  await waitForText('アイテムを追加')
  await choosePhoto()
  await fill(HINT, 'adidas')
  await click('AIで商品候補を探す')
  await waitForText('1件の候補があります')
  expect(recognizeCalls().at(-1)!.body).toMatchObject({ quality: 'high', hint: 'adidas' })
  expect(findCalls().at(-1)!.body).toMatchObject({ hint: 'adidas' })
  expect(pageText()).not.toContain('読み取ったあとに変えたヒント')

  await fill(HINT, 'adidas サンバOG')
  expect(pageText()).toContain('読み取ったあとに変えたヒントは、商品候補を探すときだけ使います')
  await click('候補を探し直す')
  await waitFor(() => expect(findCalls()).toHaveLength(2))
  expect(findCalls()[1].body).toMatchObject({ hint: 'adidas サンバOG' })
  await fill(HINT, '')
  await click('候補を探し直す')
  await waitFor(() => expect(findCalls()).toHaveLength(3))
  expect(findCalls()[2].body).not.toHaveProperty('hint')
  expect(recognizeCalls()).toHaveLength(1)
})

it('ヒント: 写真から手がかりを読み取れなくても、入れれば探せる。入力の途中では始めない', async () => {
  signIn()
  handler = ({ path }) => {
    if (path === RECOGNIZE) return { body: { recognition: { category: 'shoes' } } }
    if (path === FIND) return { body: { candidates: [] } }
    return undefined
  }
  await open('#/new')
  await waitForText('アイテムを追加')
  await choosePhoto()
  await click('AIで商品候補を探す')
  await waitForText('検索の手がかりを読み取れなかった')
  expect(findButton('商品候補を探す')!.disabled).toBe(true)
  await fill(HINT, 'adidas')
  expect(findCalls()).toEqual([])
  await click('商品候補を探す')
  await waitForText('候補は見つかりませんでした')
  expect(findCalls().map((c) => (c.body as { hint: string }).hint)).toEqual(['adidas'])
})

it('ヒント: 入力しただけなら、離れるときに確認しない。デモでは送信しない', async () => {
  const confirm = stubConfirm(false)
  await open('#/demo/new')
  await waitForText('アイテムを追加')
  await fill(HINT, 'adidas サンバOG')
  expect(inputValues()).toContain('adidas サンバOG')
  expect(warnsOnUnload()).toBe(false)
  await click('AIで商品候補を探す')
  await waitForText('2件の候補があります')
  expect(calls).toEqual([])

  await goTo('#/demo/log')
  await goTo('#/demo/new')
  await fill(HINT, 'adidas')
  await click('記録')
  await waitFor(() => expect(window.location.hash).toBe('#/demo/log'))
  expect(confirm).not.toHaveBeenCalled()
})

it('読み直し: 登録済みのブランドをヒントとして渡し、なければ何も足さない', async () => {
  await openStored({ brands: { name: 'ACME' } }, () => ({ body: { recognition: READ } }))
  expect(document.querySelector('.reread')?.textContent).toContain('登録済みのブランド名も、ヒントとして')
  await click('AIで読み直す')
  await waitForText('特徴を更新しました')
  expect(recognizeCalls()[0].body).toMatchObject({ hint: 'ACME' })
  await act(async () => root.unmount())

  document.body.innerHTML = ''
  calls = []
  await openStored({ brands: null }, () => ({ body: { recognition: { ...READ, brand: null } } }))
  expect(document.querySelector('.reread')?.textContent).not.toContain('登録済みのブランド名も')
  await click('AIで読み直す')
  await waitForText('特徴を更新しました')
  expect(recognizeCalls()[0].body).not.toHaveProperty('hint')
})

it('デモ: 見本の候補を選ぶと、通信せずにサイトの画像が入る', async () => {
  await open('#/demo/new')
  await waitForText('見本の結果を入れます')
  await click('AIで商品候補を探す')
  await waitForText('認識結果の見本')
  await waitForText('2件の候補があります')
  expect(pageText()).toContain('似ている度 92%')
  expect(document.querySelector('iframe')).toBeNull()
  await click('「サンバ OG グレー（見本）」（見本ストアA）を選ぶ')
  await waitFor(() => expect(pressed('サイトの画像')).toBe('true'))
  expect(inputValues()).toEqual(
    expect.arrayContaining(['サンバ OG グレー（見本）', 'https://shop-a.example/products/samba-og-grey']),
  )
  expect(pageText()).not.toMatch(PURCHASE_TEXT)
  expect(calls).toEqual([])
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

const setOnline = (online: boolean) =>
  act(async () => {
    disconnected = !online
    window.dispatchEvent(new Event(online ? 'online' : 'offline'))
  })
const SNAPSHOT = `closet:snapshot:${USER.id}`
const isDisabled = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)?.disabled

/** 一度読み込んで端末にデータを残し、画面を閉じる */
async function visitOnce() {
  signIn()
  handler = ({ path }) => (path === '/rest/v1/closet_items' ? { body: [STORED] } : undefined)
  await open('#/')
  await waitForText('シャツ')
  expect(localStorage.getItem(SNAPSHOT)).toContain('シャツ')
  await act(async () => root.unmount())
}

it('オフライン: 途中で切れたら見るだけになり、つながると読み直して元に戻る', async () => {
  signIn()
  let name = 'シャツ'
  handler = ({ path }) =>
    path === '/rest/v1/closet_items' ? { body: [{ ...STORED, name }] } : undefined
  await open('#/item/i1')
  await waitForText('着用回数')
  expect(isDisabled('今日着た')).toBe(false)

  await setOnline(false)
  expect(document.querySelector('.offline-bar')?.textContent).toMatch(
    /^オフラインです。\d+月\d+日 \d+:\d\d 時点のデータを/,
  )
  for (const label of ['今日着た', '削除', '編集']) expect(isDisabled(label)).toBe(true)
  await click('シャツをお気に入りに登録')
  await waitForText('オフライン表示中のため、この操作はできません')
  await click('アイテムを追加')
  expect(window.location.hash).toBe('#/item/i1')

  name = '別端末の名前'
  await setOnline(true)
  await waitForText('別端末の名前')
  expect(document.querySelector('.offline-bar')).toBeNull()
  expect(isDisabled('削除')).toBe(false)
  expect(writes()).toEqual([])
})

it('オフライン: 入力の途中で切れても、フォームを残して保存だけを止める', async () => {
  await editStored()
  await waitForText('アイテムを編集')
  await fill('サイズ', 'L')
  await setOnline(false)
  await click('保存する')
  await waitForText('オフライン表示中のため、この操作はできません')
  expect(inputValues()).toContain('L')
  await setOnline(true)
  await waitFor(() => expect(document.querySelector('.offline-bar')).toBeNull())
  await click('保存する')
  await waitForText('着用回数')
  expect(patchBody()).toEqual({ size: 'L' })
})

it('オフライン: ログインの期限が切れていても開ける。ログアウトするとデータを消す', async () => {
  await visitOnce()
  disconnected = true
  signIn(1)
  await open('#/')
  await waitForText('オフラインです')
  expect(pageText()).toContain('シャツ')

  await goTo('#/profile')
  await click('ログアウト')
  await waitForText('パスワードを忘れた方')
  expect(localStorage.getItem(SNAPSHOT)).toBeNull()

  // 後始末。つながったあと、期限切れのログインが端末から消えるまで待つ
  handler = () => ({ status: 400, body: { error_code: 'refresh_token_not_found', msg: 'x' } })
  disconnected = false
  await act(() =>
    vi.waitFor(() => expect(window.location.hash).toBe('#/login'), { timeout: 15_000, interval: 50 }),
  )
  expect(pageText()).toContain('パスワードを忘れた方')
}, 20_000)

it('オフライン: サーバーの不調でも前回のデータを出し、直ると元に戻る', async () => {
  await visitOnce()
  let fail = true
  handler = ({ path }) => {
    if (path !== '/rest/v1/closet_items') return undefined
    return fail ? { status: 400, body: { message: 'x' } } : { body: [STORED] }
  }
  await open('#/')
  await waitForText('最新のデータを読み込めません')
  expect(pageText()).toContain('シャツ')
  fail = false
  await comeBack()
  await waitFor(() => expect(document.querySelector('.offline-bar')).toBeNull())
})

it('オフライン: 前の版が残した購入情報は表示せず、つながると端末からも消える', async () => {
  await visitOnce()
  const snapshot = JSON.parse(localStorage.getItem(SNAPSHOT)!)
  Object.assign(snapshot.data.items[0], {
    purchase_price: 15400, purchase_date: '2026-01-02', purchase_place: '古い店', resale_estimate: 3000,
  })
  localStorage.setItem(SNAPSHOT, JSON.stringify(snapshot))
  disconnected = true
  await open('#/item/i1')
  await waitForText('オフラインです')
  expect(pageText()).toContain('シャツ')
  expect(pageText()).not.toMatch(PURCHASE_TEXT)
  for (const old of ['古い店', '15,400', '2026.01.02']) expect(pageText()).not.toContain(old)

  await setOnline(true)
  // 圏外で始めた読み込みの再試行が終わるまで、少し待つことがある
  for (let i = 0; i < 20 && document.querySelector('.offline-bar'); i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 500))
    })
  }
  expect(document.querySelector('.offline-bar')).toBeNull()
  expect(localStorage.getItem(SNAPSHOT)).toContain('シャツ')
  expect(localStorage.getItem(SNAPSHOT)).not.toMatch(/purchase_|resale_/)
}, 20_000)

it('オフライン: 別の人のデータは、ログインしたときに消す', async () => {
  localStorage.setItem('closet:snapshot:someone', '{}')
  await visitOnce()
  expect(localStorage.getItem('closet:snapshot:someone')).toBeNull()
})

it('スクロール: 詳細は先頭から表示し、一覧に戻ると元の位置に戻す', async () => {
  await open('#/demo')
  await waitForText('デモ表示中')
  const scroller = document.querySelector('.scroller')!
  expect(scroller.contains(document.querySelector('.tabbar'))).toBe(false)
  scroller.scrollTop = 300
  await goTo('#/demo/item/demo-2')
  expect(scroller.scrollTop).toBe(0)
  await goTo('#/demo')
  expect(scroller.scrollTop).toBe(300)
})
