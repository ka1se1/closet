import { FunctionsHttpError } from '@supabase/supabase-js'
import { href } from './router'

// DB の friend_links_invite_code_format、invite-signup の validate.ts と同じ形
const INVITE_CODE = /^[A-Za-z0-9_-]{32,128}$/

export const isInviteCode = (code: string) => INVITE_CODE.test(code)
export const isUuid = (value: string) =>
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)

/** 推測できない招待コード。32バイトの乱数を base64url にした43文字 */
export function newInviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

/** コードはハッシュに入れる。サーバーにもリンク先のサイトにも送られない */
export function inviteUrl(code: string, demo = false): string {
  return window.location.origin + import.meta.env.BASE_URL + href(demo, `/invite/${code}`)
}

/** コードだけでも、招待リンク全体の貼り付けでも受け付ける。読めなければ null */
export function parseInviteInput(input: string): string | null {
  const text = input.trim()
  const code = /\/invite\/([^/?#\s]+)/.exec(text)?.[1] ?? text
  return isInviteCode(code) ? code : null
}

export async function signupErrorMessage(e: unknown): Promise<string> {
  if (e instanceof FunctionsHttpError) {
    const body: unknown = await (e.context as Response).json().catch(() => null)
    const message = (body as { error?: { message?: unknown } } | null)?.error?.message
    if (typeof message === 'string') return message
  }
  return '登録の機能につながりませんでした。時間をおいて、もう一度お試しください。'
}
