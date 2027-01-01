import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Shell } from './components/Shell'
import { Loading, StoreProvider } from './components/StoreProvider'
import { demoRepo } from './lib/demo'
import { errorMessage } from './lib/errors'
import { takeOAuthPending } from './lib/oauth'
import { createSupabaseRepo } from './lib/repo'
import { parseHash, replaceRoute, useHash } from './lib/router'
import { supabase } from './lib/supabase'
import { LoginPage, NewPasswordPage } from './pages/AuthPages'
import { InviteSignupPage } from './pages/InvitePages'
import { ToastContext } from './store'

type Auth = { ready: boolean; user: { id: string; email: string | null } | null }

/**
 * 認証リンクの後始末。supabase-js の初期化が済んだ後に呼ぶ。
 * 成功時は supabase-js がハッシュを消すので、残っていれば失敗したということ。
 * トークンをURLに残さないよう消して、画面に出すメッセージを返す。
 */
function consumeFailedAuthHash(): string | null {
  const { hash, pathname } = window.location
  const oauth = takeOAuthPending()
  // OAuth の失敗は、ハッシュに加えてクエリにも付いてくることがある
  const query = new URLSearchParams(window.location.search)
  const inQuery = query.has('error') || query.has('error_code')
  const search = inQuery ? '' : window.location.search
  if (inQuery && (!hash || hash.startsWith('#/'))) {
    window.history.replaceState(null, '', pathname + hash)
    return authFailure(query.get('error_code'), oauth)
  }
  if (!hash || hash.startsWith('#/')) return null
  const params = new URLSearchParams(hash.slice(1))
  const code = params.get('error_code')
  const failed = code || params.has('error') || params.has('access_token')
  window.history.replaceState(null, '', pathname + search)
  if (!failed) return null
  return authFailure(code, oauth)
}

function authFailure(code: string | null, oauth: boolean): string {
  return errorMessage({
    code,
    message: oauth
      ? 'Googleログインを完了できませんでした。もう一度試すか、パスワードでログインしてください。'
      : 'リンクを確認できませんでした。もう一度メールを送ってください。',
  })
}

export default function App() {
  const hash = useHash()
  const route = useMemo(() => parseHash(hash), [hash])
  const [auth, setAuth] = useState<Auth>({ ready: false, user: null })
  const [recovering, setRecovering] = useState(false)
  const [linkError, setLinkError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const timer = useRef<number>(undefined)

  const toast = useCallback((text: string) => {
    window.clearTimeout(timer.current)
    setMessage(text)
    timer.current = window.setTimeout(() => setMessage(null), 4000)
  }, [])

  useEffect(() => {
    // このコールバック内で supabase を await するとロックするため、状態の更新だけ行う
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION') {
        const failure = consumeFailedAuthHash()
        if (failure) {
          setLinkError(failure)
          if (session) toast(failure)
        }
      }
      if (event === 'PASSWORD_RECOVERY') setRecovering(true)
      if (event === 'SIGNED_OUT') setRecovering(false)
      if (event === 'SIGNED_IN') setLinkError(null)
      const user = session && { id: session.user.id, email: session.user.email ?? null }
      setAuth({ ready: true, user })
    })
    return () => data.subscription.unsubscribe()
  }, [toast])

  const userId = auth.user?.id ?? null
  const repo = useMemo(() => (userId ? createSupabaseRepo(userId) : null), [userId])

  useEffect(() => {
    if (userId && route.page === 'login') replaceRoute('#/')
  }, [userId, route.page])

  const logout = async () => {
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    if (error) toast(errorMessage(error))
    else replaceRoute('#/login')
  }

  function screen() {
    if (recovering) {
      return (
        <NewPasswordPage
          onDone={() => {
            setRecovering(false)
            toast('パスワードを変更しました。')
            replaceRoute('#/')
          }}
          onCancel={logout}
        />
      )
    }
    if (route.demo) {
      return (
        <StoreProvider key="demo" repo={demoRepo} email={null}>
          <Shell route={route} hash={hash} onLogout={() => replaceRoute('#/login')} />
        </StoreProvider>
      )
    }
    if (!auth.ready) return <Loading />
    if (!repo || !auth.user) {
      if (route.page === 'invite') return <InviteSignupPage key={route.code} code={route.code} />
      return <LoginPage notice={linkError} />
    }
    return (
      <StoreProvider key={auth.user.id} repo={repo} email={auth.user.email} onLogout={logout}>
        <Shell route={route} hash={hash} onLogout={logout} />
      </StoreProvider>
    )
  }

  return (
    <ToastContext value={toast}>
      {screen()}
      <div className="toast-region" role="status">
        {message && <p className="toast">{message}</p>}
      </div>
    </ToastContext>
  )
}
