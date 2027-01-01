import { describe, expect, it } from 'vitest'
import { changedFields, hasChanges, sameValue } from './changes'
import { isTodayRecommendation } from './recommendation'
import { needsReload, RELOAD_AFTER_MS } from './refresh'

describe('変えた項目の判定', () => {
  it('未入力の表し方と前後の空白の違いは、変更とみなさない', () => {
    expect(sameValue(null, '')).toBe(true)
    expect(sameValue(undefined, [])).toBe(true)
    expect(sameValue('白 ', '白')).toBe(true)
    expect(sameValue(0, null)).toBe(false)
    expect(sameValue(['a', 'b'], ['b', 'a'])).toBe(false)
  })

  it('違う項目だけを、新しい値で返す。空にした項目も含む', () => {
    const before = { name: 'シャツ', size: 'M', colors: ['白'] }
    expect(changedFields(before, { name: 'シャツ', size: null, colors: ['白', '黒'] } as never)).toEqual({
      size: null,
      colors: ['白', '黒'],
    })
    expect(hasChanges(before, { ...before, colors: ['白'] })).toBe(false)
  })
})

it('読み直すのは、前回の読み込みから5分以上たったときだけ', () => {
  expect(needsReload(null, 1e12)).toBe(false)
  expect(needsReload(1000, 1000 + RELOAD_AFTER_MS - 1)).toBe(false)
  expect(needsReload(1000, 1000 + RELOAD_AFTER_MS)).toBe(true)
})

it('今日の提案は、端末の日付で今日に作られた today だけ', () => {
  const now = new Date(2027, 0, 2, 0, 30)
  const at = (type: string | null, ...[d, h, m]: [number, number, number]) => ({
    type,
    created_at: new Date(2027, 0, d, h, m).toISOString(),
  })
  expect(isTodayRecommendation(at('today', 2, 0, 0), now)).toBe(true)
  expect(isTodayRecommendation(at('today', 1, 23, 59), now)).toBe(false)
  expect(isTodayRecommendation(at('trip', 2, 0, 0), now)).toBe(false)
  expect(isTodayRecommendation(at(null, 2, 0, 0), now)).toBe(false)
  expect(isTodayRecommendation({ type: 'today', created_at: null }, now)).toBe(false)
})
