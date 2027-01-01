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
