// Edge Function import-url: 商品ページのURLから、名前・ブランド・画像・サイト名を読み取る。
// { image_url } を渡すと、その画像そのものを返す。
//
// verify_jwt は既定（有効）のまま使う。ただしその検査は API キーだけでも通るため、
// 利用者としてログインしているかを、ここでも Auth サーバーに問い合わせて確かめる。

import { handle, type Deps } from './handler.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''

const verifyUser: Deps['verifyUser'] = async (authorization, apikey) => {
  const key = apikey ?? Deno.env.get('SUPABASE_ANON_KEY') ?? ''
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { Authorization: authorization, apikey: key },
    signal: AbortSignal.timeout(5000),
  })
  if (!res.ok) {
    await res.body?.cancel()
    return false
  }
  const user: { id?: unknown; is_anonymous?: unknown } = await res.json()
  return typeof user.id === 'string' && user.is_anonymous !== true
}

/** Deno の名前解決が使えない環境のための代わり（DNS over HTTPS）。ホスト名だけを送る */
async function resolveOverHttps(host: string, type: 'A' | 'AAAA', signal: AbortSignal) {
  const query = new URLSearchParams({ name: host, type })
  const res = await fetch(`https://cloudflare-dns.com/dns-query?${query}`, {
    headers: { Accept: 'application/dns-json' },
    signal,
  })
  if (!res.ok) throw new Error('DNS lookup failed')
  const body: { Status: number; Answer?: { type: number; data: string }[] } = await res.json()
  // 0 = 成功、3 = 名前が存在しない。それ以外は「確認できなかった」として拒否に倒す
  if (body.Status !== 0 && body.Status !== 3) throw new Error('DNS lookup failed')
  const wanted = type === 'A' ? 1 : 28 // CNAME の行を除く
  return (body.Answer ?? []).filter((a) => a.type === wanted).map((a) => a.data)
}

const resolve: Deps['resolve'] = async (host, signal) => {
  const lookup = async (type: 'A' | 'AAAA'): Promise<string[]> => {
    try {
      return await Deno.resolveDns(host, type, { signal })
    } catch (e) {
      if (e instanceof Deno.errors.NotFound) return []
      return await resolveOverHttps(host, type, signal)
    }
  }
  return (await Promise.all([lookup('A'), lookup('AAAA')])).flat()
}

const fetchPage: Deps['fetchPage'] = (url, signal, accept) =>
  fetch(url, {
    redirect: 'manual',
    signal,
    // 利用者のトークンや個人情報は付けない
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; ClosetImporter/1.0)',
      Accept: accept,
      'Accept-Language': 'ja,en;q=0.5',
    },
  })

Deno.serve((req) => handle(req, { fetchPage, resolve, verifyUser }))
