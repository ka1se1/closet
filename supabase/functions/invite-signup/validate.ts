// 入力の検査。vitest からも読み込むため、Deno 固有の API は使わない。

/** 利用者に見せるエラー。code は画面側の出し分けに、status はHTTP応答に使う */
export class SignupError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, message: string, status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

export type SignupInput = {
  inviteCode: string
  email: string
  password: string
  displayName: string
}

export const LIMITS = { minPassword: 8, maxPasswordBytes: 72, maxName: 50, maxEmail: 254, maxBody: 4096 }

/** 存在しない・期限切れ・使用済み・形式違いのどれなのかは伝えない */
export const invalidInvite = () =>
  new SignupError(
    'invalid_invite',
    '招待リンクが無効か、期限が切れています。招待した人に、新しいリンクを作ってもらってください。',
  )

// DB の friend_links_invite_code_format と同じ形
const INVITE_CODE = /^[A-Za-z0-9_-]{32,128}$/
// 厳密な検査は Auth サーバーに任せ、明らかな打ち間違いだけをはじく
const EMAIL = /^[^\s@<>"(),:;[\]\\]+@[^\s@.]+(?:\.[^\s@.]+)+$/
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u

const text = (v: unknown) => (typeof v === 'string' ? v : '')

export function validateSignup(body: unknown): SignupInput {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>

  const inviteCode = text(b.invite_code).trim()
  if (!INVITE_CODE.test(inviteCode)) throw invalidInvite()

  const displayName = text(b.display_name).trim()
  if (!displayName || [...displayName].length > LIMITS.maxName || CONTROL.test(displayName)) {
    throw new SignupError('invalid_name', `表示名を${LIMITS.maxName}文字以内で入力してください。`)
  }

  const email = text(b.email).trim().toLowerCase()
  if (email.length > LIMITS.maxEmail || !EMAIL.test(email)) {
    throw new SignupError('invalid_email', 'メールアドレスの形式を確認してください。')
  }

  // 前後の空白もパスワードの一部なので、削らない
  const password = text(b.password)
  if ([...password].length < LIMITS.minPassword) {
    throw new SignupError('invalid_password', `パスワードは${LIMITS.minPassword}文字以上にしてください。`)
  }
  // bcrypt は72バイトより後ろを見ない
  if (new TextEncoder().encode(password).length > LIMITS.maxPasswordBytes) {
    throw new SignupError('invalid_password', 'パスワードが長すぎます。半角72文字以内にしてください。')
  }
  return { inviteCode, email, password, displayName }
}
