import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULTS, handle, LIMITS, parseLimit, type Config, type Deps } from './handler.ts'
import { normalize } from './result.ts'

const JPEG = '/9j/4AAQSkZJRgAB'
const AI = {
  name: 'adidas サンバOG',
  category: 'shoes',
  colors: ['グレー', '白'],
  pattern: '無地',
  material: 'スエード',
  season: ['spring', 'autumn'],
  brand: 'adidas',
  formality: 2,
  tags: [{ tag: 'ローカット', confidence: 0.9 }],
  search_keywords: ['adidas サンバ OG グレー'],
  confidence: { name: 0.8, category: 0.99, colors: 0.9, pattern: 0.9, material: 0.4, season: 0.5, brand: 0.95 },
}

const json = (body: unknown, status = 200) => Response.json(body, { status })
const gemini = (text: string) => json({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] })

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('handle', () => {
  type Route = (init: RequestInit) => Response | Promise<Response>

  function setup(over: { user?: Route; claim?: Route; ai?: Route; config?: Partial<Config> } = {}) {
    const user = vi.fn<Route>(over.user ?? (() => json({ id: 'user-1' })))
    const claim = vi.fn<Route>(over.claim ?? (() => json([{ allowed: true, used: 1, daily_limit: 20 }])))
    const ai = vi.fn<Route>(over.ai ?? (() => gemini(JSON.stringify(AI))))
    const urls: string[] = []
    const deps: Deps = {
      fetch: async (url, init) => {
        urls.push(url)
        if (url === 'https://db.test/auth/v1/user') return user(init)
        if (url === 'https://db.test/rest/v1/rpc/claim_ai_recognition') return claim(init)
        if (url.startsWith('https://generativelanguage.googleapis.com/')) return ai(init)
        throw new Error(`想定外の通信: ${url}`)
      },
      config: {
        supabaseUrl: 'https://db.test',
        anonKey: 'anon',
        geminiKey: 'secret-key',
        ...DEFAULTS,
        ...over.config,
      },
    }
    const call = async (
      body: unknown = { image: { mime_type: 'image/jpeg', data: JPEG } },
      headers: Record<string, string> = {},
      ms?: number,
    ) => {
      const res = await handle(
        new Request('https://fn.test/', {
          method: 'POST',
          headers: { authorization: 'Bearer t', apikey: 'pub', origin: 'https://ka1se1.github.io', ...headers },
          body: typeof body === 'string' ? body : JSON.stringify(body),
        }),
        deps,
        ms,
      )
      const out = await res.json()
      return {
        status: res.status,
        code: out.error?.code,
        message: out.error?.message as string | undefined,
        recognition: out.recognition,
        headers: res.headers,
      }
    }
    return { user, claim, ai, urls, deps, call }
  }

  it('写真と指示を送り、整えた結果を返す', async () => {
    const { ai, claim, urls, call } = setup()
    const r = await call()
    expect(r).toMatchObject({ status: 200, recognition: AI })
    expect(r.headers.get('access-control-allow-origin')).toBe('https://ka1se1.github.io')
    expect(urls.at(-1)).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent',
    )
    const init = ai.mock.calls[0][0]
    expect(new Headers(init.headers).get('x-goog-api-key')).toBe('secret-key')
    expect(new Headers(init.headers).has('authorization')).toBe(false)
    const sent = JSON.parse(String(init.body))
    expect(sent.contents[0].parts[0]).toEqual({ inlineData: { mimeType: 'image/jpeg', data: JPEG } })
    expect(sent.generationConfig.responseMimeType).toBe('application/json')
    expect(sent.generationConfig.responseSchema.properties).toHaveProperty('search_keywords')

    // 回数は、利用者本人のトークンで数える
    const counted = claim.mock.calls[0][0]
    expect(new Headers(counted.headers).get('authorization')).toBe('Bearer t')
    expect(new Headers(counted.headers).get('apikey')).toBe('pub')
    expect(JSON.parse(String(counted.body))).toEqual({ p_limit: 20 })
  })
  it('モデルと1日の上限は設定で変えられる', async () => {
    const { urls, claim, call } = setup({ config: { model: 'models/other-flash', dailyLimit: 3 } })
    await call()
    expect(urls.at(-1)).toContain('/models/other-flash:generateContent')
    expect(JSON.parse(String(claim.mock.calls[0][0].body))).toEqual({ p_limit: 3 })
    expect(['5', ' 0 ', '', 'abc', '-1', '1.5', undefined].map(parseLimit)).toEqual([5, 0, 20, 20, 20, 20, 20])
  })
  it('キーが未設定なら、回数を使わずに知らせる', async () => {
    const { claim, ai, call } = setup({ config: { geminiKey: '' } })
    const r = await call()
    expect(r).toMatchObject({ status: 503, code: 'not_configured' })
    expect(r.message).toContain('手で入力して保存できます')
    expect(claim).not.toHaveBeenCalled()
    expect(ai).not.toHaveBeenCalled()
  })
  it('ログインしていなければ断る', async () => {
    for (const user of [() => json({}, 401), () => json({ id: 'x', is_anonymous: true }), () => json({})]) {
      const { claim, ai, call } = setup({ user })
      expect(await call()).toMatchObject({ status: 401, code: 'unauthorized' })
      expect(claim).not.toHaveBeenCalled()
      expect(ai).not.toHaveBeenCalled()
    }
    const { user, call } = setup()
    expect(await call(undefined, { authorization: '' })).toMatchObject({ status: 401 })
    expect(user).not.toHaveBeenCalled()
  })
  it('許可していないサイトからは使えない', async () => {
    const { user, deps, call } = setup()
    const r = await call(undefined, { origin: 'https://evil.test' })
    expect(r.status).toBe(403)
    expect(r.headers.get('access-control-allow-origin')).toBeNull()
    expect(user).not.toHaveBeenCalled()
    const preflight = await handle(
      new Request('https://fn.test/', { method: 'OPTIONS', headers: { origin: 'http://localhost:5173' } }),
      deps,
    )
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
  })
  it('不正な写真は、回数を使わずに理由を返す', async () => {
    const { claim, call } = setup()
    const image = (mime_type: unknown, data: unknown) => ({ image: { mime_type, data } })
    const tooLong = JPEG + 'A'.repeat(Math.ceil(LIMITS.maxImageBytes / 3) * 4)
    for (const [body, code] of [
      ['{', 'invalid_image'],
      ['null', 'invalid_image'],
      [{ image: null }, 'invalid_image'],
      [image('image/jpeg', ''), 'invalid_image'],
      [image('image/jpeg', 1), 'invalid_image'],
      [image('image/gif', JPEG), 'unsupported_type'],
      [image(null, JPEG), 'unsupported_type'],
      [image('image/png', JPEG), 'invalid_image'], // 形式と中身が違う
      [image('image/jpeg', '/9j/!!!!'), 'invalid_image'],
      [image('image/jpeg', `${JPEG}A`), 'invalid_image'],
      [image('image/jpeg', tooLong), 'image_too_large'],
    ] as const) {
      const r = await call(body)
      expect(r).toMatchObject({ status: 400, code })
      expect(r.message).toMatch(/写真/)
    }
    expect(claim).not.toHaveBeenCalled()
  })
  it('1日の上限を超えたら、AIを呼ばずに断る', async () => {
    const { ai, call } = setup({ claim: () => json([{ allowed: false, used: 20, daily_limit: 20 }]) })
    const r = await call()
    expect(r).toMatchObject({ status: 429, code: 'rate_limited' })
    expect(r.message).toContain('1日20回')
    expect(ai).not.toHaveBeenCalled()
  })
  it('回数を確認できないときは、AIを呼ばない', async () => {
    for (const claim of [
      () => json({ code: 'PGRST202' }, 404),
      () => json([]),
      () => Promise.reject(new Error('down')),
    ]) {
      const { ai, call } = setup({ claim })
      expect(await call()).toMatchObject({ status: 503, code: 'usage_unavailable' })
      expect(ai).not.toHaveBeenCalled()
    }
  })
  it('AI側の失敗を、内部の事情を出さずに伝える', async () => {
    const detail = (status: number, message = 'internal detail') => () => json({ error: { message } }, status)
    for (const [ai, status, code] of [
      [detail(429), 429, 'ai_rate_limited'],
      [detail(403), 502, 'ai_config'],
      [detail(404), 502, 'ai_config'],
      [detail(400, 'API key not valid. internal detail'), 502, 'ai_config'],
      [detail(400), 422, 'ai_rejected'],
      [detail(500), 502, 'ai_unavailable'],
      [detail(503), 502, 'ai_unavailable'],
      [() => Promise.reject(new TypeError('internal detail')), 502, 'ai_unavailable'],
      [() => json({ promptFeedback: { blockReason: 'SAFETY' } }), 502, 'no_result'],
      [() => json({ candidates: [{ finishReason: 'MAX_TOKENS' }] }), 502, 'no_result'],
      [() => new Response('<html>internal detail'), 502, 'no_result'],
      [() => gemini('{"name": "途中で'), 502, 'bad_response'],
      [() => gemini('{}'), 422, 'not_recognized'],
    ] as [Route, number, string][]) {
      const r = await setup({ ai }).call()
      expect(r).toMatchObject({ status, code })
      expect(r.message).toMatch(/[ぁ-ん]/)
      expect(r.message).not.toMatch(/internal|secret-key|gemini/i)
    }
  })
  it('時間内に終わらなければ打ち切る', async () => {
    const ai: Route = ({ signal }) =>
      new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason)))
    expect(await setup({ ai }).call(undefined, {}, 20)).toMatchObject({ status: 504, code: 'timeout' })
  })
  it('考える過程を除き、コードの囲みがあっても読み取る', async () => {
    const ai = () =>
      json({
        candidates: [
          { content: { parts: [{ text: '考え中', thought: true }, { text: `\`\`\`json\n${JSON.stringify(AI)}\n\`\`\`` }] } },
        ],
      })
    expect(await setup({ ai }).call()).toMatchObject({ status: 200, recognition: { name: AI.name } })
  })
})

describe('normalize', () => {
  it('知らない項目と想定外の値を捨てる', () => {
    const r = normalize({
      ...AI,
      evil: '<script>',
      category: 'spaceship',
      season: ['winter', 'rainy', 'winter', 1],
      brand: '不明',
      formality: 9,
      colors: ['白、黒', 3, '白', ''],
      pattern: { a: 1 },
      tags: [{ tag: 'A', confidence: 2, extra: 1 }, { tag: 'A', confidence: 0.1 }, { tag: 'B' }, null, 'C'],
      confidence: { ...AI.confidence, extra: 1 },
    })!
    expect(r).not.toHaveProperty('evil')
    expect(r).toMatchObject({
      category: null,
      season: ['winter'],
      brand: null,
      formality: null,
      colors: ['白', '黒'],
      pattern: null,
      tags: [{ tag: 'A', confidence: 1 }],
    })
    expect(Object.keys(r.confidence)).toEqual(Object.keys(AI.confidence))
    // 値がない項目の確信度は残さない
    expect(r.confidence).toMatchObject({ category: null, brand: null, pattern: null })
  })
  it('確信度を0〜1に丸める', () => {
    const r = normalize({
      ...AI,
      confidence: { name: 1.7, category: -3, colors: 0.456, pattern: '0.9', material: NaN },
    })!
    expect(r.confidence).toEqual({
      name: 1, category: 0, colors: 0.46, pattern: null, material: null, season: null, brand: null,
    })
  })
  it('長さと件数を抑える', () => {
    const many = Array.from({ length: 50 }, (_, i) => `語${i}`)
    const r = normalize({
      ...AI,
      name: '👟'.repeat(500),
      colors: many,
      search_keywords: many,
      tags: many.map((tag) => ({ tag, confidence: 0.5 })),
    })!
    expect(r.name).toBe('👟'.repeat(80))
    expect([r.colors.length, r.search_keywords.length, r.tags.length]).toEqual([5, 4, 8])
  })
  it('検索語がなければ名前で代える。服の情報がなければ null', () => {
    expect(normalize({ ...AI, search_keywords: [] })!.search_keywords).toEqual([AI.name])
    for (const v of [null, [], 'x', {}, { name: 'null', colors: [], tags: [{ tag: '空', confidence: 1 }] }]) {
      expect(normalize(v)).toBeNull()
    }
  })
})
