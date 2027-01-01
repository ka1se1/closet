import { safeHttpUrl } from './format'
import type { ClosetItem, SaveItemInput } from './types'

// アイテムの画像の候補（自分の写真・サイトの画像）と、どちらをメインにするかの決まり。
// 画面から切り離し、状態を受け取って次の状態を返す関数だけを置く。

export type ImageSource = 'mine' | 'site'
export type Photo = { file: File; preview: string }

export type ItemImages = {
  /** 新しく選んだ写真。storedPhoto より優先する */
  photo: Photo | null
  /** 保存済みの自分の写真（Storage のパス） */
  storedPhoto: string | null
  /** 画像URL欄の値。入力途中の、URLになっていない文字も入る */
  siteUrl: string
  /** 取り込み済みのサイトの画像。url が siteUrl と同じ間だけ使える */
  storedSite: { url: string; path: string } | null
  main: ImageSource | null
}

// image_path だけでは、自分の写真か、サイトから取り込んだ画像かを見分けられない。
// 列を増やさずに済むよう、ファイル名の末尾に印を付ける
const SITE_SUFFIX = '-site.jpg'
export const imageFileName = (source: ImageSource, now = Date.now()) =>
  `${now}${source === 'site' ? SITE_SUFFIX : '.jpg'}`
export const isSiteFile = (path: string) => path.endsWith(SITE_SUFFIX)

export const hasMine = (s: ItemImages) => s.photo !== null || s.storedPhoto !== null
export const hasSite = (s: ItemImages) => safeHttpUrl(s.siteUrl) !== null

/** 選ばれている候補が残っていればそのまま。なくなったら、残っているほうをメインにする */
function settle(s: ItemImages): ItemImages {
  const mine = hasMine(s)
  const site = hasSite(s)
  const keep = s.main === 'mine' ? mine : s.main === 'site' && site
  return keep ? s : { ...s, main: mine ? 'mine' : site ? 'site' : null }
}

export function initialImages(
  item: Pick<ClosetItem, 'image_path' | 'image_url'> | null,
): ItemImages {
  const path = item?.image_path ?? null
  const url = item?.image_url ?? ''
  const fromSite = path !== null && isSiteFile(path) && safeHttpUrl(url) !== null
  return settle({
    photo: null,
    storedPhoto: fromSite ? null : path,
    siteUrl: url,
    storedSite: fromSite ? { url: url.trim(), path } : null,
    main: null,
  })
}

export const setPhoto = (s: ItemImages, photo: Photo) => settle({ ...s, photo })
export const setSiteUrl = (s: ItemImages, siteUrl: string) => settle({ ...s, siteUrl })

/** 選んだばかりの写真を先に外す。保存済みの写真があれば、そちらに戻る */
export const removeMine = (s: ItemImages) =>
  settle(s.photo ? { ...s, photo: null } : { ...s, storedPhoto: null })
export const removeSite = (s: ItemImages) => setSiteUrl(s, '')

export const chooseMain = (s: ItemImages, main: ImageSource) => settle({ ...s, main })

/** 取り込み済みのサイトの画像のパス。URLが変わっていれば null */
export const storedSitePath = (s: ItemImages) =>
  s.storedSite && s.storedSite.url === s.siteUrl.trim() ? s.storedSite.path : null

/** メインの画像の中身が同じか。違えば、AIの認識結果は使えない */
export function sameMain(a: ItemImages, b: ItemImages): boolean {
  if (a.main !== b.main) return false
  if (a.main === 'site') return a.siteUrl.trim() === b.siteUrl.trim()
  return a.photo === b.photo && (a.photo !== null || a.storedPhoto === b.storedPhoto)
}

/** 候補とメインの選択が、どちらも同じか */
export const sameImages = (a: ItemImages, b: ItemImages) =>
  a.photo?.file === b.photo?.file &&
  a.storedPhoto === b.storedPhoto &&
  a.siteUrl.trim() === b.siteUrl.trim() &&
  a.main === b.main

/** 保存のときに渡す内容。メインに選ばなかった写真は渡さない */
export function toSaveImages(
  s: ItemImages,
): Pick<SaveItemInput, 'photo' | 'siteImage' | 'removePhoto'> {
  const none = { photo: null, siteImage: null, removePhoto: false }
  if (s.main === 'mine') return { ...none, photo: s.photo?.file ?? null }
  if (s.main === null) return { ...none, removePhoto: true }
  // 取り込み済みで、URLも変わっていなければ、保存済みのファイルをそのまま使う
  return storedSitePath(s) ? none : { ...none, siteImage: s.siteUrl.trim() }
}
