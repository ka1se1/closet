import { useEffect, useRef, type ReactNode } from 'react'
import { resolveColor } from '../lib/colors'
import type { ClosetItem } from '../lib/types'
import { useStore } from '../store'
import { BackIcon, HeartIcon } from './icons'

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
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string
  body: string
  confirmLabel: string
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
          {busy ? '削除しています…' : confirmLabel}
        </button>
      </div>
    </dialog>
  )
}
