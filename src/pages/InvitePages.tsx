import { useState, type FormEvent } from 'react'
import { Field, SubHeader } from '../components/parts'
import { SharingScope } from '../components/SharingSection'
import { replaceRoute } from '../lib/router'
import { isInviteCode, signupErrorMessage } from '../lib/sharing'
import { supabase } from '../lib/supabase'
import { useHref, useStore, useToast } from '../store'
import { useAction } from '../useAction'
import { AuthLayout, ErrorText, LoginPage, MIN_PASSWORD } from './AuthPages'

const BROKEN_LINK =
  'この招待リンクは正しくありません。途中で切れていないか確認し、もう一度開いてください。'

/** ログイン済みの人が開いた招待リンク */
export function InviteAcceptPage({ code }: { code: string }) {
  const { repo } = useStore()
  const link = useHref()
  const toast = useToast()
  const { busy, error, run } = useAction()
  const valid = isInviteCode(code)
  return (
    <>
      <SubHeader title="共有の招待" back={link('/profile')} />
      <div className="invite">
        {valid ? (
          <>
            <p>
              承認すると、招待した人とあなたが、お互いのクローゼットを見られるようになります。心当たりのある相手からのリンクか、確かめてください。
            </p>
            <SharingScope />
            <p className="hint">共有は、プロフィールからいつでもやめられます。</p>
            <ErrorText message={error} />
            <button
              type="button"
              className="button button-accent button-full"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const { partnerId } = await repo.acceptInvite(code)
                  toast('共有を始めました。')
                  replaceRoute(link(`/partner/${partnerId}`))
                })
              }
            >
              {busy ? '承認しています…' : '承認して共有する'}
            </button>
          </>
        ) : (
          <ErrorText message={BROKEN_LINK} />
        )}
        <a className="button button-outline button-full" href={link('/')}>
          {valid ? '承認しない' : 'クローゼットへ戻る'}
        </a>
      </div>
    </>
  )
}

/** 未ログインの人が開いた招待リンク。新しく登録するか、ログインして承認へ進む */
export function InviteSignupPage({ code }: { code: string }) {
  const [hasAccount, setHasAccount] = useState(false)
  const [v, setV] = useState({ name: '', email: '', password: '' })
  const toast = useToast()
  const { busy, error, run } = useAction()
  const set = (key: keyof typeof v) => (value: string) => setV((p) => ({ ...p, [key]: value }))

  if (!isInviteCode(code)) {
    return (
      <AuthLayout lead="共有の招待">
        <ErrorText message={BROKEN_LINK} />
        <a className="button button-outline button-full" href="#/">
          ログイン画面へ
        </a>
      </AuthLayout>
    )
  }
  if (hasAccount) return <LoginPage notice={null} onBackToInvite={() => setHasAccount(false)} />

  async function signup() {
    const email = v.email.trim()
    if (!v.name.trim()) throw new Error('表示名を入力してください。')
    if (!email) throw new Error('メールアドレスを入力してください。')
    if (v.password.length < MIN_PASSWORD) {
      throw new Error(`パスワードは${MIN_PASSWORD}文字以上にしてください。`)
    }
    const res = await supabase.functions.invoke('invite-signup', {
      body: { invite_code: code, email, password: v.password, display_name: v.name.trim() },
    })
    if (res.error) throw new Error(await signupErrorMessage(res.error))

    // 招待は登録と同時に承認済み。ログインに失敗しても、同じ情報でログインし直せる
    const login = await supabase.auth.signInWithPassword({ email, password: v.password })
    toast(login.error ? '登録が済みました。ログインしてください。' : '登録して、共有を始めました。')
    replaceRoute(login.error ? '#/login' : '#/profile')
  }

  return (
    <AuthLayout lead="クローゼットの共有に招待されています。">
      <SharingScope />
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          run(signup)
        }}
        noValidate
      >
        <Field label="表示名" hint="共有する相手に表示されます">
          <input
            type="text"
            autoComplete="nickname"
            maxLength={50}
            value={v.name}
            onChange={(e) => set('name')(e.target.value)}
          />
        </Field>
        <Field label="メールアドレス" hint="確認メールは届きません。打ち間違いに注意してください">
          <input
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            value={v.email}
            onChange={(e) => set('email')(e.target.value)}
          />
        </Field>
        <Field label="パスワード" hint={`${MIN_PASSWORD}文字以上`}>
          <input
            type="password"
            autoComplete="new-password"
            value={v.password}
            onChange={(e) => set('password')(e.target.value)}
          />
        </Field>
        <ErrorText message={error} />
        <button type="submit" className="button button-accent button-full" disabled={busy}>
          {busy ? '登録しています…' : '登録して共有を始める'}
        </button>
      </form>
      <p className="or">または</p>
      <button
        type="button"
        className="button button-outline button-full"
        onClick={() => setHasAccount(true)}
      >
        アカウントを持っている方はログイン
      </button>
    </AuthLayout>
  )
}
