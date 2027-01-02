// 要求の検査・回数の確認・Gemini の呼び出し・応答の組み立て。Deno 固有の処理（環境変数など）は
// index.ts から受け取るので、vitest で通しの動作を確かめられる。

import { buildPrompt, cleanHint, normalize, RESPONSE_SCHEMA, type Recognition } from './result.ts'

export type Config = {
  supabaseUrl: string
  anonKey: string
  /** 空文字なら未設定 */
  geminiKey: string
  model: string
  /** model が一時的に使えないときの代わり。空文字なら代えない */
  fallbackModel: string
  dailyLimit: number
}
export type Deps = {
  fetch: (url: string, init: RequestInit) => Promise<Response>
  /** やり直す前の待ち。テストで待たずに済むように差し替えられる */
  sleep?: (ms: number) => Promise<void>
  config: Config
}

export const DEFAULTS = {
  model: 'gemini-3.8-flash',
  fallbackModel: 'gemini-3.5-flash-lite',
  dailyLimit: 20,
}

export const LIMITS = {
  /** Gemini にかけてよい時間。やり直しと待ちも含めた合計 */
  timeoutMs: 45_000,
  /** そのうち1回の呼び出しにかけてよい時間。返事がないモデルで、全体を使い切らないため */
  attemptTimeoutMs: 15_000,
  /** 同じモデルでやり直す前の待ち */
  retryDelayMs: 1000,
  /** 残り時間がこれより短ければ、やり直さない */
  minRetryMs: 5000,
  supabaseTimeoutMs: 5000,
  /** 写真の大きさの上限（base64 を戻したあと） */
  maxImageBytes: 2 * 1024 * 1024,
}
const MAX_BASE64 = Math.ceil(LIMITS.maxImageBytes / 3) * 4

/** 対応する形式と、base64 にしたときの先頭。中身が画像でないものに回数を使わせない */
const IMAGE_PREFIX = new Map([
  ['image/jpeg', '/9j/'],
  ['image/png', 'iVBORw0KGgo'],
  ['image/webp', 'UklGR'],
])

const ALLOWED_ORIGIN = /^(?:https:\/\/ka1se1\.github\.io|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)$/

/** 利用者に見せてよい文言だけを持つエラー */
export class RecognizeError extends Error {
  code: string
  status: number
  constructor(code: string, message: string, status: number) {
    super(message)
    this.code = code
    this.status = status
  }
}

/** 0 は「使わせない」。数として読めなければ既定値にする */
export function parseLimit(value: string | undefined): number {
  return value && /^\s*\d{1,6}\s*$/.test(value) ? Number(value) : DEFAULTS.dailyLimit
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    ...(origin && ALLOWED_ORIGIN.test(origin) && { 'Access-Control-Allow-Origin': origin }),
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    // supabase-js が送るヘッダー（@supabase/supabase-js/cors と同じ）
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage',
    'Access-Control-Max-Age': '3600',
  }
}

type Auth = { Authorization: string; apikey: string }

/** ログイン中の利用者の id。利用者として有効なトークンでなければ null */
async function verifyUser(auth: Auth, { fetch, config }: Deps): Promise<string | null> {
  const res = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
    headers: auth,
    signal: AbortSignal.timeout(LIMITS.supabaseTimeoutMs),
  })
  if (!res.ok) {
    await res.body?.cancel()
    return null
  }
  const user: { id?: unknown; is_anonymous?: unknown } = await res.json()
  return typeof user.id === 'string' && user.is_anonymous !== true ? user.id : null
}

/** 今日の1回分を数える。利用者のトークンで呼ぶので、DB の auth.uid() が本人になる */
async function claimUsage(auth: Auth, { fetch, config }: Deps): Promise<void> {
  // 数えられないときは断る。通してしまうと、上限が効かないまま課金されうる
  const unavailable = () =>
    new RecognizeError(
      'usage_unavailable',
      '利用回数を確認できませんでした。時間をおいてお試しください。',
      503,
    )
  let row: { allowed?: unknown } | undefined
  try {
    const res = await fetch(`${config.supabaseUrl}/rest/v1/rpc/claim_ai_recognition`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_limit: config.dailyLimit }),
      signal: AbortSignal.timeout(LIMITS.supabaseTimeoutMs),
    })
    if (!res.ok) {
      await res.body?.cancel()
      throw new Error(`HTTP ${res.status}`)
    }
    const body: unknown = await res.json()
    row = Array.isArray(body) ? body[0] : undefined
  } catch (e) {
    console.error('recognize-item: claim', e instanceof Error ? e.message : 'unknown')
    throw unavailable()
  }
  if (typeof row?.allowed !== 'boolean') throw unavailable()
  if (!row.allowed) {
    throw new RecognizeError(
      'rate_limited',
      `AI認識は1日${config.dailyLimit}回までです。明日またお試しください。`,
      429,
    )
  }
}

/** high なら、代わりのモデル（GEMINI_FALLBACK_MODEL）を先に試す */
type Quality = 'high' | 'normal'

/** 知らない値は通常の動作にする。写真が正しければ、認識はできるため */
const parseQuality = (body: unknown): Quality =>
  (body as { quality?: unknown } | null)?.quality === 'high' ? 'high' : 'normal'

type Image = { mimeType: string; data: string }

function parseImage(body: unknown): Image {
  const image = (body as { image?: { mime_type?: unknown; data?: unknown } | null } | null)?.image
  const { mime_type: mimeType, data } = image ?? {}
  if (typeof data !== 'string' || !data) {
    throw new RecognizeError('invalid_image', '写真を受け取れませんでした。選び直してください。', 400)
  }
  const prefix = typeof mimeType === 'string' ? IMAGE_PREFIX.get(mimeType) : undefined
  if (typeof mimeType !== 'string' || !prefix) {
    throw new RecognizeError('unsupported_type', '写真はJPEG・PNG・WebPのどれかにしてください。', 400)
  }
  if (data.length > MAX_BASE64) {
    throw new RecognizeError('image_too_large', '写真が大きすぎます。小さい写真を選んでください。', 400)
  }
  if (data.length % 4 !== 0 || !data.startsWith(prefix) || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
    throw new RecognizeError('invalid_image', '写真を読み取れませんでした。別の写真を選んでください。', 400)
  }
  return { mimeType, data }
}

/** Gemini の失敗を、利用者に見せてよい文言に置き換える */
async function geminiFailure(res: Response): Promise<RecognizeError> {
  const body = await res.text().catch(() => '')
  const { status } = res
  // 無効なキーは 403 ではなく 400 で返ることがある
  const badKey = /API_KEY_INVALID|API key not valid/i.test(body)
  if (status === 429) {
    return new RecognizeError(
      'ai_rate_limited',
      'AI側の利用上限に達しました。しばらく待ってからお試しください。',
      429,
    )
  }
  if (status === 401 || status === 403 || status === 404 || badKey) {
    return new RecognizeError(
      'ai_config',
      'AI認識の設定に問題があり、利用できませんでした。管理者はAPIキーとモデル名を確認してください。',
      502,
    )
  }
  if (status === 400 || status === 413) {
    return new RecognizeError(
      'ai_rejected',
      'この写真はAIで処理できませんでした。別の写真をお試しください。',
      422,
    )
  }
  return new RecognizeError(
    'ai_unavailable',
    'AIが混み合っているか、停止しています。時間をおいてお試しください。',
    502,
  )
}

type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: unknown; thought?: unknown }[] } }[]
}

/** 時間をおくか、モデルを代えれば通りうる失敗 */
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504])

type Attempt = { body: GeminiResponse | null } | { error: RecognizeError; retryable: boolean }

/** Gemini を1回呼ぶ。label は、何回目かをログに残すためのもの */
async function callGemini(
  image: Image,
  prompt: string,
  model: string,
  label: string,
  signal: AbortSignal,
  { fetch, config }: Deps,
): Promise<Attempt> {
  const log = `model=${model} attempt=${label}`
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'x-goog-api-key': config.geminiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ inlineData: image }, { text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: RESPONSE_SCHEMA,
            // 考える過程の分も含まれうるので、答えの長さより余裕を持たせる
            maxOutputTokens: 8192,
          },
        }),
        signal,
      },
    )
    if (!res.ok) {
      console.error('recognize-item: gemini HTTP', res.status, log)
      return { error: await geminiFailure(res), retryable: RETRYABLE_STATUS.has(res.status) }
    }
    const raw = await res.text()
    console.log('recognize-item: gemini HTTP', res.status, log)
    try {
      return { body: JSON.parse(raw) }
    } catch {
      return { body: null }
    }
  } catch (e) {
    const name = e instanceof Error ? e.name : 'unknown'
    console.error('recognize-item: gemini', name, log)
    // 時間切れも、混雑で返事がないだけのことがあるので、やり直す
    return {
      error:
        name === 'TimeoutError' || name === 'AbortError'
          ? new RecognizeError('timeout', '時間内に認識が終わりませんでした。もう一度お試しください。', 504)
          : new RecognizeError('ai_unavailable', 'AIに接続できませんでした。時間をおいてお試しください。', 502),
      retryable: true,
    }
  }
}

/** 一時的な失敗なら、代わりのモデルで、それでもだめなら少し待ってもう一度やり直す */
async function generate(
  image: Image,
  prompt: string,
  quality: Quality,
  deps: Deps,
  timeoutMs: number,
): Promise<GeminiResponse | null> {
  const { config, sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)) } = deps
  const normal = config.model.replace(/^models\//, '')
  const other = config.fallbackModel.replace(/^models\//, '')
  // high は順番を入れ替えるだけで、試す回数の上限は変えない
  const [model, fallback] = quality === 'high' && other ? [other, normal] : [normal, other]
  // 混雑は同じモデルで続きやすく、失敗が返るまでに10秒ほどかかることもある。
  // 別のモデルなら混み具合も別なので、先に、待たずに試す
  const retries =
    fallback && fallback !== model
      ? [
          { model: fallback, delayMs: 0 },
          { model: fallback, delayMs: LIMITS.retryDelayMs },
        ]
      : [{ model, delayMs: LIMITS.retryDelayMs }]

  // 1回ごとに区切りつつ、全体の期限も超えない。やり直しても、利用者を待たせる上限は変わらない
  const deadline = Date.now() + timeoutMs
  const attemptSignal = () => AbortSignal.timeout(Math.min(LIMITS.attemptTimeoutMs, deadline - Date.now()))
  const total = retries.length + 1
  let result = await callGemini(image, prompt, model, `1/${total}`, attemptSignal(), deps)
  for (const [i, next] of retries.entries()) {
    if (!('error' in result) || !result.retryable) break
    if (deadline - Date.now() - next.delayMs < LIMITS.minRetryMs) break
    if (next.delayMs) await sleep(next.delayMs)
    result = await callGemini(image, prompt, next.model, `${i + 2}/${total}`, attemptSignal(), deps)
  }
  if ('error' in result) throw result.error
  return result.body
}

async function recognize(
  image: Image,
  hint: string,
  quality: Quality,
  deps: Deps,
  timeoutMs: number,
): Promise<Recognition> {
  const body = await generate(image, buildPrompt(hint), quality, deps, timeoutMs)
  const parts = body?.candidates?.[0]?.content?.parts
  const text = (Array.isArray(parts) ? parts : [])
    .map((p) => (typeof p?.text === 'string' && p.thought !== true ? p.text : ''))
    .join('')
    .trim()
  // 安全フィルターで止められたときも、ここに来る
  if (!text) {
    throw new RecognizeError('no_result', 'AIから結果を得られませんでした。別の写真をお試しください。', 502)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    throw new RecognizeError('bad_response', 'AIの結果を読み取れませんでした。もう一度お試しください。', 502)
  }
  const result = normalize(parsed)
  if (!result) {
    throw new RecognizeError(
      'not_recognized',
      '写真から服を見つけられませんでした。服が大きく写った写真をお試しください。',
      422,
    )
  }
  return result
}

export async function handle(req: Request, deps: Deps, timeoutMs = LIMITS.timeoutMs): Promise<Response> {
  const origin = req.headers.get('origin')
  const headers = corsHeaders(origin)
  const fail = (e: RecognizeError) =>
    Response.json({ error: { code: e.code, message: e.message } }, { status: e.status, headers })

  if (origin && !ALLOWED_ORIGIN.test(origin)) {
    return fail(new RecognizeError('forbidden_origin', 'このサイトからは利用できません。', 403))
  }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'POST') {
    return fail(new RecognizeError('method_not_allowed', 'POST で呼び出してください。', 405))
  }

  try {
    const auth: Auth = {
      Authorization: req.headers.get('authorization') ?? '',
      apikey: req.headers.get('apikey') ?? deps.config.anonKey,
    }
    if (!/^Bearer\s+\S+$/i.test(auth.Authorization) || !(await verifyUser(auth, deps))) {
      throw new RecognizeError('unauthorized', 'ログインし直してから、もう一度お試しください。', 401)
    }
    // 設定と入力に問題がないと分かってから数える。使えなかった分で回数を減らさないため
    if (!deps.config.geminiKey) {
      throw new RecognizeError(
        'not_configured',
        'AI認識はまだ設定されていません。手で入力して保存できます。',
        503,
      )
    }
    // 本文を読み込む前に、明らかに大きすぎるものを断る（1000 は JSON の枠とヒントの分）
    if (Number(req.headers.get('content-length')) > MAX_BASE64 + 1000) {
      throw new RecognizeError('image_too_large', '写真が大きすぎます。小さい写真を選んでください。', 400)
    }
    const body: unknown = await req.json().catch(() => null)
    const image = parseImage(body)
    await claimUsage(auth, deps)
    // ヒントがおかしくても、写真が正しければ認識はできるので、断らずに整えて使う
    const hint = cleanHint((body as { hint?: unknown }).hint)
    const recognition = await recognize(image, hint, parseQuality(body), deps, timeoutMs)
    return Response.json({ recognition }, { headers })
  } catch (e) {
    if (e instanceof RecognizeError) return fail(e)
    // 内部の事情が分かる文言は返さず、ログにだけ残す
    console.error('recognize-item:', e instanceof Error ? e.name : 'unknown')
    return fail(new RecognizeError('failed', 'AI認識を利用できませんでした。時間をおいてお試しください。', 502))
  }
}
