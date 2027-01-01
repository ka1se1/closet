// 要求の検査・ページの取得・応答の組み立て。Deno 固有の処理（名前解決など）は
// index.ts から受け取るので、vitest で通しの動作を確かめられる。

import { decodeHtml, extractProduct } from './extract.ts'
import { checkAddresses, checkUrl, ImportError } from './guard.ts'

export type Deps = {
  /** リダイレクトを追わずに取得する */
  fetchPage: (url: URL, signal: AbortSignal) => Promise<Response>
  /** A と AAAA の結果。見つからなければ空配列、確認できなければ例外 */
  resolve: (host: string, signal: AbortSignal) => Promise<string[]>
  /** ログイン中の利用者として有効なトークンか */
  verifyUser: (authorization: string, apikey: string | null) => Promise<boolean>
}

export const LIMITS = { timeoutMs: 8000, maxBytes: 1024 * 1024, maxRedirects: 3, maxUrl: 2000 }

const ALLOWED_ORIGIN = /^(?:https:\/\/ka1se1\.github\.io|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)$/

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

/** 上限まで読んだら打ち切る。必要な情報は head にあるため、途中まででも役に立つ */
async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = res.body?.getReader()
  if (!reader) return new Uint8Array()
  const out = new Uint8Array(maxBytes)
  let size = 0
  while (size < maxBytes) {
    const { done, value } = await reader.read()
    if (done) break
    const part = value.subarray(0, maxBytes - size)
    out.set(part, size)
    size += part.length
  }
  await reader.cancel().catch(() => {})
  return out.subarray(0, size)
}

async function fetchHtml(input: string, deps: Deps, signal: AbortSignal) {
  let url = checkUrl(input)
  for (let hop = 0; ; hop++) {
    checkAddresses(await deps.resolve(url.hostname.replace(/\.+$/, ''), signal))
    const res = await deps.fetchPage(url, signal)

    const location = res.headers.get('location')
    if ([301, 302, 303, 307, 308].includes(res.status) && location) {
      await res.body?.cancel().catch(() => {})
      if (hop >= LIMITS.maxRedirects) {
        throw new ImportError('too_many_redirects', '転送が多すぎるため、読み取れませんでした。')
      }
      url = checkUrl(location, url.href)
      continue
    }

    const type = res.headers.get('content-type') ?? ''
    if (!res.ok || !/^\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(type)) {
      await res.body?.cancel().catch(() => {})
      if (res.ok) throw new ImportError('not_html', '商品ページではないURLのようです。')
      throw res.status === 404 || res.status === 410
        ? new ImportError('not_found', 'ページが見つかりませんでした。URLを確認してください。')
        : new ImportError('refused', `サイト側に読み取りを断られました（${res.status}）。`)
    }
    return { url, html: decodeHtml(await readCapped(res, LIMITS.maxBytes), type) }
  }
}

/** 中断に対応していない処理が混ざっても、全体が時間内に終わるようにする */
function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ImportError('timeout', '時間内に読み取れませんでした。', 504))
      controller.abort()
    }, ms)
  })
  return Promise.race([run(controller.signal), timeout]).finally(() => clearTimeout(timer))
}

export async function handle(req: Request, deps: Deps, timeoutMs = LIMITS.timeoutMs): Promise<Response> {
  const origin = req.headers.get('origin')
  const headers = corsHeaders(origin)
  const fail = (e: ImportError) =>
    Response.json({ error: { code: e.code, message: e.message } }, { status: e.status, headers })

  if (origin && !ALLOWED_ORIGIN.test(origin)) {
    return fail(new ImportError('forbidden_origin', 'このサイトからは利用できません。', 403))
  }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'POST') {
    return fail(new ImportError('method_not_allowed', 'POST で呼び出してください。', 405))
  }

  try {
    const authorization = req.headers.get('authorization') ?? ''
    if (
      !/^Bearer\s+\S+$/i.test(authorization) ||
      !(await deps.verifyUser(authorization, req.headers.get('apikey')))
    ) {
      throw new ImportError('unauthorized', 'ログインし直してから、もう一度お試しください。', 401)
    }

    const body: unknown = await req.json().catch(() => null)
    const input = (body as { url?: unknown } | null)?.url
    if (typeof input !== 'string' || !input.trim() || input.length > LIMITS.maxUrl) {
      throw new ImportError('invalid_url', 'URLの形式を確認してください。', 400)
    }

    const { url, html } = await withTimeout((s) => fetchHtml(input.trim(), deps, s), timeoutMs)
    const product = extractProduct(html, url.href)
    if (!product.name && !product.image_url) {
      throw new ImportError('no_product', 'ページから商品の情報を見つけられませんでした。')
    }
    return Response.json({ product: { url: url.href, ...product } }, { headers })
  } catch (e) {
    if (e instanceof ImportError) return fail(e)
    // 取得先や内部の事情が分かる文言は返さず、ログにだけ残す
    console.error('import-url:', e instanceof Error ? e.name : 'unknown')
    return fail(new ImportError('fetch_failed', 'ページを取得できませんでした。', 502))
  }
}
