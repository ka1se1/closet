import { useSyncExternalStore } from 'react'

export type Page =
  | { page: 'closet' | 'new' | 'outfits' | 'profile' | 'login' | 'notfound' }
  | { page: 'item' | 'edit'; id: string }
export type Route = Page & { demo: boolean }

/**
 * `#/...` だけをルートとして扱う。パスワード再設定リンクの
 * `#access_token=...` は supabase-js が読むので、ここでは触らず一覧扱いにする。
 */
export function parseHash(hash: string): Route {
  if (!hash.startsWith('#/')) return { page: 'closet', demo: false }
  const parts = hash.slice(2).split('?')[0].split('/').filter(Boolean)
  const demo = parts[0] === 'demo'
  if (demo) parts.shift()
  return { ...parsePage(parts), demo }
}

function parsePage(parts: string[]): Page {
  const [head, id, sub] = parts
  if (!head) return { page: 'closet' }
  if (head === 'item' && id && parts.length === 2) return { page: 'item', id }
  if (head === 'item' && id && sub === 'edit' && parts.length === 3) return { page: 'edit', id }
  if (parts.length === 1) {
    if (head === 'new' || head === 'outfits' || head === 'profile' || head === 'login') {
      return { page: head }
    }
  }
  return { page: 'notfound' }
}

export function href(demo: boolean, path: string): string {
  if (!demo) return `#${path}`
  return path === '/' ? '#/demo' : `#/demo${path}`
}

/** 履歴を増やさずに移動する */
export function replaceRoute(hash: string) {
  window.location.replace(hash)
}

const scrollPositions = new Map<string, number>()

if (typeof window !== 'undefined') {
  let current = window.location.hash
  window.history.scrollRestoration = 'manual'
  // 画面が描き変わる前に、離れる画面のスクロール位置を控える
  window.addEventListener('hashchange', () => {
    scrollPositions.set(current, window.scrollY)
    current = window.location.hash
  })
}

export function savedScroll(hash: string): number {
  return scrollPositions.get(hash) ?? 0
}

function subscribe(fn: () => void) {
  window.addEventListener('hashchange', fn)
  return () => window.removeEventListener('hashchange', fn)
}

export function useHash(): string {
  return useSyncExternalStore(subscribe, () => window.location.hash)
}
