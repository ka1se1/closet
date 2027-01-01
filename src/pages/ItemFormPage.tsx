import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CloseIcon } from '../components/icons'
import { ItemImage } from '../components/ItemImage'
import { ColorDot, Field, SelectWithCurrent, SubHeader } from '../components/parts'
import { RecognitionSummary } from '../components/RecognitionSummary'
import { COMMON_COLORS, parseColors, resolveColor } from '../lib/colors'
import { errorMessage } from '../lib/errors'
import { safeHttpUrl } from '../lib/format'
import { priceInYen } from '../lib/importUrl'
import { categoryLabel, categoryList, FORMALITY, formalityLabel, SEASONS } from '../lib/labels'
import {
  buildLensUrl,
  fillFromRecognition,
  type FillRow,
  type RecognitionResult,
} from '../lib/recognize'
import { replaceRoute } from '../lib/router'
import type { ClosetItem, ItemFields } from '../lib/types'
import { useHref, useStore } from '../store'
import { useAction } from '../useAction'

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
    image_url: text(item?.image_url),
  }
}
type Values = ReturnType<typeof initialValues>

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

function toFields(v: Values, colors: string[], season: string[]): ItemFields {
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
    image_url: toUrl('画像URL', v.image_url),
  }
}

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
  const [photo, setPhoto] = useState<{ file: File; preview: string } | null>(null)
  const [removePhoto, setRemovePhoto] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
  } | null>(null)

  // 通信を待っている間の入力や写真の変更を、結果が届いた時点で見るための控え
  const brandName = brand === NEW_BRAND ? newBrand : brand
  const latest = useRef({ values, colors, season, brandName, photo })
  useEffect(() => {
    latest.current = { values, colors, season, brandName, photo }
  })

  // AIが入れた名前とブランド。商品ページのほうが確かなので、本人が直していなければ置き換えてよい
  const aiGuess = useRef<{ name?: string; brand?: string }>({})

  /** 写真を変えたら、前の写真の認識結果（保存するタグを含む）は捨てる */
  function changePhoto(next: typeof photo) {
    setPhoto(next)
    setRecognized(null)
    recognizing.clear()
  }

  /** 写真をAIで読み取り、空いている項目へ入れる。保存はしない */
  function recognize() {
    return recognizing.run(async () => {
      if (!photo && !repo.demo) throw new Error('先に写真を選んでください。')
      const result = await repo.recognizeItem(photo?.file ?? new File([], 'demo.jpg'))
      const now = latest.current
      if (now.photo !== photo) {
        throw new Error('認識中に写真が変わりました。もう一度「AIで認識」を押してください。')
      }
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
      setRecognized({ result, rows })
    })
  }

  const importing = useAction()
  const [imported, setImported] = useState<string | null>(null)

  /**
   * 商品ページを読み取り、フォームへ入れる。すでに入力してある項目は上書きしない。
   * ただし、AIが推測したままの名前とブランドは置き換える
   */
  function importPage() {
    setImported(null)
    return importing.run(async () => {
      const url = toUrl('商品ページURL', values.original_url)
      if (!url) throw new Error('商品ページのURLを入力してください。')
      const product = await repo.importUrl(url)
      const price = priceInYen(product)
      const found: Partial<Values> = {
        name: text(product.name),
        image_url: text(product.image_url),
        purchase_price: text(price),
        purchase_place: text(product.site_name),
      }
      const keys = (Object.keys(found) as (keyof Values)[]).filter((k) => found[k])
      // 待っている間に入力された分も消さないよう、最新の値に対して判断する
      const guess = { ...aiGuess.current }
      setValues((v) => {
        const next = { ...v }
        for (const k of keys) {
          if (!next[k].trim() || (k === 'name' && next[k] === guess.name)) next[k] = found[k]!
        }
        return next
      })
      const brandNow = latest.current.brandName
      if (product.brand && (!brandNow.trim() || brandNow === guess.brand)) {
        chooseBrand(product.brand)
      }
      const names: [unknown, string][] = [
        [product.name, '名前'],
        [product.brand, 'ブランド'],
        [product.image_url, '画像'],
        [price, '価格'],
        [product.site_name, '購入場所'],
      ]
      const labels = names.filter(([v]) => v !== null).map(([, label]) => label)
      const foreign =
        product.price !== null && price === null
          ? `価格は円ではない（${product.currency}）ため、入れていません。`
          : ''
      setImported(
        `${labels.join('・')}を読み取り、空いている項目に入れました。${foreign}内容を確認し、カテゴリを選んで保存してください。`,
      )
    })
  }

  const hasStoredPhoto = Boolean(item?.image_path) && !removePhoto
  const cancelHref = item ? link(`/item/${item.id}`) : link('/')

  // 入力中の画像URLもその場で確認できるよう、仮のアイテムで描く
  const previewItem: ClosetItem | null = item && {
    ...item,
    category: values.category,
    colors,
    image_path: hasStoredPhoto ? item.image_path : null,
    image_url: orNull(values.image_url),
  }

  // Googleレンズには公開URLのある画像だけを渡せる。選んだばかりの写真にはまだURLがない
  const publicImage = photo
    ? null
    : repo.imageUrl({
        image_path: previewItem?.image_path ?? null,
        image_url: orNull(values.image_url),
      })

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    let fields: ItemFields
    try {
      // 確定前の色入力も取りこぼさない
      fields = toFields(values, parseColors([...colors, colorDraft].join(',')), season)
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
        photo: photo?.file ?? null,
        removePhoto,
        aiTags: recognized?.result.tags,
      })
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
          <div className="photo-row">
            <div className="photo-preview">
              {photo ? (
                <div className="item-image">
                  <img src={photo.preview} alt="選択した写真" />
                </div>
              ) : previewItem ? (
                <ItemImage item={previewItem} />
              ) : safeHttpUrl(values.image_url) ? (
                <div className="item-image">
                  <img
                    key={values.image_url}
                    src={safeHttpUrl(values.image_url)!}
                    alt="商品画像（読み込めない場合は写真を選んでください）"
                    referrerPolicy="no-referrer"
                  />
                </div>
              ) : (
                <div className="item-image photo-empty">未選択</div>
              )}
            </div>
            <div className="photo-actions">
              <label className="button button-outline file-button">
                写真を選ぶ
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) changePhoto({ file, preview: URL.createObjectURL(file) })
                    e.target.value = ''
                  }}
                />
              </label>
              {(photo || hasStoredPhoto) && (
                <button
                  type="button"
                  className="button button-quiet"
                  onClick={() => (photo ? changePhoto(null) : setRemovePhoto(true))}
                >
                  {photo ? '選択を取り消す' : '写真を外す'}
                </button>
              )}
              <p className="hint">長辺1200pxに縮小し、位置情報などは取り除いて保存します。</p>
            </div>
          </div>

          <div className="recognize">
            <button
              type="button"
              className="button button-accent button-full"
              disabled={recognizing.busy || (!photo && !repo.demo)}
              onClick={recognize}
            >
              {recognizing.busy ? '認識しています…' : 'AIで認識'}
            </button>
            <p className="hint">
              {repo.demo
                ? 'デモでは写真を送信せず、見本の結果を入れます。写真を選ばなくても試せます。'
                : `${photo ? '' : '写真を選ぶと使えます。'}押すと、縮小した写真がGoogleのGemini APIに送信されます。結果は空いている項目に入り、自動では保存されません。`}
            </p>
            {recognizing.error && (
              <p className="form-error" role="alert">
                {recognizing.error}
              </p>
            )}
            {recognized && <RecognitionSummary {...recognized} demo={repo.demo} />}
            {publicImage && (
              <div className="lens">
                <a
                  className="button button-outline button-full"
                  href={buildLensUrl(publicImage)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Googleレンズで探す
                </a>
                <p className="hint">写真のURLをGoogleに渡して似た商品を探します。</p>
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
          <Field label="画像URL" hint="写真がある場合は、写真が優先して表示されます。">
            <input type="url" inputMode="url" placeholder="https://" {...bind('image_url')} />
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
