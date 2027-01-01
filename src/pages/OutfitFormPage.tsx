import { useState, type FormEvent } from 'react'
import { CheckIcon } from '../components/icons'
import { ItemImage } from '../components/ItemImage'
import { Look } from '../components/Look'
import { Field, SubHeader } from '../components/parts'
import { sameValue } from '../lib/changes'
import { categoryLabel, categoryList, slotOf } from '../lib/labels'
import { replaceRoute } from '../lib/router'
import type { Outfit } from '../lib/types'
import { useHref, useStore } from '../store'
import { useAction } from '../useAction'
import { useUnsavedGuard } from '../useUnsavedGuard'

/** outfit は開いた時点のもの。一覧を読み直しても差し替えない（Shell で固定している） */
export function OutfitFormPage({ outfit }: { outfit: Outfit | null }) {
  const { data, saveOutfit } = useStore()
  const link = useHref()
  const [id] = useState(() => outfit?.id ?? crypto.randomUUID())
  const [name, setName] = useState(outfit?.name ?? '')
  const [scene, setScene] = useState(outfit?.scene ?? '')
  const [selected, setSelected] = useState(() => outfit?.items.map((i) => i.item_id) ?? [])
  const [category, setCategory] = useState<string | null>(null)
  const { busy, error, run } = useAction()
  const releaseGuard = useUnsavedGuard(
    !sameValue(outfit?.name, name) ||
      !sameValue(outfit?.scene, scene) ||
      !sameValue(outfit?.items.map((i) => i.item_id), selected),
  )

  const visible = data.items.filter((i) => category === null || i.category === category)
  const toggle = (itemId: string) =>
    setSelected((s) => (s.includes(itemId) ? s.filter((x) => x !== itemId) : [...s, itemId]))

  /** 前からある服の役割は変えない。新しく選んだ服はカテゴリから決める */
  function withRole(itemId: string): Outfit['items'][number] {
    const before = outfit?.items.find((i) => i.item_id === itemId)
    const item = data.items.find((i) => i.id === itemId)
    return before ?? { item_id: itemId, role: item ? (slotOf(item.category) ?? item.category) : null }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    return run(async () => {
      if (selected.length === 0) throw new Error('服を1点以上選んでください。')
      await saveOutfit({
        id,
        previous: outfit,
        name: name.trim() || null,
        scene: scene.trim() || null,
        weather: outfit?.weather ?? null,
        reason: outfit?.reason ?? null,
        score: outfit?.score ?? null,
        items: selected.map(withRole),
      })
      releaseGuard()
      replaceRoute(link('/outfits'))
    })
  }

  return (
    <>
      <SubHeader title={outfit ? 'コーデを編集' : 'コーデを作る'} back={link('/outfits')} />
      <form className="form" onSubmit={submit} noValidate>
        <section>
          <Field label="コーデの名前">
            <input
              type="text"
              placeholder="例: 街歩き"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="シーン">
            <input
              type="text"
              placeholder="例: 休日、観戦"
              value={scene}
              onChange={(e) => setScene(e.target.value)}
            />
          </Field>
        </section>

        <section>
          <h2>服を選ぶ（{selected.length}点）</h2>
          {selected.length > 0 && (
            <div>
              <Look
                parts={selected.map((itemId) => ({ id: itemId, role: withRole(itemId).role }))}
                shared={data.items}
              />
            </div>
          )}
          <div className="category-tabs" role="group" aria-label="カテゴリ">
            {[null, ...categoryList(data.items)].map((c) => (
              <button
                key={c ?? '(all)'}
                type="button"
                aria-pressed={category === c}
                onClick={() => setCategory(c)}
              >
                {c === null ? 'すべて' : categoryLabel(c)}
              </button>
            ))}
          </div>
          {visible.length > 0 ? (
            <ul className="picker">
              {visible.map((item) => {
                const on = selected.includes(item.id)
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      aria-label={`${item.name || '名前なし'}を選ぶ`}
                      onClick={() => toggle(item.id)}
                    >
                      <ItemImage item={item} />
                      <span className="picker-name">{item.name || '名前なし'}</span>
                      {on && (
                        <span className="picker-check">
                          <CheckIcon />
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="hint">このカテゴリの服はまだありません。</p>
          )}
        </section>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="button-row">
          <a className="button button-outline" href={link('/outfits')}>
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
