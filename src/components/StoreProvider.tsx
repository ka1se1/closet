import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { errorMessage } from '../lib/errors'
import { dateKey } from '../lib/format'
import { createRevision, needsReload } from '../lib/refresh'
import type { AppData, Repo } from '../lib/types'
import { applyCounters, mergeLogs } from '../lib/wear'
import { StoreContext, useToast, type Store } from '../store'

type Props = { repo: Repo; email: string | null; onLogout?: () => void; children: ReactNode }

export function StoreProvider({ repo, email, onLogout, children }: Props) {
  const toast = useToast()
  const [data, setData] = useState<AppData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [pendingFavorites] = useState(() => new Set<string>())
  const loadedAt = useRef<number | null>(null)
  const [revision] = useState(createRevision)

  useEffect(() => {
    let active = true
    repo.load().then(
      (d) => {
        if (!active) return
        loadedAt.current = Date.now()
        setData(d)
      },
      (e) => active && setError(errorMessage(e)),
    )
    return () => {
      active = false
    }
  }, [repo, attempt])

  // 画面に戻ったとき、時間がたっていれば読み直す。ほかの端末での変更を取り込むため
  useEffect(() => {
    let active = true
    let loading = false
    const refresh = async () => {
      if (document.visibilityState !== 'visible' || loading || !needsReload(loadedAt.current)) return
      loading = true
      const before = revision.current()
      try {
        const fresh = await repo.load()
        // 待っている間に保存などがあれば、それより古いかもしれないので捨てる
        if (active && revision.current() === before && pendingFavorites.size === 0) {
          loadedAt.current = Date.now()
          setData(fresh)
        }
      } catch {
        // 今の表示のまま使える。次に戻ってきたときにまた試す
      } finally {
        loading = false
      }
    }
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [repo, pendingFavorites, revision])

  const update = useCallback((fn: (d: AppData) => AppData) => {
    revision.bump()
    setData((d) => d && fn(d))
  }, [revision])

  const store = useMemo<Store | null>(() => {
    if (!data) return null

    const setFavorite = (id: string, favorite: boolean) =>
      update((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, favorite } : i)) }))

    return {
      repo,
      data,
      email,

      async toggleFavorite(item) {
        // 連打で応答順が入れ替わらないよう、同じアイテムは1件ずつ送る
        if (pendingFavorites.has(item.id)) return
        pendingFavorites.add(item.id)
        const before = item.favorite ?? false
        setFavorite(item.id, !before)
        try {
          await repo.setFavorite(item.id, !before)
        } catch (e) {
          setFavorite(item.id, before)
          toast(errorMessage(e))
        } finally {
          pendingFavorites.delete(item.id)
          update((d) => d) // 途中で始まった読み直しに、古い値で戻されないようにする
        }
      },

      async saveItem(input) {
        const { item, warning } = await repo.saveItem(input)
        update((d) => {
          const isNewBrand = item.brand_id && !d.brands.some((b) => b.id === item.brand_id)
          return {
            ...d,
            brands: isNewBrand
              ? [...d.brands, { id: item.brand_id!, name: item.brand_name ?? '' }]
              : d.brands,
            items: d.items.some((i) => i.id === item.id)
              ? d.items.map((i) => (i.id === item.id ? item : i))
              : [item, ...d.items],
          }
        })
        toast(warning ?? '保存しました。')
        return item
      },

      async deleteItem(item) {
        const { warning } = await repo.deleteItem(item)
        // DB では outfit_items と wear_logs も一緒に消えるので、画面の側もそろえる
        update((d) => ({
          ...d,
          items: d.items.filter((i) => i.id !== item.id),
          outfits: d.outfits.map((o) => ({
            ...o,
            items: o.items.filter((i) => i.item_id !== item.id),
          })),
          wearLogs: d.wearLogs.filter((l) => l.item_id !== item.id),
        }))
        toast(warning ?? '削除しました。')
      },

      async setAccepted(id, accepted) {
        await repo.setAccepted(id, accepted)
        update((d) => ({
          ...d,
          recommendations: d.recommendations.map((r) => (r.id === id ? { ...r, accepted } : r)),
        }))
      },

      async saveProfile(profile) {
        await repo.saveProfile(profile)
        update((d) => ({ ...d, profile }))
        toast('保存しました。')
      },

      async logWear(itemIds, outfitId) {
        const { added, logs, counters, warning } = await repo.logWear({
          itemIds,
          outfitId: outfitId ?? null,
          wornOn: dateKey(),
        })
        update((d) => ({
          ...d,
          items: applyCounters(d.items, counters),
          wearLogs: mergeLogs(d.wearLogs, logs),
        }))
        const skipped = new Set(itemIds).size - added
        if (warning) toast(warning)
        else if (added === 0) toast('今日の分は、すでに記録されています。')
        else if (skipped > 0) toast(`${added}点を記録しました（${skipped}点は今日すでに記録済み）。`)
        else toast('今日の着用を記録しました。')
      },

      async deleteWear(logs) {
        const { counters, warning } = await repo.deleteWear(logs)
        const ids = new Set(logs.map((l) => l.id))
        update((d) => ({
          ...d,
          items: applyCounters(d.items, counters),
          wearLogs: d.wearLogs.filter((l) => !ids.has(l.id)),
        }))
        toast(warning ?? '着用の記録を取り消しました。')
      },

      async saveOutfit(input) {
        const outfit = await repo.saveOutfit(input)
        update((d) => ({
          ...d,
          outfits: d.outfits.some((o) => o.id === outfit.id)
            ? d.outfits.map((o) => (o.id === outfit.id ? outfit : o))
            : [outfit, ...d.outfits],
        }))
        toast('コーデを保存しました。')
        return outfit
      },

      async deleteOutfit(id) {
        await repo.deleteOutfit(id)
        // 着用の記録は服ごとに残る（コーデとのつながりだけが外れる）
        update((d) => ({
          ...d,
          outfits: d.outfits.filter((o) => o.id !== id),
          wearLogs: d.wearLogs.map((l) => (l.outfit_id === id ? { ...l, outfit_id: null } : l)),
        }))
        toast('コーデを削除しました。')
      },
    }
  }, [data, email, pendingFavorites, repo, toast, update])

  if (store) return <StoreContext value={store}>{children}</StoreContext>

  if (error) {
    return (
      <main className="center-screen">
        <p className="form-error" role="alert">
          {error}
        </p>
        <button
          className="button"
          onClick={() => {
            setError(null)
            setAttempt((n) => n + 1)
          }}
        >
          もう一度読み込む
        </button>
        {onLogout && (
          <button className="button button-quiet" onClick={onLogout}>
            ログアウト
          </button>
        )}
      </main>
    )
  }
  return <Loading />
}

export function Loading() {
  return (
    <main className="center-screen" role="status">
      <p className="wordmark">CLOSET</p>
      <p className="muted">読み込んでいます…</p>
    </main>
  )
}
