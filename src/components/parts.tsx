import { useEffect, useRef, useState, type ReactNode } from 'react'
import { resolveColor } from '../lib/colors'
import { errorMessage } from '../lib/errors'
import type { ClosetItem } from '../lib/types'
import { useHref, useStore, useToast } from '../store'
import { BackIcon, CheckIcon, HeartIcon } from './icons'

/** 同じタブの中で画面を切り替えるリンク */
export function Segments<K extends string>({
  label,
  active,
  options,
}: {
  label: string
  active: K
  options: [key: K, label: string, path: string][]
}) {
  const link = useHref()
  return (
    <nav className="segments" aria-label={label}>
      {options.map(([key, text, path]) => (
        <a key={key} href={link(path)} aria-current={key === active ? 'page' : undefined}>
          {text}
        </a>
      ))}
    </nav>
  )
}

/** 作成・編集の画面へのリンク。オフライン表示中は押せないボタンにする */
export function EditLink({
  path,
  className,
  children,
}: {
  path: string
  className: string
  children: ReactNode
}) {
  const link = useHref()
  if (useStore().offline) {
    return (
      <button type="button" className={className} disabled>
        {children}
      </button>
    )
  }
  return (
    <a className={className} href={link(path)}>
      {children}
    </a>
  )
}

/** 「今日着た」ボタン。記録したあとは、その場で取り消せる */
export function WearAction({
  done,
  onWear,
  onUndo,
}: {
  done: boolean
  onWear: () => Promise<void>
  /** null なら、ここでは取り消せない（ほかの操作で記録された分） */
  onUndo: (() => Promise<void>) | null
}) {
  const toast = useToast()
  const link = useHref()
  const offline = useStore().offline !== null
  const [busy, setBusy] = useState(false)
  async function run(action: () => Promise<void>) {
    setBusy(true)
    try {
      await action()
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  if (!done) {
    return (
      <div className="wear-action">
        <button
          type="button"
          className="button button-full"
          disabled={busy || offline}
          onClick={() => run(onWear)}
        >
          {busy ? '記録しています…' : '今日着た'}
        </button>
      </div>
    )
  }
  return (
    <div className="wear-action wear-done">
      <p>
        <CheckIcon />
        今日の着用を記録済み
      </p>
      {onUndo ? (
        <button
          type="button"
          className="text-link"
          disabled={busy || offline}
          onClick={() => run(onUndo)}
        >
          取り消す
        </button>
      ) : (
        <a className="text-link" href={link('/log')}>
          記録を見る
        </a>
      )}
    </div>
  )
}

export function ColorDot({ color }: { color: string }) {
  const { hex } = resolveColor(color)
  return (
    <span
      className={hex ? 'dot' : 'dot dot-unknown'}
      style={hex ? { background: hex } : undefined}
      aria-hidden="true"
    />
  )
}

export function FavoriteButton({ item }: { item: ClosetItem }) {
  const { toggleFavorite } = useStore()
  const on = item.favorite ?? false
  return (
    <button
      type="button"
      className={on ? 'heart heart-on' : 'heart'}
      aria-label={`${item.name ?? 'アイテム'}をお気に入りに登録`}
      aria-pressed={on}
      onClick={() => toggleFavorite(item)}
    >
      <HeartIcon filled={on} />
    </button>
  )
}

export function SubHeader({ title, back }: { title: string; back: string }) {
  return (
    <header className="sub-header">
      <a className="icon-button" href={back} aria-label="戻る">
        <BackIcon />
      </a>
      <h1>{title}</h1>
    </header>
  )
}

export function Field({
  label,
  required,
  hint,
  children,
}: {
  label: string
  required?: boolean
  hint?: string
  children: ReactNode
}) {
  return (
    <label className="field">
      <span className="field-label">
        {label}
        {required && <em>必須</em>}
      </span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

/** 既存データが選択肢にない値でも、消さずに選択肢として残す */
export function SelectWithCurrent({
  value,
  onChange,
  options,
  empty = '未設定',
}: {
  value: string
  onChange: (value: string) => void
  options: [string, string][]
  empty?: string
}) {
  const unknown = value !== '' && !options.some(([v]) => v === value)
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty}</option>
      {unknown && <option value={value}>{value}</option>}
      {options.map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </select>
  )
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  busyLabel = '削除しています…',
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string
  body: string
  confirmLabel: string
  busyLabel?: string
  busy: boolean
  error: string | null
  onConfirm: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) onClose()
      }}
    >
      <h2 id="dialog-title">{title}</h2>
      <p>{body}</p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="button-row">
        <button type="button" className="button button-outline" disabled={busy} onClick={onClose}>
          キャンセル
        </button>
        <button type="button" className="button button-accent" disabled={busy} onClick={onConfirm}>
          {busy ? busyLabel : confirmLabel}
        </button>
      </div>
    </dialog>
  )
}
