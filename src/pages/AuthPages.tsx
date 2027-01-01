import { useState, type FormEvent, type ReactNode } from 'react'
import { Field } from '../components/parts'
import { errorMessage } from '../lib/errors'
import { supabase } from '../lib/supabase'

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

  function switchMode(next: 'login' | 'reset') {
    setMode(next)
    setError(null)
    setSent(false)
  }

  return (
    <AuthLayout lead={mode === 'login' ? '手持ちの服を、いつでも見渡せる。' : 'パスワードの再設定'}>
      <ErrorText message={mode === 'login' ? notice : null} />
      {onBackToInvite && mode === 'login' && (
        <p className="notice">ログインすると、招待を承認する画面に進みます。</p>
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
