import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CloseIcon } from '../components/icons'
import { ImageChoices } from '../components/ImageChoices'
import { ColorDot, EditLink, Field, SelectWithCurrent, SubHeader } from '../components/parts'
import { RecognitionSummary } from '../components/RecognitionSummary'
import { loadMainImage, needsRecognition, toFillTarget, toItemFields } from '../lib/autofill'
import { hasChanges, sameValue } from '../lib/changes'
import { COMMON_COLORS, parseColors, resolveColor } from '../lib/colors'
import { errorMessage } from '../lib/errors'
import { safeHttpUrl } from '../lib/format'
import { cleanHint, MAX_HINT } from '../lib/hint'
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
import { categoryLabel, categoryList, SEASONS } from '../lib/labels'
import { OFFLINE_MESSAGE } from '../lib/offline'
import {
  AI_DAILY_LIMIT,
  AI_DISCLOSURE,
  buildLensUrl,
  fillFromRecognition,
  RecognitionError,
  withManualHint,
  type FillRow,
  type RecognitionResult,
} from '../lib/recognize'
import { replaceRoute } from '../lib/router'
import type { ClosetItem, ImportedProduct, ItemFields } from '../lib/types'
import { useHref, useStore, useToast } from '../store'
import { useAction } from '../useAction'
import { useUnsavedGuard } from '../useUnsavedGuard'

const NEW_BRAND = '(new)'

/** 素材・柄・フォーマル度・気温は入力欄がない。AIが入れた値と保存済みの値を、ここで持っておく */
function initialValues(item: ClosetItem | null) {
  const { name, category, pattern, material, formality, temp_min, temp_max } = toFillTarget(item)
  return {
    name, category, pattern, material, formality, temp_min, temp_max,
    size: item?.size ?? '',
    original_url: item?.original_url ?? '',
  }
}
type Values = ReturnType<typeof initialValues>
/** 商品ページの内容を入れる先 */
type ProductKey = 'name' | 'brand' | 'siteUrl'

function toUrl(label: string, value: string): string | null {
  if (!value.trim()) return null
  if (!safeHttpUrl(value)) throw new Error(`${label}は https:// から始まるURLを入力してください。`)
  return value.trim()
}

function toFields(v: Values, colors: string[], season: string[], imageUrl: string): ItemFields {
  return toItemFields(
    { ...v, colors, season },
    {
      size: v.size.trim() || null,
      original_url: toUrl('商品ページURL', v.original_url),
      image_url: toUrl('画像URL', imageUrl),
    },
  )
}

/** item は開いた時点のもの。一覧を読み直しても差し替えない（Shell で固定している） */
export function ItemFormPage({ item }: { item: ClosetItem | null }) {
  const { data, offline, repo, saveItem } = useStore()
  const link = useHref()
  const toast = useToast()
  const [id] = useState(() => item?.id ?? crypto.randomUUID())
  const [values, setValues] = useState(() => initialValues(item))
  const [colors, setColors] = useState(item?.colors ?? [])
  const [colorDraft, setColorDraft] = useState('')
  const [season, setSeason] = useState(item?.season ?? [])
  const [brand, setBrand] = useState(item?.brand_name ?? '')
  const [newBrand, setNewBrand] = useState('')
  const [images, setImages] = useState(() => initialImages(item))
  // ブランド・モデル名のヒント。AIと検索に渡すだけで、保存しない
  const [hintInput, setHintInput] = useState('')
  const hint = cleanHint(hintInput)
  const [saving, setSaving] = useState<'reading' | 'saving' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const alive = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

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
  // メインの画像を読み取った結果。画像が同じあいだは、保存でも使い回して回数を減らさない
  const [recognized, setRecognized] = useState<{
    result: RecognitionResult
    photo: File
    /** 読み取りに使ったヒント */
    hint: string
    rows: FillRow[]
    /** 続けて商品候補を探す */
    autoFind: boolean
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

  /** メインの画像をAIで読み取る。フォームにはまだ入れない */
  async function readMain(quality: 'high' | 'normal') {
    const check = () => {
      if (!sameMain(latest.current.images, images)) {
        throw new Error('読み取り中にメインの画像が変わりました。もう一度お試しください。')
      }
    }
    const file = await loadMainImage(repo, images)
    check() // 使わない画像を送って、1日の回数を減らさない
    const result = await repo.recognizeItem(file, { quality, hint })
    check()
    return { result, photo: file, hint }
  }

  /**
   * 認識結果を、空いている項目へ入れる。待っている間の入力を消さないよう、最新の値に対して行い、
   * 描き直しを待たずに続けて保存できるよう、控えのほうも書き換える
   */
  function applyRecognition(result: RecognitionResult, addToLists: boolean): FillRow[] {
    const now = latest.current
    const { next, rows } = fillFromRecognition(
      { ...now.values, colors: now.colors, season: now.season, brand: now.brandName },
      result,
      { addToLists },
    )
    const { colors: nextColors, season: nextSeason, brand: nextBrand, ...features } = next
    const filled = { ...now.values, ...features }
    setValues(filled)
    setColors(nextColors)
    setSeason(nextSeason)
    if (filled.name !== now.values.name) aiGuess.current.name = filled.name
    let brandNext = now.brandName
    if (nextBrand !== now.brandName) {
      brandNext = chooseBrand(nextBrand)
      aiGuess.current.brand = brandNext
    }
    latest.current = {
      ...now, values: filled, colors: nextColors, season: nextSeason, brandName: brandNext,
    }
    return rows
  }

  /** 精度を優先して読み取り、空いている項目へ入れて、そのまま商品候補を探す。保存はしない */
  function findCandidates() {
    return recognizing.run(async () => {
      try {
        const read = await readMain('high')
        setRecognized({ ...read, rows: applyRecognition(read.result, true), autoFind: true })
      } catch (e) {
        throw e instanceof RecognitionError ? new Error(withManualHint(e.message)) : e
      }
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
  // 入れる。選び間違えた商品の名前や画像が、「入力済み」として残らないようにするため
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

    const nameBefore = base('name', now.values.name)
    const nameReplaceable = !nameBefore.trim() || nameBefore === guess.name
    const name = product.name && nameReplaceable ? product.name : nameBefore
    note('name', nameBefore, name)
    setValues((v) => ({ ...v, name, original_url: pickedUrl ?? v.original_url }))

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
    ]
    const labels = names.filter(([v]) => v !== null).map(([, label]) => label)
    const source = pageRead
      ? ''
      : 'ページは読み取れなかったため、検索時の情報で取り込みました。'
    const filled =
      labels.length > 0
        ? `${labels.join('・')}を${pageRead ? '読み取り、' : ''}空いている項目に入れました。`
        : ''
    setImported(`${source}${filled}${imageNote}内容を確認して保存してください。`)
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

  // AIの認識や商品ページから入った内容も、保存するまでは未保存として扱う。
  // ヒントは保存しないものなので、それだけを入力していても確認しない
  const releaseGuard = useUnsavedGuard(
    hasChanges(initialValues(item), values) ||
      !sameValue(item?.colors, colors) ||
      !sameValue([...(item?.season ?? [])].sort(), [...season].sort()) ||
      !sameValue(item?.brand_name, brand) ||
      !sameValue(newBrand, '') ||
      !sameValue(colorDraft, '') ||
      !sameImages(initialImages(item), images) ||
      saving !== null ||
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

  /** 保存のときにAIで読み取るか。デモは保存できないので、見本を入れない */
  const willRead =
    !repo.demo &&
    !recognized &&
    needsRecognition(item, images, { ...values, colors, season, brand: brandName }, hint)

  /** 保存を押したときに写真がどう使われるかを、ボタンのそばで知らせる */
  const saveHint = () => {
    if (repo.demo) return 'デモでは、写真の送信も保存もしません。'
    if (images.main === null) return '画像がないため、AIは使いません。空欄のままでも保存できます。'
    if (recognized) {
      const changed = hint !== recognized.hint
      return `読み取り済みの結果を使って保存します。写真をもう一度AIに送ることはありません。${changed ? '読み取ったあとに変えたヒントは、商品候補を探すときだけ使います。' : ''}`
    }
    if (!willRead) {
      return '読み取り済みか、項目がそろっている服なので、この保存ではAIを使いません。読み直すには、詳細の「AIで読み直す」を使ってください。'
    }
    return `保存を押すと、空欄をAIで埋めてから保存します。${AI_DISCLOSURE}1日の回数（${AI_DAILY_LIMIT}回）を1回分使います。読み取れなくても保存はできます。`
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (saving || recognizing.busy) return
    setError(null)
    if (offline) {
      setError(OFFLINE_MESSAGE)
      return
    }
    // 確定前の色入力も取りこぼさない。なければ、変えていない色を書き換えないようそのまま渡す
    if (colorDraft.trim()) {
      latest.current = {
        ...latest.current, colors: parseColors([...colors, colorDraft].join(',')),
      }
      commitDraft()
    }
    const fields = () => {
      const now = latest.current
      return toFields(now.values, now.colors, now.season, now.images.siteUrl)
    }
    try {
      fields() // URLの間違いは、AIに送る前に知らせる
    } catch (err) {
      setError(errorMessage(err))
      return
    }

    let result = recognized?.result
    let note = ''
    if (recognized) {
      // 一度フォームに入れた項目は、本人が見て消したのかもしれないので、空でも入れ直さない
      const given = recognized.rows
        .filter((r) => r.filled)
        .map(({ key }) => [key, key === 'colors' || key === 'season' ? [] : null])
      applyRecognition({ ...recognized.result, ...Object.fromEntries(given) }, false)
    } else if (willRead) {
      setSaving('reading')
      try {
        const read = await readMain('normal')
        result = read.result
        // 保存済みの服の色と季節は、本人が確かめたものなので足さない
        setRecognized({ ...read, rows: applyRecognition(result, item === null), autoFind: false })
      } catch (err) {
        // 読み取れなくても、保存は止めない
        note = `AIでは読み取れませんでした（${errorMessage(err).replace(/。$/, '')}）。詳細の「AIで読み直す」から、あとで試せます。`
      }
      // 待っている間に、入力を捨ててよいと答えて画面を離れている
      if (!alive.current) {
        toast('画面を離れたため、保存を中止しました。')
        return
      }
    }

    setSaving('saving')
    try {
      const now = latest.current
      const mainChanged = item !== null && !sameMain(initialImages(item), now.images)
      const saved = await saveItem(
        {
          id,
          previous: item,
          fields: fields(),
          brandName: now.brandName,
          ...toSaveImages(now.images),
          // 新しい写真で何も付かなかったら前のタグは消す。同じ写真なら、前のタグを残す
          aiTags: result && (result.tags.length > 0 || mainChanged) ? result.tags : undefined,
        },
        note,
      )
      releaseGuard()
      if (alive.current) replaceRoute(link(`/item/${saved.id}`))
    } catch (err) {
      setError(errorMessage(err))
      setSaving(null)
    }
  }

  return (
    <>
      <SubHeader title={item ? 'アイテムを編集' : 'アイテムを追加'} back={cancelHref} />

      <form className="form" onSubmit={submit} noValidate>
        {!item && (
          <EditLink className="text-link" path="/new/bulk">
            写真をまとめて登録
          </EditLink>
        )}
        {/* 情報の入口をまとめた節。写真 → ヒント → Googleレンズ → AIの商品候補とその結果 →
            見つけた商品ページURLの読み取り、の順に並べ、結果を下の各項目へ流し込む。
            画像URLを直接入れることは少ないので、折りたたんでおく。
            保存中は、送った内容とずれないよう触れなくする */}
        <section inert={saving !== null}>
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

          <Field
            label="ブランド・モデル名のヒント（任意）"
            hint={
              repo.demo
                ? 'ログインすると、AIの認識と商品候補の検索の手がかりに使います。デモでは送信せず、見本の結果も変わりません。'
                : 'AIの認識と商品候補の検索の手がかりにします。写真と一緒にGoogleのGemini APIへ、検索語として検索サービスのTavilyへ送ります。写真と合わなければ、写真を優先します。ヒント自体は保存しません。'
            }
          >
            <input
              type="text"
              placeholder="例: adidas サンバOG"
              maxLength={MAX_HINT}
              autoComplete="off"
              value={hintInput}
              onChange={(e) => setHintInput(e.target.value)}
              onKeyDown={(e) => {
                // 探すつもりのEnterで、保存してしまわないようにする
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault()
              }}
            />
          </Field>

          {(publicImage || unsavedPhoto) && (
            <div className="lens">
              {publicImage ? (
                <a
                  className="button button-accent button-full"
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
                    className="button button-accent button-full"
                    disabled={lens.busy}
                    onClick={() => searchLens(unsavedPhoto)}
                  >
                    {lens.busy ? '写真を準備しています…' : 'Googleレンズで探す'}
                  </button>
                )
              )}
              <p>同じ商品を見つけたら、そのページのURLを、AIの候補検索の下にある「商品ページURL」に貼って読み取ります。</p>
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
          {repo.demo && mainLabel && (
            <p className="hint">ログインすると、ここから写真をGoogleレンズに渡して商品を探せます。</p>
          )}

          <div className="recognize">
            {!recognized && (
              <>
                <button
                  type="button"
                  className="button button-outline button-full"
                  disabled={recognizing.busy || (!mainLabel && !repo.demo)}
                  onClick={findCandidates}
                >
                  {recognizing.busy ? 'AIで読み取っています…' : 'AIで商品候補を探す'}
                </button>
                <p className="hint">
                  {repo.demo
                    ? 'デモでは画像を送信せず、見本の結果を入れます。画像を選ばなくても試せます。'
                    : `${mainLabel ? `Googleレンズで見つからないときの補助です。メインの画像（${mainLabel}）をAIで読み取り、続けて商品ページの候補を探します。` : '画像を選ぶと使えます。'}1日の回数（${AI_DAILY_LIMIT}回）を2回分（読み取りと候補の検索で1回ずつ）使います。読み取りと候補の見比べで、${AI_DISCLOSURE}結果は空いている項目に入り、自動では保存されません。`}
                </p>
              </>
            )}
            {recognizing.error && (
              <p className="form-error" role="alert">
                {recognizing.error}
              </p>
            )}
            {recognized && (
              <RecognitionSummary
                result={recognized.result}
                photo={recognized.photo}
                hint={hint}
                rows={recognized.rows}
                demo={repo.demo}
                autoFind={recognized.autoFind}
                onPickProduct={pickProduct}
              />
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
                ? 'ログインすると、Googleレンズや候補で見つけた商品ページのURLから自動で入力できます。デモでは下の「基本情報」に手で入力してください。'
                : 'Googleレンズや候補で見つけた商品ページのURLを貼って「読み取る」を押すと、名前・ブランド・画像が入ります。読み取れないサイトもあります。'}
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
          <details className="url-direct">
            <summary>画像URLを直接入れる</summary>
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
          </details>
        </section>

        <section inert={saving !== null}>
          <h2>基本情報</h2>
          <p className="hint">
            分かるものだけで大丈夫です。画像があれば、空欄は保存時にAIが埋めます（サイズを除く）。素材・柄・フォーマル度・気温の目安も、保存時にAIが写真から読み取って入れます。
          </p>
          <Field label="名前">
            <input type="text" {...bind('name')} />
          </Field>
          <Field label="カテゴリ">
            <SelectWithCurrent
              value={values.category}
              onChange={set('category')}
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

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <p className="hint">{saveHint()}</p>
        <div className="button-row">
          <a className="button button-outline" href={cancelHref}>
            キャンセル
          </a>
          <button type="submit" className="button" disabled={saving !== null || recognizing.busy}>
            {saving === 'reading'
              ? 'AIで読み取っています…'
              : saving === 'saving'
                ? '保存しています…'
                : '保存する'}
          </button>
        </div>
      </form>
    </>
  )
}
