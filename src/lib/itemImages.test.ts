import { describe, expect, it } from 'vitest'
import {
  chooseMain,
  imageFileName,
  initialImages,
  removeMine,
  removeSite,
  sameMain,
  setPhoto,
  setSiteUrl,
  storedSitePath,
  toSaveImages,
  type Photo,
} from './itemImages'

const URL1 = 'https://shop.jp/1.jpg'
const URL2 = 'https://shop.jp/2.jpg'
const photo = (name = 'a.png'): Photo => ({ file: { name } as File, preview: `blob:${name}` })
const empty = initialImages(null)
const stored = initialImages({ image_path: 'u/i/1.jpg', image_url: URL1 })
const imported = initialImages({ image_path: `u/i/${imageFileName('site', 1)}`, image_url: URL1 })

describe('メインの決まり方', () => {
  it('候補がない状態から入れたほうが、自動でメインになる', () => {
    expect(empty.main).toBeNull()
    expect(setPhoto(empty, photo()).main).toBe('mine')
    expect(setSiteUrl(empty, URL1).main).toBe('site')
    expect(setSiteUrl(empty, 'shop').main).toBeNull() // 入力途中は候補にしない
  })
  it('もう片方を後から足したり差し替えたりしても、メインは変わらない', () => {
    const mine = setSiteUrl(setPhoto(empty, photo()), URL1)
    expect(mine.main).toBe('mine')
    expect(mine.photo).not.toBeNull()
    expect(setSiteUrl(mine, URL2).main).toBe('mine')
    const site = setPhoto(setSiteUrl(empty, URL1), photo())
    expect(site).toMatchObject({ main: 'site', siteUrl: URL1 })
    expect(setPhoto(site, photo('b.png')).main).toBe('site')
  })
  it('両方あれば選べる。ない候補は選べない', () => {
    const both = setSiteUrl(setPhoto(empty, photo()), URL1)
    expect(chooseMain(both, 'site').main).toBe('site')
    expect(chooseMain(chooseMain(both, 'site'), 'mine').main).toBe('mine')
    expect(chooseMain(setPhoto(empty, photo()), 'site').main).toBe('mine')
  })
  it('メインを外すと残りが繰り上がり、メインでないほうを外しても変わらない', () => {
    const both = setSiteUrl(setPhoto(empty, photo()), URL1)
    expect(removeMine(both)).toMatchObject({ main: 'site', photo: null })
    expect(removeSite(both)).toMatchObject({ main: 'mine', siteUrl: '' })
    expect(removeSite(chooseMain(both, 'site')).main).toBe('mine')
    expect(removeMine(removeSite(both)).main).toBeNull()
  })
  it('選んだ写真を取り消すと、保存済みの写真に戻る', () => {
    const replaced = setPhoto(stored, photo())
    const back = removeMine(replaced)
    expect(back).toMatchObject({ main: 'mine', photo: null, storedPhoto: 'u/i/1.jpg' })
    expect(removeMine(back)).toMatchObject({ main: 'site', storedPhoto: null })
  })
})

describe('保存済みのアイテム', () => {
  it('表示と同じく、保存済みの写真をメインにして始める', () => {
    expect(stored).toMatchObject({ main: 'mine', storedPhoto: 'u/i/1.jpg', siteUrl: URL1 })
    expect(initialImages({ image_path: null, image_url: URL1 }).main).toBe('site')
  })
  it('取り込み済みのサイトの画像を、自分の写真とは扱わない', () => {
    expect(imported).toMatchObject({ main: 'site', storedPhoto: null })
    expect(storedSitePath(imported)).toBe('u/i/1-site.jpg')
    expect(storedSitePath(setSiteUrl(imported, URL2))).toBeNull()
  })
})

describe('認識結果を使い続けられるか', () => {
  it('メインの画像が変わったときだけ、別の画像とみなす', () => {
    const both = setSiteUrl(setPhoto(empty, photo()), URL1)
    expect(sameMain(both, setSiteUrl(both, URL2))).toBe(true)
    expect(sameMain(both, chooseMain(both, 'site'))).toBe(false)
    expect(sameMain(both, setPhoto(both, photo()))).toBe(false)
    expect(sameMain(stored, setPhoto(stored, photo()))).toBe(false)
    const site = chooseMain(both, 'site')
    expect(sameMain(site, setPhoto(site, photo('b.png')))).toBe(true)
    expect(sameMain(site, setSiteUrl(site, URL2))).toBe(false)
  })
})

describe('保存する内容', () => {
  it('メインに選んだほうだけを渡す', () => {
    const p = photo()
    const both = setSiteUrl(setPhoto(empty, p), ` ${URL1} `)
    expect(toSaveImages(both)).toEqual({ photo: p.file, siteImage: null, removePhoto: false })
    expect(toSaveImages(chooseMain(both, 'site'))).toEqual({
      photo: null, siteImage: URL1, removePhoto: false,
    })
  })
  it('変えていなければ保存済みを維持し、候補がなくなれば外す', () => {
    const keep = { photo: null, siteImage: null, removePhoto: false }
    expect(toSaveImages(stored)).toEqual(keep)
    expect(toSaveImages(imported)).toEqual(keep)
    expect(toSaveImages(setSiteUrl(imported, URL2)).siteImage).toBe(URL2)
    expect(toSaveImages(chooseMain(stored, 'site')).siteImage).toBe(URL1)
    expect(toSaveImages(removeSite(imported))).toEqual({ ...keep, removePhoto: true })
  })
})
