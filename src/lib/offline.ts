// オフラインで「見るだけ」にするための部品。服のデータは localStorage に、写真は
// public/sw.js のキャッシュに残し、どちらもログアウトで消す。

import { AUTH_STORAGE_KEY } from './config'
import type { AppData, Repo } from './types'

const PREFIX = 'closet:snapshot:'
/** AppData の形を変えたら上げる。古い形のものは読まずに捨てる */
const VERSION = 1

/** 写真のキャッシュの名前。public/sw.js と合わせる */
const PHOTO_CACHES = ['closet-photos', 'closet-photos-external']

export const OFFLINE_MESSAGE =
  'オフライン表示中のため、この操作はできません。つながってから、もう一度お試しください。'

export type Snapshot = { savedAt: number; data: AppData }

/** 見るだけの状態。savedAt は表示中のデータを読み込んだ時刻 */
export type Offline = {
  savedAt: number
  /** false なら、通信はできるがデータを読み込めない（サーバーの不調など） */
  disconnected: boolean
}

export function saveSnapshot(userId: string, data: AppData, savedAt: number) {
  try {
    localStorage.setItem(PREFIX + userId, JSON.stringify({ version: VERSION, savedAt, data }))
  } catch {
    // 容量不足など。前に保存したものが、その時刻のまま残る
  }
}

export function loadSnapshot(userId: string): Snapshot | null {
  try {
    const { version, savedAt, data } = JSON.parse(localStorage.getItem(PREFIX + userId) ?? '{}')
    if (version !== VERSION || typeof savedAt !== 'number') return null
    // 別のユーザーのデータを、取り違えて出さない
    return data?.profile?.user_id === userId ? { savedAt, data } : null
  } catch {
    return null
  }
}

const snapshotKeys = () => Object.keys(localStorage).filter((key) => key.startsWith(PREFIX))

/** userId 以外の人のデータが残っているか（ログアウトせずに、ユーザーが入れ替わったとき） */
export const hasOthersSnapshot = (userId: string) =>
  snapshotKeys().some((key) => key !== PREFIX + userId)

/** 端末に残したデータと写真を、すべて消す */
export function clearOfflineData() {
  for (const key of snapshotKeys()) localStorage.removeItem(key)
  if ('caches' in window) {
    for (const name of PHOTO_CACHES) caches.delete(name).catch(() => {})
  }
  // 取得の途中だった写真が、消したあとで入らないよう、Service Worker にも知らせる
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready.then((r) => r.active?.postMessage('clear-photos'), () => {})
  }
}

/**
 * supabase-js が端末に残しているログインの持ち主。期限が切れていて、通信できず更新もできない
 * ときに使う。ログアウトや、サーバーに拒否されたときは、supabase-js が消すので null になる
 */
export function storedUser(): { id: string; email: string | null } | null {
  try {
    const user = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? 'null')?.user
    return typeof user?.id === 'string' ? { id: user.id, email: user.email ?? null } : null
  } catch {
    return null
  }
}

/** 表示と読み直しだけができる repo。ほかの操作は、送らずに理由を返す */
export function offlineRepo({ demo, load, imageUrl }: Repo): Repo {
  const stop = async () => {
    throw new Error(OFFLINE_MESSAGE)
  }
  return {
    demo,
    load,
    imageUrl,
    setFavorite: stop,
    saveItem: stop,
    deleteItem: stop,
    setAccepted: stop,
    saveProfile: stop,
    logWear: stop,
    deleteWear: stop,
    saveOutfit: stop,
    deleteOutfit: stop,
    importUrl: stop,
    fetchSiteImage: stop,
    fetchStoredImage: stop,
    uploadLensPhoto: stop,
    recognizeItem: stop,
    findProducts: stop,
    loadSharing: stop,
    createInvite: stop,
    acceptInvite: stop,
    deleteLink: stop,
    loadPartner: stop,
  }
}
