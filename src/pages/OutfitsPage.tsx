import { useState } from 'react'
import { CheckIcon } from '../components/icons'
import { Look, OutfitLook, OutfitThumb } from '../components/Look'
import { ConfirmDialog, EditLink, Segments, WearAction } from '../components/parts'
import { errorMessage } from '../lib/errors'
import { dateKey, formatDate, formatLongDate } from '../lib/format'
import { recommendationLabel } from '../lib/labels'
import { isTodayRecommendation, parsePayload } from '../lib/recommendation'
import type { Outfit, Recommendation } from '../lib/types'
import { outfitWear } from '../lib/wear'
import { useHref, useStore, useToast } from '../store'
import { useAction } from '../useAction'

export function OutfitsPage() {
  const { outfits, recommendations } = useStore().data
  const link = useHref()
  // 新しい順に並んでいるので、最初に見つかったものが今日の最新
  const today = recommendations.find((r) => isTodayRecommendation(r))
  const earlier = recommendations.filter((r) => r !== today)
  return (
    <div className="outfits">
      <OutfitSegments active="list" />
      {today ? (
        <RecommendationCard rec={today} today />
      ) : (
        <div className="outfit">
          <header className="closet-header">
            <h1 className="outfit-title">コーデ</h1>
          </header>
          <a className="button button-accent button-full" href={link('/outfits/suggest')}>
            天気から提案を見る
          </a>
        </div>
      )}

      <section>
        <div className="section-head">
          <h2 className="section-title">マイコーデ</h2>
          <EditLink className="text-link" path="/outfits/new">
            コーデを作る
          </EditLink>
        </div>
        {outfits.length > 0 ? (
          <MyOutfits outfits={outfits} />
        ) : (
          <p className="outfit-empty">保存したコーデはまだありません。</p>
        )}
      </section>

      {earlier.length > 0 && (
        <section>
          <h2 className="section-title">これまでの提案</h2>
          {earlier.map((r) => (
            <RecommendationCard key={r.id} rec={r} />
          ))}
        </section>
      )}
    </div>
  )
}

export function OutfitSegments({ active }: { active: 'list' | 'suggest' }) {
  return (
    <Segments
      label="コーデの表示"
      active={active}
      options={[
        ['list', 'コーデ一覧', '/outfits'],
        ['suggest', '天気から提案', '/outfits/suggest'],
      ]}
    />
  )
}

function RecommendationCard({ rec, today = false }: { rec: Recommendation; today?: boolean }) {
  const { offline, setAccepted } = useStore()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const p = parsePayload(rec.payload)
  const Title = today ? 'h1' : 'h3'
  // 過ぎた日の提案を「今日のコーデ」と呼ばない
  const title = rec.type === 'today' && !today ? 'その日のコーデ' : recommendationLabel(rec.type)

  async function decide(accepted: boolean) {
    if (rec.accepted === accepted) return
    setBusy(true)
    try {
      await setAccepted(rec.id, accepted)
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className={today ? 'outfit outfit-latest' : 'outfit'}>
      <header className="closet-header">
        <div>
          <p className="owner">{formatLongDate(rec.created_at)}</p>
          <Title className="outfit-title">{title}</Title>
        </div>
        {(p.score !== null || p.matchRate !== null) && (
          <p className="score">
            {p.matchRate !== null && <span>マッチ度 {p.matchRate}%</span>}
            {p.score !== null && (
              <span>
                <b>{p.score}</b>点
              </span>
            )}
          </p>
        )}
      </header>
      <p className="look-label">
        {today ? 'TODAY’S LOOK' : 'LOOK'}
        <span>AIおすすめ</span>
      </p>
      <Look parts={p.itemIds.map((id) => ({ id, role: p.roles.get(id) }))} />
      {(rec.reason || p.reason) && <p className="reason">{rec.reason || p.reason}</p>}
      {p.colorNote && <p className="hint">配色: {p.colorNote}</p>}
      <div className="choice-row">
        <button
          type="button"
          className="button button-outline"
          aria-pressed={rec.accepted === false}
          disabled={busy || offline !== null}
          onClick={() => decide(false)}
        >
          {rec.accepted === false && <CheckIcon />}
          見送り
        </button>
        <button
          type="button"
          className={rec.accepted === false ? 'button button-outline' : 'button button-accent'}
          aria-pressed={rec.accepted === true}
          disabled={busy || offline !== null}
          onClick={() => decide(true)}
        >
          {rec.accepted === true && <CheckIcon />}
          採用
        </button>
      </div>
    </article>
  )
}

/** 一覧は3列の小さな組み写真。選ぶとすぐ下に内容を開く */
function MyOutfits({ outfits }: { outfits: Outfit[] }) {
  const [openId, setOpenId] = useState<string | null>(null)
  const open = outfits.find((o) => o.id === openId)
  return (
    <>
      <ul className="my-outfits">
        {outfits.map((o) => (
          <li key={o.id}>
            <button
              type="button"
              aria-expanded={o.id === openId}
              onClick={() => setOpenId(o.id === openId ? null : o.id)}
            >
              <OutfitThumb outfit={o} />
              <span className="my-outfit-name">{o.name || '名前のないコーデ'}</span>
            </button>
          </li>
        ))}
      </ul>
      {open && <OutfitDetail outfit={open} />}
    </>
  )
}

function OutfitDetail({ outfit }: { outfit: Outfit }) {
  const { data, offline, logWear, deleteWear, deleteOutfit } = useStore()
  const { complete, own } = outfitWear(outfit, data.wearLogs, dateKey())
  const [confirming, setConfirming] = useState(false)
  const removal = useAction()
  const meta = [formatDate(outfit.created_at), outfit.scene, outfit.weather].filter(Boolean)
  return (
    <article className="outfit">
      <header className="closet-header">
        <div>
          <p className="owner">{meta.join(' / ')}</p>
          <h3 className="outfit-title">{outfit.name || '名前のないコーデ'}</h3>
        </div>
        {outfit.score !== null && (
          <p className="score">
            <span>
              <b>{outfit.score}</b>点
            </span>
          </p>
        )}
      </header>
      <OutfitLook outfit={outfit} />
      {outfit.reason && <p className="reason">{outfit.reason}</p>}
      {outfit.items.length > 0 && (
        <WearAction
          done={complete || own.length > 0}
          onWear={() =>
            logWear(
              outfit.items.map((i) => i.item_id),
              outfit.id,
            )
          }
          onUndo={own.length > 0 ? () => deleteWear(own) : null}
        />
      )}
      <div className="button-row">
        <button
          type="button"
          className="button button-outline"
          disabled={offline !== null}
          onClick={() => {
            removal.clear()
            setConfirming(true)
          }}
        >
          削除
        </button>
        <EditLink className="button button-outline" path={`/outfits/${outfit.id}/edit`}>
          編集
        </EditLink>
      </div>
      {confirming && (
        <ConfirmDialog
          title="このコーデを削除しますか？"
          body={`「${outfit.name || '名前のないコーデ'}」を削除します。服と、服ごとの着用記録は残ります。`}
          confirmLabel="削除する"
          busy={removal.busy}
          error={removal.error}
          onConfirm={() => removal.run(() => deleteOutfit(outfit.id))}
          onClose={() => setConfirming(false)}
        />
      )}
    </article>
  )
}
