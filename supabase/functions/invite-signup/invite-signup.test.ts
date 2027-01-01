import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handle, type Deps } from './handler.ts'
import { validateSignup } from './validate.ts'

const CODE = 'aB3_-'.repeat(8)
const INPUT = { invite_code: CODE, email: ' New@Example.com ', password: 'pass word', display_name: ' はな ' }

describe('validateSignup', () => {
  const codeOf = (patch: object) => {
    try {
      validateSignup({ ...INPUT, ...patch })
      return 'ok'
    } catch (e) {
      return (e as { code: string }).code
    }
  }
  it('前後の空白を整える。パスワードはそのまま', () => {
    expect(validateSignup({ ...INPUT, password: ' 12345678 ' })).toEqual({
      inviteCode: CODE, email: 'new@example.com', password: ' 12345678 ', displayName: 'はな',
    })
  })
  it('範囲外の値を拒否する', () => {
    for (const invite_code of ['', 'a'.repeat(31), 'a'.repeat(129), `${CODE}&x=1`, null, 1]) {
      expect(codeOf({ invite_code })).toBe('invalid_invite')
    }
    for (const email of ['', 'a', 'a@b', 'a b@c.jp', 'a@b..jp', `${'a'.repeat(250)}@b.jp`, {}]) {
      expect(codeOf({ email })).toBe('invalid_email')
    }
    for (const password of ['1234567', '', undefined, 'あ'.repeat(25), 'a'.repeat(73)]) {
      expect(codeOf({ password })).toBe('invalid_password')
    }
    expect(codeOf({ password: 'a'.repeat(72) })).toBe('ok')
    for (const display_name of ['  ', 'あ'.repeat(51), 'a\nb', null]) {
      expect(codeOf({ display_name })).toBe('invalid_name')
    }
    expect(codeOf({ display_name: '😀'.repeat(50) })).toBe('ok')
    for (const body of [null, 'x', 1, []]) expect(() => validateSignup(body)).toThrow('招待リンクが無効')
  })
})

describe('handle', () => {
  let steps: string[]
  let deps: Deps
  beforeEach(() => {
    steps = []
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const step = <T,>(name: string, value: T) => async () => {
      steps.push(name)
      return value
    }
    deps = {
      isInviteOpen: step('check', true),
      createUser: step('create', { ok: true, id: 'u1' } as const),
      saveProfile: step('profile', undefined),
      acceptInvite: step('accept', true),
      deleteUser: vi.fn(step('delete', undefined)),
    }
  })
  afterEach(() => vi.restoreAllMocks())

  const post = (body: unknown = INPUT, init: RequestInit = {}) =>
    handle(
      new Request('https://x.supabase.co/functions/v1/invite-signup', {
        method: 'POST',
        headers: { origin: 'https://ka1se1.github.io' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
        ...init,
      }),
      deps,
    )
  const errorOf = async (res: Response) => (await res.json()).error.code
  const boom = async () => {
    throw new Error('HTTP 500')
  }

  it('確認・作成・プロフィール・承認の順に進み、秘密の値を返さない', async () => {
    const res = await post()
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ ok: true })
    expect(res.headers.get('access-control-allow-origin')).toBe('https://ka1se1.github.io')
    expect(steps).toEqual(['check', 'create', 'profile', 'accept'])
  })
  it('入力の誤りや無効な招待では、利用者を作らない', async () => {
    expect(await errorOf(await post('{'))).toBe('invalid_invite')
    expect(await errorOf(await post({ ...INPUT, password: 'short' }))).toBe('invalid_password')
    expect((await post('x'.repeat(5000))).status).toBe(413)
    expect(steps).toEqual([])
    deps.isInviteOpen = async () => false
    const res = await post()
    expect([res.status, await errorOf(res)]).toEqual([400, 'invalid_invite'])
    expect(steps).toEqual([])
  })
  it('登録済みのメールアドレスでは何も消さず、断定もしない', async () => {
    deps.createUser = async () => ({ ok: false, code: 'email_exists' })
    const res = await post()
    expect(res.status).toBe(422)
    const text = await res.text()
    expect(text).toContain('登録できませんでした')
    expect(text).not.toContain('email_exists')
    expect(deps.deleteUser).not.toHaveBeenCalled()
  })
  it('作成のあとで失敗したら、作った利用者だけを消す', async () => {
    deps.acceptInvite = async () => false // 確認から承認までの間に、ほかの人が使った
    expect(await errorOf(await post())).toBe('invalid_invite')
    expect(deps.deleteUser).toHaveBeenCalledExactlyOnceWith('u1')

    deps.acceptInvite = boom
    expect((await post()).status).toBe(502)
    deps.saveProfile = boom
    expect((await post()).status).toBe(502)
    expect(deps.deleteUser).toHaveBeenCalledTimes(3)
  })
  it('巻き戻しにも失敗したら、そのことを伝える。ログに個人情報を出さない', async () => {
    deps.acceptInvite = boom
    deps.deleteUser = boom
    const res = await post()
    expect([res.status, await errorOf(res)]).toEqual([500, 'rollback_failed'])
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls)
    expect(logged).toContain('u1')
    for (const secret of [CODE, 'new@example.com', INPUT.password]) expect(logged).not.toContain(secret)
  })
  it('作成の通信に失敗したら、消す対象がないので何もしない', async () => {
    deps.createUser = boom
    const res = await post()
    expect([res.status, await errorOf(res)]).toEqual([502, 'unavailable'])
    expect(deps.deleteUser).not.toHaveBeenCalled()
  })
  it('許可したサイト以外と、POST 以外を断る', async () => {
    for (const origin of ['https://evil.example', 'https://ka1se1.github.io.evil.example', 'null']) {
      const res = await post(INPUT, { headers: { origin } })
      expect(res.status).toBe(403)
      expect(res.headers.has('access-control-allow-origin')).toBe(false)
    }
    expect((await post(INPUT, { headers: { origin: 'http://localhost:5173' } })).status).toBe(201)
    const preflight = await post(undefined, { method: 'OPTIONS', body: undefined })
    expect(preflight.status).toBe(204)
    expect((await post(undefined, { method: 'GET', body: undefined })).status).toBe(405)
  })
})
