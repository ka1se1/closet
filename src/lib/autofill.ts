import { initialImages, sameMain, storedSitePath, type ItemImages } from './itemImages'
import type { FillTarget } from './recognize'
import type { ClosetItem, ItemFields, Repo } from './types'

// 写真からの自動入力の、フォーム・詳細・一括登録に共通する部分。

const text = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(v))
const orNull = (v: string) => v.trim() || null
const toNumber = (v: string) => (v.trim() ? Number(v) : null)

/** カテゴリを決められないまま保存するときの値（DBの列は空にできない） */
export const FALLBACK_CATEGORY = 'other'

/** 服の今の値を、認識結果を入れる先の形にする。null なら、何も入力していない状態 */
export function toFillTarget(item: ClosetItem | null): FillTarget {
  // 名前なし・other の組は、AIで読み取れずに保存したもの。カテゴリも未入力として扱う
  const undecided = !item?.name && item?.category === FALLBACK_CATEGORY
  return {
    name: text(item?.name),
    category: undecided ? '' : text(item?.category),
    pattern: text(item?.pattern),
    material: text(item?.material),
    formality: text(item?.formality),
    temp_min: text(item?.temp_min),
    temp_max: text(item?.temp_max),
    colors: item?.colors ?? [],
    season: item?.season ?? [],
    brand: text(item?.brand_name),
  }
}

/** 保存する列にする。名前は空のまま、カテゴリは other で保存できる（ブランドは別に渡す） */
export function toItemFields(
  t: Omit<FillTarget, 'brand'>,
  rest: Pick<ItemFields, 'size' | 'original_url' | 'image_url'>,
): ItemFields {
  return {
    name: orNull(t.name),
    category: t.category || FALLBACK_CATEGORY,
    colors: t.colors,
    season: t.season,
    pattern: orNull(t.pattern),
    material: orNull(t.material),
    formality: toNumber(t.formality),
    temp_min: toNumber(t.temp_min),
    temp_max: toNumber(t.temp_max),
    ...rest,
  }
}

/**
 * 保存するときに、メインの画像をAIで読み取るか。新規と、メインの画像を変えた編集では読み取る。
 * 画像が同じ編集では、1日の回数と待ち時間を節約するため、次のどれかのときだけにする。
 * - 名前・カテゴリ・色・季節のどれかが空（ブランドは、読めない服が多いので見ない）
 * - 特徴に空きがあり、タグもない（タグがあれば読み取り済みで、もう一度読んでも空きは埋まりにくい）
 * - ブランドが空で、本人がヒントを入れた（ヒントからブランドが分かりうる）
 */
export function needsRecognition(
  item: ClosetItem | null,
  images: ItemImages,
  t: FillTarget,
  hint = '',
): boolean {
  if (images.main === null) return false
  if (!item || !sameMain(initialImages(item), images)) return true
  if (hint && !t.brand.trim()) return true
  if (!t.name.trim() || !t.category || t.colors.length === 0 || t.season.length === 0) return true
  const complete = t.material && t.pattern && t.formality && (t.temp_min || t.temp_max)
  return !complete && item.tags.length === 0
}

/** メインの画像を、AIに渡せるファイルにする */
export async function loadMainImage(repo: Repo, images: ItemImages): Promise<File> {
  if (repo.demo) return new File([], 'demo.jpg') // デモの認識は画像を見ない
  if (images.main === null) throw new Error('先に画像を選んでください。')
  if (images.main === 'mine') {
    return images.photo?.file ?? repo.fetchStoredImage(images.storedPhoto!)
  }
  const path = storedSitePath(images)
  return path ? repo.fetchStoredImage(path) : repo.fetchSiteImage(images.siteUrl.trim())
}
