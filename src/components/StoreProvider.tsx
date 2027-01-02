import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { errorMessage, isNetworkError } from '../lib/errors'
import { dateKey } from '../lib/format'
import { loadSnapshot, OFFLINE_MESSAGE, offlineRepo, saveSnapshot, type Offline } from '../lib/offline'
import { createRevision, needsReload, RETRY_EVERY_MS } from '../lib/refresh'
import type { AppData, Repo } from '../lib/types'
import { applyCounters, mergeLogs } from '../lib/wear'
import { StoreContext, useToast, type Store } from '../store'

type Props = {
  repo: Repo
  /** データを端末に残すときの持ち主。デモでは渡さず、何も残さない */
  userId?: string
  email: string | null
  onLogout?: () => void
  children: ReactNode
}

export function StoreProvider({ repo: onlineRepo, userId, email, onLogout, children }: Props) {
  const toast = useToast()
  // 圏外と分かっていれば、読み込みの失敗を待たずに、端末に残したデータを出す
  const [initial] = useState(() => (userId && !navigator.onLine ? loadSnapshot(userId) : null))
  const [data, setData] = useState<AppData | null>(initial?.data ?? null)
  const [offline, setOffline] = useState<Offline | null>(
    initial && { savedAt: initial.savedAt, disconnected: true },
  )
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [pendingFavorites] = useState(() => new Set<string>())
  const loadedAt = useRef<number | null>(initial?.savedAt ?? null)
  const [revision] = useState(createRevision)

  const isOffline = offline !== null
  const repo = useMemo(() => (isOffline ? offlineRepo(onlineRepo) : onlineRepo), [isOffline, onlineRepo])

  // 最新のデータを読み込めていない（オフライン表示かエラー画面）。つながりしだい読み直す
  const stuck = useRef(false)
  useEffect(() => {
    stuck.current = isOffline || error !== null
  }, [isOffline, error])

  useEffect(() => {
    let active = true
    let loading = false
    let retryNow = false

    const load = async () => {
      if (loading) return
      loading = true
      const before = revision.current()
      try {
        const fresh = await onlineRepo.load()
        // 待っている間に保存などがあれば、それより古いかもしれないので捨てる
        if (active && revision.current() === before && pendingFavorites.size === 0) {
          loadedAt.current = Date.now()
          setData(fresh)
          setOffline(null)
          setError(null)
        }
        retryNow = false
      } catch (e) {
        if (active) fail(e)
      } finally {
        loading = false
      }
      if (active && retryNow) {
        retryNow = false
        void load()
      }
    }

    const fail = (e: unknown) => {
      const disconnected = isNetworkError(e)
      if (loadedAt.current !== null) {
        // 今の表示のまま使える。つながらないときだけ、見るだけにする
        const savedAt = loadedAt.current
        setOffline((o) => (o || disconnected ? { savedAt, disconnected } : null))
        return
      }
      const snapshot = userId ? loadSnapshot(userId) : null
      if (!snapshot) {
        setError(errorMessage(e))
        return
      }
      loadedAt.current = snapshot.savedAt
      setData(snapshot.data)
      setOffline({ savedAt: snapshot.savedAt, disconnected })
    }

    // 画面に戻ったとき、時間がたっていれば読み直す。ほかの端末での変更を取り込むため
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      if (stuck.current || needsReload(loadedAt.current)) void load()
    }
    const onOnline = () => {
      if (!stuck.current) return
      retryNow = loading // 圏外のうちに始めた読み込みは失敗しうるので、そのときはすぐ試し直す
      void load()
    }
    const onOffline = () => {
      const savedAt = loadedAt.current
      if (userId && savedAt !== null) setOffline({ savedAt, disconnected: true })
    }
    const timer = window.setInterval(() => {
      if (stuck.current && document.visibilityState === 'visible') void load()
    }, RETRY_EVERY_MS)

    void load()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [onlineRepo, userId, attempt, pendingFavorites, revision])

  // 読み込みのほか、保存や削除のあとの内容も残す
  useEffect(() => {
    if (!userId || !data || isOffline || loadedAt.current === null) return
    saveSnapshot(userId, data, loadedAt.current)
  }, [userId, data, isOffline])

  const update = useCallback((fn: (d: AppData) => AppData) => {
    revision.bump()
    setData((d) => d && fn(d))
  }, [revision])

  const store = useMemo<Store | null>(() => {
    if (!data) return null

    const setFavorite = (id: string, favorite: boolean) =>
      update((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, favorite } : i)) }))

    const saveItemQuietly: Store['saveItemQuietly'] = async (input) => {
      const saved = await repo.saveItem(input)
      const { item } = saved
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
      return saved
    }

    return {
      repo,
      data,
      email,
      offline,

      // オフライン表示中は repo が理由を付けて失敗するので、ほかの操作は画面を書き換える前に止まる
      async toggleFavorite(item) {
        if (offline) return toast(OFFLINE_MESSAGE)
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

      saveItemQuietly,
      async saveItem(input, note = '') {
        const { item, warning } = await saveItemQuietly(input)
        // トーストは1つしか出せず、続けて出すと前のものが消えるので、まとめて知らせる
        toast(`${warning ?? '保存しました。'}${note}`)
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
  }, [data, email, offline, pendingFavorites, repo, toast, update])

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
