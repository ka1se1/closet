const SESSION_EXPIRED = 'ログインの有効期限が切れました。ログインし直してください。'

const BY_CODE = new Map([
  ['invalid_credentials', 'メールアドレスかパスワードが違います。'],
  ['email_not_confirmed', 'メールアドレスの確認が済んでいません。'],
  ['over_email_send_rate_limit', 'メールの送信回数が上限に達しました。しばらく待ってからお試しください。'],
  ['over_request_rate_limit', '試行回数が多すぎます。しばらく待ってからお試しください。'],
  ['same_password', '今と同じパスワードは使えません。'],
  ['weak_password', 'パスワードが弱すぎます。もっと長く、推測されにくいものにしてください。'],
  ['otp_expired', 'リンクの有効期限が切れているか、使用済みです。もう一度メールを送ってください。'],
  ['signup_disabled', 'このGoogleアカウントで使える利用者が見つかりません。登録済みのメールアドレスと同じGoogleアカウントを選ぶか、パスワードでログインしてください。'],
  ['provider_disabled', 'Googleログインはまだ設定されていません。メールアドレスとパスワードでログインしてください。'],
  ['session_not_found', SESSION_EXPIRED],
  ['PGRST301', SESSION_EXPIRED],
  ['PGRST303', SESSION_EXPIRED],
  ['PGRST116', '対象のデータが見つからないか、変更する権限がありません。'],
  ['42501', 'この操作を行う権限がありません。'],
  ['23503', 'ほかのデータから使われているため、変更できませんでした。'],
  ['23505', '同じデータがすでに登録されています。'],
  ['23514', '入力値が許可された範囲にありません。'],
  // 0005 の accept_invite が返すコード
  ['CL001', '招待が無効か、期限が切れています。招待した人に、新しいリンクを作ってもらってください。'],
  ['CL002', '自分で作った招待は承認できません。リンクを相手に送ってください。'],
  ['CL003', 'この相手とは、すでに共有しています。'],
])

export class DemoError extends Error {
  constructor(message = 'デモでは保存できません。') {
    super(message)
  }
}

export function errorCode(e: unknown): string {
  const code = typeof e === 'object' && e !== null && 'code' in e ? e.code : ''
  return typeof code === 'string' ? code : ''
}

export function errorMessage(e: unknown): string {
  const known = BY_CODE.get(errorCode(e))
  if (known) return known
  const message =
    typeof e === 'object' && e !== null && 'message' in e ? String(e.message) : String(e)
  if (/failed to fetch|load failed|networkerror|fetch failed/i.test(message)) {
    return '通信できませんでした。電波の状態を確認して、もう一度お試しください。'
  }
  // 自前の日本語メッセージはそのまま、それ以外は原因を追えるよう原文を添える
  return /[ぁ-んァ-ヶ一-龠]/.test(message) ? message : `エラーが発生しました（${message}）`
}
