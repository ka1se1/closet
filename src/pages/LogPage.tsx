import { useState } from 'react'
import { ItemImage } from '../components/ItemImage'
import { ConfirmDialog, Segments } from '../components/parts'
import { formatLongDate } from '../lib/format'
import { WEAR_LOG_LIMIT } from '../lib/types'
import { groupLogs, type WearEntry } from '../lib/wear'
import { useHref, useStore } from '../store'
import { useAction } from '../useAction'

const DAYS_PER_PAGE = 30

export function LogHeader({ active }: { active: 'log' | 'stats' }) {
  return (
    <>
      <header className="closet-header">
        <h1 className="wordmark">RECORD</h1>
      </header>
      <Segments
        label="記録の表示"
        active={active}
        options={[
          ['log', '着用の履歴', '/log'],
          ['stats', '統計', '/log/stats'],
        ]}
      />
    </>
  )
}

export function LogPage() {
  const { data, offline, deleteWear } = useStore()
  const link = useHref()
  const [limit, setLimit] = useState(DAYS_PER_PAGE)
  const [target, setTarget] = useState<{ entry: WearEntry; title: string } | null>(null)
  const removal = useAction()
  const days = groupLogs(data.wearLogs)

  function describe(entry: WearEntry) {
    const items = entry.logs.flatMap((l) => data.items.find((i) => i.id === l.item_id) ?? [])
    const names = items.map((i) => i.name || '名前なし').join('、')
    if (entry.kind === 'outfit') {
      const outfit = data.outfits.find((o) => o.id === entry.outfitId)
      return { items, title: outfit?.name || '名前のないコーデ', note: names }
    }
    if (entry.kind === 'item') return { items, title: names || '名前なし', note: null }
    return { items, title: '服の情報がない記録', note: '着用回数には含まれません' }
  }

  return (
    <div className="log">
      <LogHeader active="log" />
      {days.length === 0 && (
        <div className="empty">
          <p>
            まだ記録がありません。
            <br />
            服やコーデの「今日着た」を押すと、ここに残ります。
          </p>
          <a className="button button-outline" href={link('/')}>
            クローゼットを開く
          </a>
        </div>
      )}
      {days.slice(0, limit).map(({ date, entries }) => (
        <section key={date}>
          <h2 className="log-date">{formatLongDate(date)}</h2>
          <ul>
            {entries.map((entry) => {
              const { items, title, note } = describe(entry)
              const body = (
                <>
                  <span className="log-thumb">
                    {items.slice(0, 3).map((i) => (
                      <ItemImage key={i.id} item={i} />
                    ))}
                  </span>
                  <span className="log-text">
                    <span>{title}</span>
                    {note && <small>{note}</small>}
                  </span>
                </>
              )
              return (
                <li key={entry.key} className="log-row">
                  {entry.kind === 'item' && items[0] ? (
                    <a href={link(`/item/${items[0].id}`)}>{body}</a>
                  ) : (
                    <div>{body}</div>
                  )}
                  {/* 服の分からない記録は、消しても回数を戻せないのでここでは消せない */}
                  {entry.kind !== 'unknown' && (
                    <button
                      type="button"
                      className="text-link"
                      aria-label={`${formatLongDate(date)}の「${title}」を削除`}
                      disabled={offline !== null}
                      onClick={() => {
                        removal.clear()
                        setTarget({ entry, title })
                      }}
                    >
                      削除
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      {days.length > limit && (
        <button
          type="button"
          className="button button-outline button-full"
          onClick={() => setLimit(limit + DAYS_PER_PAGE)}
        >
          さらに表示
        </button>
      )}
      {data.wearLogs.length >= WEAR_LOG_LIMIT && (
        <p className="hint">直近の{WEAR_LOG_LIMIT}件までを表示しています。</p>
      )}

      {target && (
        <ConfirmDialog
          title="この記録を削除しますか？"
          body={`「${target.title}」の記録を削除し、着用回数と最終着用日を元に戻します。`}
          confirmLabel="削除する"
          busy={removal.busy}
          error={removal.error}
          onConfirm={() =>
            removal.run(async () => {
              await deleteWear(target.entry.logs)
              setTarget(null)
            })
          }
          onClose={() => setTarget(null)}
        />
      )}
    </div>
  )
}
