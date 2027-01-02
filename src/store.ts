import { createContext, useContext } from 'react'
import type { Offline } from './lib/offline'
import { href } from './lib/router'
import type {
  AppData,
  ClosetItem,
  Outfit,
  Profile,
  Repo,
  Result,
  SaveItemInput,
  SaveOutfitInput,
  WearLog,
} from './lib/types'

export type Store = {
  /** オフライン表示中は、変更や通信の操作がすべて失敗するものに替わる */
  repo: Repo
  data: AppData
  email: string | null
  /** 端末に残したデータを、見るだけで表示しているとき。通常は null */
  offline: Offline | null
  /** 失敗時は元に戻し、トーストで知らせる */
  toggleFavorite(item: ClosetItem): Promise<void>
  /** 以下は失敗すると例外を投げる。表示は呼び出し側で行う */
  /** note は、保存はできたが別に知らせたいこと。「保存しました。」と1つのトーストにまとめる */
  saveItem(input: SaveItemInput, note?: string): Promise<ClosetItem>
  /** トーストを出さない saveItem。結果の知らせ方を呼び出し側で決める */
  saveItemQuietly(input: SaveItemInput): Promise<Result & { item: ClosetItem }>
  deleteItem(item: ClosetItem): Promise<void>
  setAccepted(id: string, accepted: boolean): Promise<void>
  saveProfile(profile: Profile): Promise<void>
  /** 今日着たものとして記録する */
  logWear(itemIds: string[], outfitId?: string): Promise<void>
  deleteWear(logs: WearLog[]): Promise<void>
  saveOutfit(input: SaveOutfitInput): Promise<Outfit>
  deleteOutfit(id: string): Promise<void>
}

export const StoreContext = createContext<Store | null>(null)
export const ToastContext = createContext<(message: string) => void>(() => {})

export function useStore(): Store {
  const store = useContext(StoreContext)
  if (!store) throw new Error('StoreContext がありません')
  return store
}

export const useToast = () => useContext(ToastContext)

/** デモ中は #/demo 配下のリンクを作る */
export function useHref() {
  const { demo } = useStore().repo
  return (path: string) => href(demo, path)
}
