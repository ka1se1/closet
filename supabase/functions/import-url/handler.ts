// 要求の検査・ページの取得・応答の組み立て。Deno 固有の処理（名前解決など）は
// index.ts から受け取るので、vitest で通しの動作を確かめられる。

import { decodeHtml, extractProduct } from './extract.ts'
import { checkAddresses, checkUrl, ImportError } from './guard.ts'

export type Deps = {
  /** リダイレクトを追わずに取得する */
  fetchPage: (url: URL, signal: AbortSignal, accept: string) => Promise<Response>
  /** A と AAAA の結果。見つからなければ空配列、確認できなければ例外 */
  resolve: (host: string, signal: AbortSignal) => Promise<string[]>
  /** ログイン中の利用者として有効なトークンか */
  verifyUser: (authorization: string, apikey: string | null) => Promise<boolean>
}

export const LIMITS = {
  timeoutMs: 8000,
  maxBytes: 1024 * 1024,
  // 保存時に長辺1200pxへ縮小するので、それ以上に大きな元画像は要らない。高画質のPNGでも
  // たいてい収まり、関数のメモリとスマホの通信量を使いすぎない値として5MBにしている
  maxImageBytes: 5 * 1024 * 1024,
  maxRedirects: 3,
  maxUrl: 2000,
}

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

/** 上限を超えたらエラーにする。画像は途中までだと壊れるため、切り詰めない */
async function readWhole(res: Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = () =>
    new ImportError('image_too_large', `画像が大きすぎます（${maxBytes / 1024 / 1024}MBまで）。`)
  if (Number(res.headers.get('content-length')) > maxBytes) {
    await res.body?.cancel().catch(() => {})
    throw tooLarge()
  }
  const reader = res.body?.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    // content-length がない、または実際と違う場合にも、上限で止める
    if (size > maxBytes) {
      await reader.cancel().catch(() => {})
      throw tooLarge()
    }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

type Kind = {
  accept: string
  /** 受け付ける content-type */
  type: RegExp
  wrongType: () => ImportError
  notFound: string
}
const PAGE: Kind = {
  accept: 'text/html,application/xhtml+xml',
  type: /^\s*(?:text\/html|application\/xhtml\+xml)\b/i,
  wrongType: () => new ImportError('not_html', '商品ページではないURLのようです。'),
  notFound: 'ページが見つかりませんでした。URLを確認してください。',
}
// スクリプトを含められる SVG や、ブラウザで開けない形式は受け付けない
const IMAGE: Kind = {
  accept: 'image/webp,image/png,image/jpeg,image/gif;q=0.8',
  type: /^\s*image\/(?:jpe?g|pjpeg|png|webp|gif|avif)\s*(?:;|$)/i,
  wrongType: () =>
    new ImportError('not_image', '画像ではないURLか、対応していない形式の画像です。'),
  notFound: '画像が見つかりませんでした。URLを確認してください。',
}

/** 宛先を検査しながら取得する。転送先にも、毎回同じ検査をかける */
async function fetchChecked(input: string, kind: Kind, deps: Deps, signal: AbortSignal) {
  let url = checkUrl(input)
  for (let hop = 0; ; hop++) {
    checkAddresses(await deps.resolve(url.hostname.replace(/\.+$/, ''), signal))
    const res = await deps.fetchPage(url, signal, kind.accept)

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
    if (!res.ok || !kind.type.test(type)) {
      await res.body?.cancel().catch(() => {})
      if (res.ok) throw kind.wrongType()
      throw res.status === 404 || res.status === 410
        ? new ImportError('not_found', kind.notFound)
        : new ImportError('refused', `サイト側に読み取りを断られました（${res.status}）。`)
    }
    return { url, res, type }
  }
}

async function fetchHtml(input: string, deps: Deps, signal: AbortSignal) {
  const { url, res, type } = await fetchChecked(input, PAGE, deps, signal)
  return { url, html: decodeHtml(await readCapped(res, LIMITS.maxBytes), type) }
}

async function fetchImage(input: string, deps: Deps, signal: AbortSignal) {
  const { res } = await fetchChecked(input, IMAGE, deps, signal)
  const bytes = await readWhole(res, LIMITS.maxImageBytes)
  if (bytes.length === 0) throw IMAGE.wrongType()
  return bytes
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
    // { url } なら商品ページの読み取り、{ image_url } なら画像の取得
    const { url: pageUrl, image_url: imageUrl } = (body ?? {}) as Record<string, unknown>
    const wantsImage = pageUrl === undefined && imageUrl !== undefined
    const input = wantsImage ? imageUrl : pageUrl
    if (typeof input !== 'string' || !input.trim() || input.length > LIMITS.maxUrl) {
      throw new ImportError('invalid_url', 'URLの形式を確認してください。', 400)
    }

    if (wantsImage) {
      const bytes = await withTimeout((s) => fetchImage(input.trim(), deps, s), timeoutMs)
      // supabase-js は image/* を文字列として読んで壊すため、Blob で受け取れる型で返す
      return new Response(bytes, {
        headers: {
          ...headers,
          'Content-Type': 'application/octet-stream',
          'X-Content-Type-Options': 'nosniff',
        },
      })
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
    return fail(new ImportError('fetch_failed', 'サイトから取得できませんでした。', 502))
  }
}
