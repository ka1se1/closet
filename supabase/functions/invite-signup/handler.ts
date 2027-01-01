// 要求の検査と、登録の手順。Supabase への通信は index.ts から受け取るので、
// vitest で巻き戻しまで含めて確かめられる。

import { invalidInvite, LIMITS, SignupError, validateSignup, type SignupInput } from './validate.ts'

export type CreatedUser = { ok: true; id: string } | { ok: false; code: string }

export type Deps = {
  /** pending で期限内の招待があるか */
  isInviteOpen: (code: string) => Promise<boolean>
  /** 確認済みの利用者を作る。拒否された（登録済みなど）ときは ok: false、通信の失敗は例外 */
  createUser: (input: Pick<SignupInput, 'email' | 'password' | 'displayName'>) => Promise<CreatedUser>
  saveProfile: (userId: string, displayName: string) => Promise<void>
  /** DB の accept_invite_for。使えない招待なら false、それ以外の失敗は例外 */
  acceptInvite: (code: string, userId: string) => Promise<boolean>
  deleteUser: (userId: string) => Promise<void>
}

// import-url の handler.ts と同じ許可範囲。関数ごとに単独でデプロイするため、共有せず写している
const ALLOWED_ORIGIN = /^(?:https:\/\/ka1se1\.github\.io|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)$/

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    ...(origin && ALLOWED_ORIGIN.test(origin) && { 'Access-Control-Allow-Origin': origin }),
    Vary: 'Origin',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage',
    'Access-Control-Max-Age': '3600',
  }
}

/** メールアドレス・パスワード・招待コードはログに出さない */
const logFailure = (step: string, e: unknown, userId = '') =>
  console.error(`invite-signup: ${step}:`, e instanceof Error ? e.message : 'unknown', userId)

async function register(input: SignupInput, deps: Deps): Promise<void> {
  // 有効な招待がなければ、メールアドレスの登録状況に関わる処理へ進まない
  if (!(await deps.isInviteOpen(input.inviteCode))) throw invalidInvite()

  const user = await deps.createUser(input)
  if (!user.ok) {
    if (user.code === 'weak_password') {
      throw new SignupError('weak_password', 'パスワードが弱すぎます。もっと長く、推測されにくいものにしてください。')
    }
    console.error('invite-signup: createUser refused:', user.code)
    // 登録済みかどうかは断定しない
    throw new SignupError(
      'signup_failed',
      'このメールアドレスでは登録できませんでした。すでに登録している場合は、ログインしてから招待を承認してください。',
      422,
    )
  }

  // ここから先で失敗したら、いま作った利用者を消して元に戻す。消すのは createUser が返した
  // ID だけで、メールアドレスから探して消すことはしない（既存の利用者に触れないため）
  try {
    await deps.saveProfile(user.id, input.displayName)
    if (!(await deps.acceptInvite(input.inviteCode, user.id))) throw invalidInvite()
  } catch (e) {
    try {
      await deps.deleteUser(user.id)
    } catch (rollback) {
      logFailure('rollback failed, user remains', rollback, user.id)
      throw new SignupError(
        'rollback_failed',
        '登録を最後まで終えられませんでした。同じメールアドレスとパスワードでログインできるか試し、できなければ招待した人に連絡してください。',
        500,
      )
    }
    throw e
  }
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const origin = req.headers.get('origin')
  const headers = corsHeaders(origin)
  const fail = (e: SignupError) =>
    Response.json({ error: { code: e.code, message: e.message } }, { status: e.status, headers })

  if (origin && !ALLOWED_ORIGIN.test(origin)) {
    return fail(new SignupError('forbidden_origin', 'このサイトからは利用できません。', 403))
  }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'POST') {
    return fail(new SignupError('method_not_allowed', 'POST で呼び出してください。', 405))
  }

  try {
    const tooLarge = () => new SignupError('too_large', '入力が長すぎます。', 413)
    if (Number(req.headers.get('content-length') ?? 0) > LIMITS.maxBody) throw tooLarge()
    const raw = await req.text()
    if (raw.length > LIMITS.maxBody) throw tooLarge()
    let body: unknown = null
    try {
      body = JSON.parse(raw)
    } catch {
      // 形の検査で、入力の誤りとして扱う
    }
    await register(validateSignup(body), deps)
    return Response.json({ ok: true }, { status: 201, headers })
  } catch (e) {
    if (e instanceof SignupError) return fail(e)
    logFailure('failed', e)
    return fail(
      new SignupError('unavailable', '登録できませんでした。時間をおいて、もう一度お試しください。', 502),
    )
  }
}
