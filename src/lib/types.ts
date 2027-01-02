import type { Database } from './database.types'
import type { FoundProducts } from './products'
import type { AiTag, RecognitionResult } from './recognize'

// image_path は 0002、wear_logs.item_id は 0003 マイグレーションで追加される列。
// 生成型を再生成した後もそのまま成り立つよう、生成型への交差として補っている。
type Gen = Database['public']['Tables']
type GenItems = Gen['closet_items']
type ImagePath = { image_path: string | null }
type GenLogs = Gen['wear_logs']
type LogItem = { item_id: string | null }

export type AppDatabase = Omit<Database, 'public'> & {
  public: Omit<Database['public'], 'Tables'> & {
    Tables: Omit<Gen, 'closet_items' | 'wear_logs'> & {
      closet_items: Omit<GenItems, 'Row' | 'Insert' | 'Update'> & {
        Row: GenItems['Row'] & ImagePath
        Insert: GenItems['Insert'] & Partial<ImagePath>
        Update: GenItems['Update'] & Partial<ImagePath>
      }
      wear_logs: Omit<GenLogs, 'Row' | 'Insert' | 'Update'> & {
        Row: GenLogs['Row'] & LogItem
        Insert: GenLogs['Insert'] & Partial<LogItem>
        Update: GenLogs['Update'] & Partial<LogItem>
      }
    }
  }
}

type ItemRow = AppDatabase['public']['Tables']['closet_items']['Row']

export type ClosetItem = Omit<ItemRow, 'embedding' | 'rating'> & {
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
  /**
   * 新しくメインにするサイトの画像のURL。Storage に取り込み、保存済みの写真と置き換える。
   * 取り込めなければ警告を返し、image_url の画像が直接表示される形で保存する。
   * ただし、保存済みの自分の写真があれば、写真を残すため保存せずにエラーにする
   */
  siteImage: string | null
  /** 保存済みの画像を外す */
  removePhoto: boolean
  /** AIが付けたタグ。渡すと以前のAIタグと入れ替える。省略すればタグは変えない */
  aiTags?: AiTag[]
}

export type Brand = Gen['brands']['Row']
export type Outfit = Gen['outfits']['Row'] & {
  items: { item_id: string; role: string | null }[]
}
/** 1行 = ある日に、ある服を1回着た。item_id が null なのは 0003 以前の記録 */
export type WearLog = Pick<
  AppDatabase['public']['Tables']['wear_logs']['Row'],
  'id' | 'worn_on' | 'item_id' | 'outfit_id' | 'created_at'
>
/** 記録・取り消しのあとの、服ごとの最新の値 */
export type WearCounter = Pick<ClosetItem, 'id' | 'wear_count' | 'last_worn_at'>

export type LogWearInput = { itemIds: string[]; outfitId: string | null; wornOn: string }
export type LogWearResult = Result & {
  /** 新しく記録した数。その日に記録済みの服は含まない */
  added: number
  /** 対象の服の、その日の記録（以前からあるものも含む） */
  logs: WearLog[]
  counters: WearCounter[]
}

export type SaveOutfitInput = {
  id: string
  /** 編集時は元のコーデ。新規なら null */
  previous: Outfit | null
  name: string | null
  scene: string | null
  weather: string | null
  reason: string | null
  score: number | null
  items: Outfit['items']
}

/** Edge Function import-url が返す、商品ページから読み取った内容 */
export type ImportedProduct = {
  url: string
  name: string | null
  brand: string | null
  image_url: string | null
  site_name: string | null
}

export type Recommendation = Gen['ai_recommendations']['Row']
export type Profile = Omit<Gen['profiles']['Row'], 'created_at' | 'style_prefs'>

/** 画像の表示に必要な列。自分の服にも、共有された服にも使う */
export type ItemLook = Pick<ClosetItem, 'name' | 'category' | 'colors' | 'image_url' | 'image_path'>

/** 0005 のビューで見える列だけ。ブランドや素材などは、もともと届かない */
export type SharedItem = ItemLook &
  Pick<
    ClosetItem,
    'id' | 'season' | 'size' | 'favorite' | 'wear_count' | 'last_worn_at' | 'created_at'
  >
export type SharedOutfit = Pick<Outfit, 'id' | 'name' | 'scene' | 'created_at' | 'items'>
export type SharedWearLog = WearLog & { weather: string | null; temp: number | null }

export type Partner = {
  /** 解除するときに消す friend_links の行 */
  link_id: string
  user_id: string
  display_name: string | null
  accepted_at: string | null
}
export type Invite = { id: string; code: string; expires_at: string }
export type Sharing = {
  partners: Partner[]
  /** 自分が作った、まだ承認されていない招待（期限切れを含む） */
  invites: Invite[]
}
export type PartnerCloset = {
  partner: Partner
  items: SharedItem[]
  outfits: SharedOutfit[]
  /** 新しい順に SHARED_LOG_LIMIT 件まで */
  wearLogs: SharedWearLog[]
}

export type AppData = {
  items: ClosetItem[]
  brands: Brand[]
  outfits: Outfit[]
  recommendations: Recommendation[]
  /** 新しい順。多い場合は直近の WEAR_LOG_LIMIT 件だけ */
  wearLogs: WearLog[]
  profile: Profile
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
  logWear(input: LogWearInput): Promise<LogWearResult>
  deleteWear(logs: WearLog[]): Promise<Result & { counters: WearCounter[] }>
  saveOutfit(input: SaveOutfitInput): Promise<Outfit>
  deleteOutfit(id: string): Promise<void>
  importUrl(url: string): Promise<ImportedProduct>
  /** サイトの画像を取得する。CORS に阻まれないよう、Edge Function を通す */
  fetchSiteImage(url: string): Promise<File>
  /** Storage に保存済みの画像を取得する */
  fetchStoredImage(path: string): Promise<File>
  /** 未保存の写真をGoogleレンズに渡せるよう一時保存し、公開URLを返す。古い一時ファイルも片付ける */
  uploadLensPhoto(photo: File): Promise<string>
  /**
   * 写真から服の特徴を読み取る。1日の回数を1回分使う。デモでは写真を使わず、見本を返す。
   * quality を high にすると、精度の高いモデルを先に使う。hint は本人が入れたブランドやモデル名で、
   * 写真と合うときだけ判定に使われる
   */
  recognizeItem(
    photo: File,
    options?: { quality?: 'high' | 'normal'; hint?: string },
  ): Promise<RecognitionResult>
  /**
   * 認識結果から商品ページの候補を探し、元の写真に似ている順に並べる。1日の回数を1回分使う。
   * hint があれば、検索語に最優先で使う。デモでは見本を返す
   */
  findProducts(
    result: RecognitionResult,
    photo: File,
    options?: { hint?: string },
  ): Promise<FoundProducts>
  /** 共有は別の画面でだけ使うので、load には含めない（0005 の適用前でもアプリは開く） */
  loadSharing(): Promise<Sharing>
  createInvite(): Promise<Invite>
  acceptInvite(code: string): Promise<{ partnerId: string }>
  /** 招待の取り消しと、共有の解除。相手が先に消していても成功とする */
  deleteLink(id: string): Promise<void>
  /** 共有されていない（解除された）なら null */
  loadPartner(userId: string): Promise<PartnerCloset | null>
  imageUrl(item: Pick<ItemLook, 'image_url' | 'image_path'>): string | null
}

export const WEAR_LOG_LIMIT = 1000
export const SHARED_LOG_LIMIT = 200
