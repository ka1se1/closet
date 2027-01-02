import { expect, it } from 'vitest'
import { needsRecognition, toFillTarget, toItemFields } from './autofill'
import { initialImages, setPhoto } from './itemImages'
import type { ClosetItem } from './types'

const ITEM: ClosetItem = {
  id: 'i1', user_id: 'u', name: 'シャツ', category: 'tops', colors: ['白'], season: ['summer'],
  pattern: '無地', material: '綿', formality: 2, temp_min: 20, temp_max: null, size: null,
  brand_id: null, brand_name: null, tags: [], image_path: 'u/i1/1.jpg', image_url: null,
  original_url: null, wear_count: 0, last_worn_at: null, favorite: false, created_at: null,
}
const needs = (change: Partial<ClosetItem>) => {
  const item = { ...ITEM, ...change }
  return needsRecognition(item, initialImages(item), toFillTarget(item))
}

it('AIを使うか: 新規と、画像を変えた編集では使う。画像がなければ使わない', () => {
  const photo = { file: new File([], 'a.jpg'), preview: 'blob:a' }
  const none = initialImages(null)
  expect(needsRecognition(null, none, toFillTarget(null))).toBe(false)
  expect(needsRecognition(null, setPhoto(none, photo), toFillTarget(ITEM))).toBe(true)
  expect(needsRecognition(ITEM, setPhoto(initialImages(ITEM), photo), toFillTarget(ITEM))).toBe(true)
})

it('AIを使うか: 画像が同じ編集では、基本の項目が空か、読み取った形跡がないときだけ使う', () => {
  expect(needs({})).toBe(false) // ブランドは空でも使わない
  expect(needs({ name: null })).toBe(true)
  expect(needs({ colors: [] })).toBe(true)
  expect(needs({ season: null })).toBe(true)
  expect(needs({ material: null })).toBe(true)
  expect(needs({ material: null, tags: ['ローカット'] })).toBe(false)
  expect(needs({ name: null, image_path: null })).toBe(false)
})

it('AIを使うか: 画像が同じ編集でも、ブランドが空でヒントがあれば使う', () => {
  const withHint = (change: Partial<ClosetItem>) => {
    const item = { ...ITEM, ...change }
    return needsRecognition(item, initialImages(item), toFillTarget(item), 'adidas')
  }
  expect(withHint({})).toBe(true)
  expect(withHint({ brand_name: 'ACME' })).toBe(false)
  expect(withHint({ image_path: null })).toBe(false)
})

it('読み取れずに保存した服は、カテゴリも未入力として扱い、空のまま保存すると other に戻る', () => {
  const failed = toFillTarget({ ...ITEM, name: null, category: 'other' })
  expect(failed.category).toBe('')
  expect(toFillTarget({ ...ITEM, category: 'other' }).category).toBe('other')
  const rest = { size: null, original_url: null, image_url: null }
  expect(toItemFields(failed, rest)).toMatchObject({
    name: null, category: 'other', formality: 2, temp_min: 20, temp_max: null,
  })
})
