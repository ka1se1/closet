import type { Database } from './database.types'

// image_path は 0002 マイグレーションで追加される列。生成型を再生成した後も
// そのまま成り立つよう、生成型への交差として補っている。
type Gen = Database['public']['Tables']
type GenItems = Gen['closet_items']
type ImagePath = { image_path: string | null }

export type AppDatabase = Omit<Database, 'public'> & {
  public: Omit<Database['public'], 'Tables'> & {
    Tables: Omit<Gen, 'closet_items'> & {
      closet_items: Omit<GenItems, 'Row' | 'Insert' | 'Update'> & {
        Row: GenItems['Row'] & ImagePath
        Insert: GenItems['Insert'] & Partial<ImagePath>
        Update: GenItems['Update'] & Partial<ImagePath>
      }
    }
  }
}

type ItemRow = AppDatabase['public']['Tables']['closet_items']['Row']

export type ClosetItem = Omit<ItemRow, 'embedding' | 'rating' | 'resale_estimate'> & {
  brand_name: string | null
  tags: string[]
}

/** フォームで編集する列（写真とブランドは保存時に解決する） */
export type ItemFields = Pick<
  ItemRow,
  | 'name'
  | 'category'
  | 'colors'
  | 'season'
  | 'size'
  | 'pattern'
  | 'material'
  | 'formality'
  | 'temp_min'
  | 'temp_max'
  | 'purchase_price'
  | 'purchase_date'
  | 'purchase_place'
  | 'original_url'
  | 'image_url'
>

export type SaveItemInput = {
  id: string
  /** 編集時は元のアイテム。新規なら null */
  previous: ClosetItem | null
  fields: ItemFields
  brandName: string
  /** 新しい写真。null なら写真は変更しない */
  photo: File | null
  /** 保存済みの写真を外す */
  removePhoto: boolean
}

export type Brand = Gen['brands']['Row']
export type Outfit = Gen['outfits']['Row'] & {
  items: { item_id: string; role: string | null }[]
}
export type Recommendation = Gen['ai_recommendations']['Row']
export type Profile = Omit<Gen['profiles']['Row'], 'created_at' | 'style_prefs'>
export type Subscription = Gen['subscriptions']['Row']

export type AppData = {
  items: ClosetItem[]
  brands: Brand[]
  outfits: Outfit[]
  recommendations: Recommendation[]
  profile: Profile
  subscription: Subscription | null
}

export type Result = { warning?: string }

export interface Repo {
  readonly demo: boolean
  load(): Promise<AppData>
  setFavorite(id: string, favorite: boolean): Promise<void>
  saveItem(input: SaveItemInput): Promise<Result & { item: ClosetItem }>
  deleteItem(item: ClosetItem): Promise<Result>
  setAccepted(id: string, accepted: boolean): Promise<void>
  saveProfile(profile: Profile): Promise<void>
  imageUrl(item: ClosetItem): string | null
}
