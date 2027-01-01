import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from './config'
import { supabase } from './supabase'

// 戻ってきたときの失敗が、メールのリンクと Google のどちらによるものかを見分ける印
const PENDING = 'closet:oauth'

export function takeOAuthPending(): boolean {
  const pending = sessionStorage.getItem(PENDING) !== null
  sessionStorage.removeItem(PENDING)
  return pending
}

/**
 * Google のログイン画面へ移動する。
 * 未設定のまま移動すると Supabase のエラー（JSON）だけの画面に置き去りになるので、
 * 先に公開設定を見て、使えないときはこの画面で知らせる。
 */
export async function startGoogleLogin(): Promise<void> {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
  })
  if (!res.ok) throw new Error('ログインの設定を確認できませんでした。時間をおいてお試しください。')
  const settings: { external?: { google?: boolean } } = await res.json()
  if (!settings.external?.google) throw { code: 'provider_disabled' }

  sessionStorage.setItem(PENDING, '1')
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      // 公開URLでもローカルでも、いま開いているアプリに戻す
      redirectTo: window.location.origin + import.meta.env.BASE_URL,
      // 別のアカウントを選び直せるようにする
      queryParams: { prompt: 'select_account' },
    },
  })
  if (error) {
    sessionStorage.removeItem(PENDING)
    throw error
  }
}
