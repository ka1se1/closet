import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { errorMessage } from '../lib/errors'
import type { AppData, Repo } from '../lib/types'
import { StoreContext, useToast, type Store } from '../store'

type Props = { repo: Repo; email: string | null; onLogout?: () => void; children: ReactNode }

export function StoreProvider({ repo, email, onLogout, children }: Props) {
  const toast = useToast()
  const [data, setData] = useState<AppData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [pendingFavorites] = useState(() => new Set<string>())

  useEffect(() => {
    let active = true
    repo.load().then(
      (d) => active && setData(d),
      (e) => active && setError(errorMessage(e)),
    )
    return () => {
      active = false
    }
  }, [repo, attempt])

  const update = useCallback((fn: (d: AppData) => AppData) => {
    setData((d) => d && fn(d))
  }, [])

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
        update((d) => ({ ...d, items: d.items.filter((i) => i.id !== item.id) }))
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
