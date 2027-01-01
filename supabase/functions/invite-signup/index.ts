// Edge Function invite-signup: 招待リンクを受け取った人の、新規登録から共有の開始まで。
//
// 未ログインの人が使うので、verify_jwt は無効でデプロイする（--no-verify-jwt）。
// 代わりに、有効な招待コードを持っていることを登録の条件にする。公開サインアップは無効のままでよい。
//
// service_role の鍵は Supabase が環境変数で渡す。RLS を越えるので、応答にもログにも出さない。

import { handle, type Deps } from './handler.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function call(method: string, path: string, body?: unknown, prefer?: string): Promise<Response> {
  return fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      ...(prefer && { Prefer: prefer }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  })
}

/** 応答の本文には入力値が含まれうるので、例外には状態だけを入れる */
async function expectOk(res: Response, step: string): Promise<Response> {
  if (res.ok) return res
  await res.body?.cancel()
  throw new Error(`${step}: HTTP ${res.status}`)
}

const deps: Deps = {
  async isInviteOpen(code) {
    const query = new URLSearchParams({
      select: 'id',
      invite_code: `eq.${code}`,
      status: 'eq.pending',
      expires_at: `gt.${new Date().toISOString()}`,
    })
    const res = await expectOk(await call('GET', `/rest/v1/friend_links?${query}`), 'isInviteOpen')
    const rows: unknown = await res.json()
    return Array.isArray(rows) && rows.length === 1
  },

  async createUser({ email, password, displayName }) {
    const res = await call('POST', '/auth/v1/admin/users', {
      email,
      password,
      email_confirm: true,
      // handle_new_user が profiles.display_name に使う
      user_metadata: { name: displayName },
    })
    const body: { id?: unknown; error_code?: unknown } = await res.json().catch(() => ({}))
    if (res.ok && typeof body.id === 'string' && UUID.test(body.id)) return { ok: true, id: body.id }
    // 400 と 422 は入力や重複による拒否。それ以外は設定か障害なので、利用者のせいにしない
    if (res.status === 400 || res.status === 422) {
      return { ok: false, code: typeof body.error_code === 'string' ? body.error_code : 'unknown' }
    }
    throw new Error(`createUser: HTTP ${res.status}`)
  },

  async saveProfile(userId, displayName) {
    // 行は handle_new_user が作っているはずだが、なくても表示名が入るようにする
    const res = await call(
      'POST',
      '/rest/v1/profiles?on_conflict=user_id',
      { user_id: userId, display_name: displayName },
      'resolution=merge-duplicates,return=minimal',
    )
    await expectOk(res, 'saveProfile')
  },

  async acceptInvite(code, userId) {
    const res = await call('POST', '/rest/v1/rpc/accept_invite_for', { p_code: code, p_user_id: userId })
    if (res.status === 400) {
      const body: { code?: unknown } = await res.json().catch(() => ({}))
      if (typeof body.code === 'string' && body.code.startsWith('CL')) return false
      throw new Error('acceptInvite: HTTP 400')
    }
    await expectOk(res, 'acceptInvite')
    return true
  },

  async deleteUser(userId) {
    await expectOk(await call('DELETE', `/auth/v1/admin/users/${userId}`), 'deleteUser')
  },
}

Deno.serve((req) => handle(req, deps))
