import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CloseIcon } from '../components/icons'
import { ImageChoices } from '../components/ImageChoices'
import { ColorDot, Field, SelectWithCurrent, SubHeader } from '../components/parts'
import { RecognitionSummary } from '../components/RecognitionSummary'
import { hasChanges, sameValue } from '../lib/changes'
import { COMMON_COLORS, parseColors, resolveColor } from '../lib/colors'
import { errorMessage } from '../lib/errors'
import { safeHttpUrl } from '../lib/format'
import { priceInYen } from '../lib/importUrl'
import {
  chooseMain,
  initialImages,
  removeMine,
  removeSite,
  sameImages,
  sameMain,
  setPhoto,
  setSiteUrl,
  storedSitePath,
  toSaveImages,
  type ItemImages,
  type Photo,
} from '../lib/itemImages'
import { categoryLabel, categoryList, FORMALITY, formalityLabel, SEASONS } from '../lib/labels'
import {
  buildLensUrl,
  fillFromRecognition,
  type FillRow,
  type RecognitionResult,
} from '../lib/recognize'
import { replaceRoute } from '../lib/router'
import type { ClosetItem, ImportedProduct, ItemFields } from '../lib/types'
import { useHref, useStore } from '../store'
import { useAction } from '../useAction'
import { useUnsavedGuard } from '../useUnsavedGuard'

const NEW_BRAND = '(new)'
const text = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(v))
const orNull = (v: string) => v.trim() || null

function initialValues(item: ClosetItem | null) {
  return {
    name: text(item?.name),
    category: text(item?.category),
    size: text(item?.size),
    pattern: text(item?.pattern),
    material: text(item?.material),
    formality: text(item?.formality),
    temp_min: text(item?.temp_min),
    temp_max: text(item?.temp_max),
    purchase_price: text(item?.purchase_price),
    purchase_date: text(item?.purchase_date),
    purchase_place: text(item?.purchase_place),
    original_url: text(item?.original_url),
  }
}
type Values = ReturnType<typeof initialValues>
/** 商品ページの内容を入れる先 */
type ProductKey = 'name' | 'purchase_price' | 'purchase_place' | 'brand' | 'siteUrl'

function toInteger(label: string, value: string): number | null {
  if (!value.trim()) return null
  const n = Number(value)
  if (!Number.isInteger(n)) throw new Error(`${label}は整数で入力してください。`)
  return n
}

function toUrl(label: string, value: string): string | null {
  if (!value.trim()) return null
  if (!safeHttpUrl(value)) throw new Error(`${label}は https:// から始まるURLを入力してください。`)
  return value.trim()
}

function toFields(v: Values, colors: string[], season: string[], imageUrl: string): ItemFields {
  if (!v.name.trim()) throw new Error('名前を入力してください。')
  if (!v.category) throw new Error('カテゴリを選んでください。')
  const temp_min = toInteger('気温の下限', v.temp_min)
  const temp_max = toInteger('気温の上限', v.temp_max)
  if (temp_min !== null && temp_max !== null && temp_min > temp_max) {
    throw new Error('気温の下限が上限より高くなっています。')
  }
  const purchase_price = toInteger('購入価格', v.purchase_price)
  if (purchase_price !== null && purchase_price < 0) {
    throw new Error('購入価格は0以上で入力してください。')
  }
  return {
    name: v.name.trim(),
    category: v.category,
    colors,
    season,
    size: orNull(v.size),
    pattern: orNull(v.pattern),
    material: orNull(v.material),
    formality: toInteger('フォーマル度', v.formality),
    temp_min,
    temp_max,
    purchase_price,
    purchase_date: orNull(v.purchase_date),
    purchase_place: orNull(v.purchase_place),
    original_url: toUrl('商品ページURL', v.original_url),
    image_url: toUrl('画像URL', imageUrl),
  }
}

/** item は開いた時点のもの。一覧を読み直しても差し替えない（Shell で固定している） */
export function ItemFormPage({ item }: { item: ClosetItem | null }) {
  const { data, repo, saveItem } = useStore()
  const link = useHref()
  const [id] = useState(() => item?.id ?? crypto.randomUUID())
  const [values, setValues] = useState(() => initialValues(item))
  const [colors, setColors] = useState(item?.colors ?? [])
  const [colorDraft, setColorDraft] = useState('')
  const [season, setSeason] = useState(item?.season ?? [])
  const [brand, setBrand] = useState(item?.brand_name ?? '')
  const [newBrand, setNewBrand] = useState('')
  const [images, setImages] = useState(() => initialImages(item))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { photo } = images
  useEffect(() => {
    if (!photo) return
    return () => URL.revokeObjectURL(photo.preview)
  }, [photo])

  const bind = (key: keyof Values) => ({
    value: values[key],
    onChange: (e: { target: { value: string } }) =>
      setValues((v) => ({ ...v, [key]: e.target.value })),
  })
  const set = (key: keyof Values) => (value: string) => setValues((v) => ({ ...v, [key]: value }))

  const addColors = (input: string) => setColors((c) => parseColors([...c, input].join(',')))
  const commitDraft = () => {
    addColors(colorDraft)
    setColorDraft('')
  }

  /** 登録済みのブランドならそれを選び、なければ新しいブランドとして入れる */
  function chooseBrand(name: string) {
    const known = data.brands.find((b) => b.name.toLowerCase() === name.toLowerCase())
    setBrand(known?.name ?? NEW_BRAND)
    setNewBrand(known ? '' : name)
    return known?.name ?? name
  }

  const recognizing = useAction()
  const [recognized, setRecognized] = useState<{
    result: RecognitionResult
    rows: FillRow[]
    serial: number
  } | null>(null)

  // 通信を待っている間の入力や画像の変更を、結果が届いた時点で見るための控え
  const brandName = brand === NEW_BRAND ? newBrand : brand
  const latest = useRef({ values, colors, season, brandName, images })
  useEffect(() => {
    latest.current = { values, colors, season, brandName, images }
  })

  // AIが入れた名前とブランド。商品ページのほうが確かなので、本人が直していなければ置き換えてよい
  const aiGuess = useRef<{ name?: string; brand?: string }>({})

  const lens = useAction()
  // Googleレンズ用に一時保存した写真。同じ写真なら、次からはこのURLを使う
  const [lensPhoto, setLensPhoto] = useState<{
    photo: Photo
    url: string
    /** 新しいタブを開けなかった */
    blocked: boolean
  } | null>(null)

  /** 画像の候補を変える。メインの画像が変わったら、前の認識結果（保存するタグを含む）は捨てる */
  function changeImages(change: (s: ItemImages) => ItemImages) {
    const before = latest.current.images
    const next = change(before)
    latest.current.images = next
    setImages(next)
    if (!sameMain(before, next)) {
      setRecognized(null)
      recognizing.clear()
      lens.clear()
    }
    return next
  }

  /** メインの画像を、AIに渡せるファイルにする */
  async function loadMainImage(): Promise<File> {
    if (repo.demo) return new File([], 'demo.jpg') // デモの認識は画像を見ない
    if (images.main === 'mine') return photo?.file ?? repo.fetchStoredImage(images.storedPhoto!)
    if (images.main === null) throw new Error('先に画像を選んでください。')
    const path = storedSitePath(images)
    return path ? repo.fetchStoredImage(path) : repo.fetchSiteImage(images.siteUrl.trim())
  }

  /** メインの画像をAIで読み取り、空いている項目へ入れる。保存はしない */
  function recognize() {
    return recognizing.run(async () => {
      const changed = () => {
        if (!sameMain(latest.current.images, images)) {
          throw new Error('認識中にメインの画像が変わりました。もう一度「AIで認識」を押してください。')
        }
      }
      const file = await loadMainImage()
      changed() // 使わない画像を送って、1日の回数を減らさない
      const result = await repo.recognizeItem(file)
      changed()
      const now = latest.current
      const { next, rows } = fillFromRecognition(
        { ...now.values, colors: now.colors, season: now.season, brand: now.brandName },
        result,
      )
      const { name, category, pattern, material, formality } = next
      setValues((v) => ({ ...v, name, category, pattern, material, formality }))
      setColors(next.colors)
      setSeason(next.season)
      if (name !== now.values.name) aiGuess.current.name = name
      if (next.brand !== now.brandName) aiGuess.current.brand = chooseBrand(next.brand)
      setRecognized((prev) => ({ result, rows, serial: (prev?.serial ?? 0) + 1 }))
    })
  }

  /** 未保存の写真を一時保存し、そのURLでGoogleレンズを開く */
  function searchLens(target: Photo) {
    // 通信のあとに開くとポップアップとして止められるため、押した直後に空のタブを開いておく
    const tab = window.open('about:blank', '_blank')
    if (tab) tab.opener = null
    return lens.run(async () => {
      try {
        const url = await repo.uploadLensPhoto(target.file)
        setLensPhoto({ photo: target, url, blocked: !tab })
        tab?.location.replace(buildLensUrl(url))
      } catch (e) {
        tab?.close()
        throw e
      }
    })
  }

  const importing = useAction()
  const [imported, setImported] = useState<string | null>(null)

  // 直前に選んだ候補が入れた値と、その前の値。別の候補を選び直したら、いったん元に戻してから
  // 入れる。選び間違えた商品の名前や価格が、「入力済み」として残らないようにするため
  const lastPick = useRef<{ [K in ProductKey]?: { value: string; before: string } }>({})

  /**
   * 商品ページの内容をフォームへ入れる。すでに入力してある項目は上書きしない。
   * ただし、AIが推測したままの名前とブランドは置き換える。画像は「サイトの画像」の候補に
   * 入れるだけなので、前のものがあっても差し替える（自分の写真とメインの選択は変わらない）。
   * pickedUrl は候補から選んだときのURLで、商品ページURL欄にも入れる。
   * pageRead が false なら、ページを読み取れず、検索時の情報だけで取り込んだことを知らせる
   */
  function applyProduct(
    product: ImportedProduct,
    pickedUrl: string | null = null,
    pageRead = true,
  ) {
    const now = latest.current // 待っている間に入力された分も消さないよう、最新の値で判断する
    const guess = aiGuess.current
    const undo = pickedUrl === null ? {} : lastPick.current
    const applied: typeof lastPick.current = {}
    /** 前に選んだ候補が入れたままの値なら、その前の値。本人が直していれば、いまの値 */
    const base = (key: ProductKey, current: string) => {
      const last = undo[key]
      return last && last.value === current ? last.before : current
    }
    const note = (key: ProductKey, before: string, value: string) => {
      if (value !== before) applied[key] = { value, before }
    }

    const price = priceInYen(product)
    const found = {
      name: text(product.name),
      purchase_price: text(price),
      purchase_place: text(product.site_name),
    }
    const next: Partial<Values> = pickedUrl === null ? {} : { original_url: pickedUrl }
    for (const k of ['name', 'purchase_price', 'purchase_place'] as const) {
      const before = base(k, now.values[k])
      const replaceable = !before.trim() || (k === 'name' && before === guess.name)
      const value = found[k] && replaceable ? found[k] : before
      next[k] = value
      note(k, before, value)
    }
    setValues((v) => ({ ...v, ...next }))

    const brandBefore = base('brand', now.brandName)
    const replaceable = !brandBefore.trim() || brandBefore === guess.brand
    let brandNext = product.brand && replaceable ? product.brand : brandBefore
    if (brandNext !== now.brandName) {
      if (brandNext) {
        brandNext = chooseBrand(brandNext)
      } else {
        setBrand('')
        setNewBrand('')
      }
    }
    note('brand', brandBefore, brandNext)

    const siteBefore = base('siteUrl', now.images.siteUrl)
    const siteNext = product.image_url ?? siteBefore
    note('siteUrl', siteBefore, siteNext)
    const { main } = changeImages((s) => setSiteUrl(s, siteNext))
    if (pickedUrl !== null) lastPick.current = applied

    let imageNote = ''
    if (product.image_url) {
      imageNote = '画像は「サイトの画像」に入れました。'
      if (main === 'mine') {
        imageNote += 'メインは自分の写真のままです。'
        if (pickedUrl !== null) imageNote += '上の「サイトの画像」をタップすると切り替わります。'
      }
    } else if (pickedUrl !== null) {
      imageNote = 'このページの画像は見つかりませんでした。'
    }
    const names: [unknown, string][] = [
      [product.name, '名前'],
      [product.brand, 'ブランド'],
      [price, '価格'],
      [product.site_name, '購入場所'],
    ]
    const labels = names.filter(([v]) => v !== null).map(([, label]) => label)
    const foreign =
      product.price !== null && price === null
        ? `価格は円ではない（${product.currency}）ため、入れていません。`
        : ''
    const source = pageRead
      ? ''
      : 'ページは読み取れなかったため、検索時の情報で取り込みました。価格は入れていません。'
    const filled =
      labels.length > 0
        ? `${labels.join('・')}を${pageRead ? '読み取り、' : ''}空いている項目に入れました。`
        : ''
    setImported(`${source}${filled}${imageNote}${foreign}内容を確認し、カテゴリを選んで保存してください。`)
  }

  /** 「商品ページURL」欄のページを読み取る */
  function importPage() {
    setImported(null)
    return importing.run(async () => {
      const url = toUrl('商品ページURL', values.original_url)
      if (!url) throw new Error('商品ページのURLを入力してください。')
      applyProduct(await repo.importUrl(url))
    })
  }

  /** 選ばれた商品候補を入れる。ページの読み取りは、候補の一覧で済んでいる */
  function pickProduct(url: string, product: ImportedProduct, pageRead: boolean) {
    importing.clear()
    applyProduct(product, url, pageRead)
  }

  // AIの認識や商品ページから入った内容も、保存するまでは未保存として扱う
  const releaseGuard = useUnsavedGuard(
    hasChanges(initialValues(item), values) ||
      !sameValue(item?.colors, colors) ||
      !sameValue([...(item?.season ?? [])].sort(), [...season].sort()) ||
      !sameValue(item?.brand_name, brand) ||
      !sameValue(newBrand, '') ||
      !sameValue(colorDraft, '') ||
      !sameImages(initialImages(item), images) ||
      recognized !== null ||
      imported !== null,
  )

  const cancelHref = item ? link(`/item/${item.id}`) : link('/')
  const mainLabel =
    images.main === 'mine' ? '自分の写真' : images.main === 'site' ? 'サイトの画像' : null

  // Googleレンズには公開URLのある画像だけを渡せる。選んだばかりの写真は、押されたら一時保存して
  // URLを作る。作ったあとは、保存済みの画像と同じリンクになる
  const unsavedPhoto = images.main === 'mine' && !repo.demo ? photo : null
  const lensReady = unsavedPhoto && lensPhoto?.photo === unsavedPhoto ? lensPhoto : null
  const publicImage =
    images.main === 'site'
      ? repo.imageUrl({ image_path: storedSitePath(images), image_url: images.siteUrl })
      : photo
        ? (lensReady?.url ?? null)
        : repo.imageUrl({ image_path: images.storedPhoto, image_url: null })

  /** 選ばなかった写真がどうなるかを、保存の前に知らせる */
  const choiceHint = () => {
    if (images.main !== 'site') {
      return '画像が2つあるときは、タップしたほうがメインになります。'
    }
    if (images.storedPhoto) {
      return '保存すると、保存済みの自分の写真は削除され、サイトの画像に置き換わります。'
    }
    if (photo) return 'メインに選んでいない自分の写真は、保存されません。'
    return '自分の写真を追加しても、選び直すまでメインは変わりません。'
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    let fields: ItemFields
    try {
      // 確定前の色入力も取りこぼさない。なければ、変えていない色を書き換えないようそのまま渡す
      fields = toFields(
        values,
        colorDraft.trim() ? parseColors([...colors, colorDraft].join(',')) : colors,
        season,
        images.siteUrl,
      )
    } catch (err) {
      setError(errorMessage(err))
      return
    }
    setBusy(true)
    try {
      const saved = await saveItem({
        id,
        previous: item,
        fields,
        brandName,
        ...toSaveImages(images),
        aiTags: recognized?.result.tags,
      })
      releaseGuard()
      replaceRoute(link(`/item/${saved.id}`))
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <>
      <SubHeader title={item ? 'アイテムを編集' : 'アイテムを追加'} back={cancelHref} />

      <form className="form" onSubmit={submit} noValidate>
        {/* 情報の入口をまとめた節。写真の認識 → 商品ページ探し → URLの読み取り、の順に並べ、
            結果を下の各項目へ流し込む */}
        <section>
          <h2>写真と商品ページ</h2>
          <div className="image-picker">
            <ImageChoices
              images={images}
              look={{ name: values.name, category: values.category, colors }}
              onChoose={(source) => changeImages((s) => chooseMain(s, source))}
              onRemove={(source) => changeImages(source === 'mine' ? removeMine : removeSite)}
            />
            <p className="hint">{choiceHint()}</p>
            <label className="button button-outline file-button">
              写真を選ぶ
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) {
                    const preview = URL.createObjectURL(file)
                    changeImages((s) => setPhoto(s, { file, preview }))
                  }
                  e.target.value = ''
                }}
              />
            </label>
            <p className="hint">
              メインの画像を、長辺1200pxに縮小し、位置情報などは取り除いて保存します。
            </p>
          </div>

          <div className="recognize">
            <button
              type="button"
              className="button button-accent button-full"
              disabled={recognizing.busy || (!mainLabel && !repo.demo)}
              onClick={recognize}
            >
              {recognizing.busy
                ? '認識しています…'
                : `AIで認識${mainLabel ? `（${mainLabel}）` : ''}`}
            </button>
            <p className="hint">
              {repo.demo
                ? 'デモでは画像を送信せず、見本の結果を入れます。画像を選ばなくても試せます。'
                : `${mainLabel ? 'メインの画像を読み取ります。' : '画像を選ぶと使えます。'}押すと、縮小した画像がGoogleのGemini APIに送信されます。結果は空いている項目に入り、自動では保存されません。`}
            </p>
            {recognizing.error && (
              <p className="form-error" role="alert">
                {recognizing.error}
              </p>
            )}
            {recognized && (
              <RecognitionSummary
                key={recognized.serial} // 認識し直したら、前の結果で探した候補は捨てる
                result={recognized.result}
                rows={recognized.rows}
                demo={repo.demo}
                onPickProduct={pickProduct}
              />
            )}
            {(publicImage || unsavedPhoto) && (
              <div className="lens">
                {publicImage ? (
                  <a
                    className="button button-outline button-full"
                    href={buildLensUrl(publicImage)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Googleレンズで探す
                  </a>
                ) : (
                  unsavedPhoto && (
                    <button
                      type="button"
                      className="button button-outline button-full"
                      disabled={lens.busy}
                      onClick={() => searchLens(unsavedPhoto)}
                    >
                      {lens.busy ? '写真を準備しています…' : 'Googleレンズで探す'}
                    </button>
                  )
                )}
                <p className="hint">
                  {unsavedPhoto
                    ? '押すと、縮小して位置情報などを取り除いた写真を一時保存し、そのURLをGoogleに渡して似た商品を探します。URLを知る人は写真を見られます。一時保存した写真は、7日以上たつと、次にこの機能で写真を一時保存するときに削除されます。'
                    : 'メインの画像のURLをGoogleに渡して似た商品を探します。URLを知る人は写真を見られます。'}
                </p>
                {lensReady?.blocked && (
                  <p className="notice" role="status">
                    写真の準備ができました。新しいタブを開けなかったため、もう一度「Googleレンズで探す」を押してください。
                  </p>
                )}
                {lens.error && (
                  <p className="form-error" role="alert">
                    {lens.error}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="field">
            <label className="field-label" htmlFor="page-url">
              商品ページURL
            </label>
            <div className={repo.demo ? undefined : 'inline-input'}>
              <input
                id="page-url"
                type="url"
                inputMode="url"
                placeholder="https://"
                {...bind('original_url')}
              />
              {!repo.demo && (
                <button
                  type="button"
                  className="button button-outline"
                  disabled={importing.busy || !values.original_url.trim()}
                  onClick={importPage}
                >
                  {importing.busy ? '…' : '読み取る'}
                </button>
              )}
            </div>
            <p className="hint">
              {repo.demo
                ? 'URLからの自動入力は、ログインすると使えます。デモでは下の欄に手で入力してください。'
                : '「読み取る」を押すと、名前・ブランド・価格・画像を自動で入れます。読み取れないサイトもあります。'}
            </p>
            {importing.error && (
              <p className="form-error" role="alert">
                {importing.error}
              </p>
            )}
            {imported && (
              <p className="notice" role="status">
                {imported}
              </p>
            )}
          </div>
          <Field label="画像URL" hint="「サイトの画像」に使うURLです。読み取ると自動で入ります。">
            <input
              type="url"
              inputMode="url"
              placeholder="https://"
              value={images.siteUrl}
              onChange={(e) => {
                const url = e.target.value
                changeImages((s) => setSiteUrl(s, url))
              }}
            />
          </Field>
        </section>

        <section>
          <h2>基本情報</h2>
          <Field label="名前" required>
            <input type="text" required {...bind('name')} />
          </Field>
          <Field label="カテゴリ" required>
            <SelectWithCurrent
              value={values.category}
              onChange={set('category')}
              empty="選んでください"
              // AIが選んだ onepiece などは、手持ちの服になくても選択肢に出す
              options={categoryList([
                ...data.items,
                ...(values.category ? [{ category: values.category }] : []),
              ]).map((c) => [c, categoryLabel(c)])}
            />
          </Field>

          <div className="field">
            <label className="field-label" htmlFor="color-input">
              色
            </label>
            {colors.length > 0 && (
              <ul className="chips">
                {colors.map((c) => (
                  <li key={c}>
                    <button
                      type="button"
                      className="chip"
                      aria-label={`${resolveColor(c).label}を外す`}
                      onClick={() => setColors(colors.filter((x) => x !== c))}
                    >
                      <ColorDot color={c} />
                      {resolveColor(c).label}
                      <CloseIcon size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="inline-input">
              <input
                id="color-input"
                type="text"
                placeholder="例: 白, ネイビー"
                value={colorDraft}
                onChange={(e) => setColorDraft(e.target.value)}
                onKeyDown={(e) => {
                  // 変換確定のEnterでは追加しない
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    commitDraft()
                  }
                }}
              />
              <button
                type="button"
                className="button button-outline"
                disabled={!colorDraft.trim()}
                onClick={commitDraft}
              >
                追加
              </button>
            </div>
            <div className="swatches">
              {COMMON_COLORS.map((c) => (
                <button key={c} type="button" aria-label={`${c}を追加`} onClick={() => addColors(c)}>
                  <ColorDot color={c} />
                </button>
              ))}
            </div>
          </div>

          <fieldset className="field">
            <legend className="field-label">季節</legend>
            <div className="check-row">
              {SEASONS.map(([value, label]) => (
                <label key={value}>
                  <input
                    type="checkbox"
                    checked={season.includes(value)}
                    onChange={(e) =>
                      setSeason(
                        e.target.checked ? [...season, value] : season.filter((s) => s !== value),
                      )
                    }
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <Field label="ブランド">
            <SelectWithCurrent
              value={brand}
              onChange={setBrand}
              options={[
                ...data.brands.map((b): [string, string] => [b.name, b.name]),
                [NEW_BRAND, '＋ 新しいブランドを入力'],
              ]}
            />
          </Field>
          {brand === NEW_BRAND && (
            <Field label="新しいブランド名">
              <input
                type="text"
                maxLength={100}
                value={newBrand}
                onChange={(e) => setNewBrand(e.target.value)}
              />
            </Field>
          )}
          <Field label="サイズ">
            <input type="text" placeholder="例: M、27.0cm" {...bind('size')} />
          </Field>
        </section>

        <section>
          <h2>特徴</h2>
          <div className="two-col">
            <Field label="素材">
              <input type="text" {...bind('material')} />
            </Field>
            <Field label="柄">
              <input type="text" {...bind('pattern')} />
            </Field>
          </div>
          <Field label="フォーマル度">
            <SelectWithCurrent
              value={values.formality}
              onChange={set('formality')}
              options={FORMALITY.map(([n]) => [String(n), `${n} ${formalityLabel(n)}`])}
            />
          </Field>
          <div className="two-col">
            <Field label="気温の下限（℃）">
              <input type="number" step="1" {...bind('temp_min')} />
            </Field>
            <Field label="気温の上限（℃）">
              <input type="number" step="1" {...bind('temp_max')} />
            </Field>
          </div>
        </section>

        <section>
          <h2>購入情報</h2>
          <div className="two-col">
            <Field label="購入価格（円）">
              <input type="number" inputMode="numeric" min="0" step="1" {...bind('purchase_price')} />
            </Field>
            <Field label="購入日">
              <input type="date" {...bind('purchase_date')} />
            </Field>
          </div>
          <Field label="購入場所">
            <input type="text" {...bind('purchase_place')} />
          </Field>
        </section>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="button-row">
          <a className="button button-outline" href={cancelHref}>
            キャンセル
          </a>
          <button type="submit" className="button" disabled={busy}>
            {busy ? '保存しています…' : '保存する'}
          </button>
        </div>
      </form>
    </>
  )
}
