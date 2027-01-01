import { useState, type FormEvent, type ReactNode } from 'react'
import { Field } from '../components/parts'
import { errorMessage } from '../lib/errors'
import { startGoogleLogin } from '../lib/oauth'
import { supabase } from '../lib/supabase'
import { useAction } from '../useAction'

export const MIN_PASSWORD = 8

function useSubmit(action: () => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, setError, onSubmit }
}

export function AuthLayout({ lead, children }: { lead: string; children: ReactNode }) {
  return (
    <main className="auth">
      <h1 className="wordmark">CLOSET</h1>
      <p className="muted">{lead}</p>
      {children}
    </main>
  )
}

export const ErrorText = ({ message }: { message: string | null }) =>
  message && (
    <p className="form-error" role="alert">
      {message}
    </p>
  )

/** Google のブランド規定に合わせ、ロゴは指定の4色のまま使う */
const GoogleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
)

export function LoginPage({
  notice,
  onBackToInvite,
}: {
  notice: string | null
  /** 招待リンクから来たとき。ログインすると、同じURLのまま承認の画面になる */
  onBackToInvite?: () => void
}) {
  const [mode, setMode] = useState<'login' | 'reset'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [sent, setSent] = useState(false)

  const { busy, error, setError, onSubmit } = useSubmit(async () => {
    if (!email.trim()) throw new Error('メールアドレスを入力してください。')
    if (mode === 'login') {
      if (!password) throw new Error('パスワードを入力してください。')
      const res = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (res.error) throw res.error
    } else {
      const res = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: window.location.origin + import.meta.env.BASE_URL,
      })
      if (res.error) throw res.error
      setSent(true)
    }
  })

  const google = useAction()

  function switchMode(next: 'login' | 'reset') {
    setMode(next)
    setError(null)
    setSent(false)
  }

  return (
    <AuthLayout lead={mode === 'login' ? '手持ちの服を、いつでも見渡せる。' : 'パスワードの再設定'}>
      <ErrorText message={mode === 'login' ? notice : null} />
      {onBackToInvite && mode === 'login' && (
        <p className="notice">
          ログインすると、招待を承認する画面に進みます。Googleでログインしている方は、先に
          <a className="text-link" href="#/">
            ログイン画面
          </a>
          からログインし、招待リンクを開き直してください。
        </p>
      )}
      <form onSubmit={onSubmit} noValidate>
        <Field label="メールアドレス">
          <input
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        {mode === 'login' && (
          <Field label="パスワード">
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        )}
        <ErrorText message={error} />
        {sent && (
          <p className="notice" role="status">
            登録済みのアドレスであれば、再設定用のリンクが届きます。メールを確認してください。
          </p>
        )}
        <button type="submit" className="button button-full" disabled={busy}>
          {mode === 'login'
            ? busy
              ? 'ログインしています…'
              : 'ログイン'
            : busy
              ? '送信しています…'
              : '再設定メールを送る'}
        </button>
      </form>
      {/* Google から戻ると招待リンクのURLが失われるため、招待の途中では出さない */}
      {mode === 'login' && !onBackToInvite && (
        <>
          <p className="or">または</p>
          <ErrorText message={google.error} />
          <button
            type="button"
            className="button button-outline button-full"
            disabled={google.busy}
            onClick={() => google.run(startGoogleLogin)}
          >
            <GoogleIcon />
            {google.busy ? 'Googleへ移動しています…' : 'Googleでログイン'}
          </button>
        </>
      )}
      <button
        type="button"
        className="button button-quiet button-full"
        onClick={() => switchMode(mode === 'login' ? 'reset' : 'login')}
      >
        {mode === 'login' ? 'パスワードを忘れた方' : 'ログインに戻る'}
      </button>
      {onBackToInvite ? (
        <button
          type="button"
          className="button button-outline button-full"
          onClick={onBackToInvite}
        >
          新しく登録する
        </button>
      ) : (
        <a className="button button-outline button-full demo-link" href="#/demo">
          デモを見る
        </a>
      )}
    </AuthLayout>
  )
}

export function NewPasswordPage({
  onDone,
  onCancel,
}: {
  onDone: () => void
  onCancel: () => void
}) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const { busy, error, onSubmit } = useSubmit(async () => {
    if (password.length < MIN_PASSWORD) {
      throw new Error(`パスワードは${MIN_PASSWORD}文字以上にしてください。`)
    }
    if (password !== confirm) throw new Error('確認用のパスワードが一致しません。')
    const res = await supabase.auth.updateUser({ password })
    if (res.error) throw res.error
    onDone()
  })
  return (
    <AuthLayout lead="新しいパスワードを決めてください。">
      <form onSubmit={onSubmit} noValidate>
        <Field label="新しいパスワード" hint={`${MIN_PASSWORD}文字以上`}>
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label="新しいパスワード（確認）">
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </Field>
        <ErrorText message={error} />
        <button type="submit" className="button button-full" disabled={busy}>
          {busy ? '変更しています…' : 'パスワードを変更'}
        </button>
      </form>
      <button type="button" className="button button-quiet button-full" onClick={onCancel}>
        変更せずログアウト
      </button>
    </AuthLayout>
  )
}
