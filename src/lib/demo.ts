import { DemoError } from './errors'
import type { AppData, ClosetItem, Outfit, Repo } from './types'

// アイテム名・カテゴリ・色はデザインモックに合わせた実物の名前。
// 着用回数・最終着用日・価格・スコアなどの数値は、モック用の仮の値。

const USER = 'demo'

function item(
  id: string,
  name: string,
  category: string,
  colors: string[],
  wear_count: number,
  extra: Partial<ClosetItem> = {},
): ClosetItem {
  return {
    id,
    user_id: USER,
    name,
    category,
    colors,
    wear_count,
    brand_id: null,
    brand_name: null,
    tags: [],
    pattern: null,
    material: null,
    season: [],
    size: null,
    formality: null,
    temp_min: null,
    temp_max: null,
    image_url: null,
    image_path: null,
    original_url: null,
    purchase_price: null,
    purchase_date: null,
    purchase_place: null,
    last_worn_at: null,
    favorite: false,
    created_at: '2026-12-01T00:00:00Z',
    ...extra,
  }
}

const SHIRT = 'demo-1'
const SAMBA = 'demo-2'
const COAT = 'demo-3'
const PANTS = 'demo-4'
const PSG = 'demo-5'
const BRAZIL = 'demo-6'
const WHITE_SNEAKERS = 'demo-7'

const items: ClosetItem[] = [
  item(SHIRT, '白オックスフォードシャツ', 'tops', ['白'], 1, { favorite: true }),
  item(SAMBA, 'サンバOG', 'shoes', ['グレー'], 12, {
    favorite: true,
    brand_id: 'demo-brand-1',
    brand_name: 'adidas',
    season: ['spring', 'summer', 'autumn', 'winter'],
    last_worn_at: '2026-12-30',
    purchase_price: 15400,
  }),
  item(COAT, 'グレーウールコート', 'outer', ['グレー'], 4, {
    material: 'ウール',
    season: ['winter'],
    last_worn_at: '2026-12-28',
  }),
  item(PANTS, 'ネイビーテーパードパンツ', 'bottoms', ['ネイビー'], 6, { last_worn_at: '2026-12-31' }),
  item(PSG, 'PSG ジョーダン アンセムジャケット', 'outer', ['黒', '白'], 5, {
    last_worn_at: '2026-12-27',
  }),
  item(BRAZIL, 'ブラジル代表2026 ユニフォーム', 'tops', ['黄色'], 3, { last_worn_at: '2026-12-26' }),
  item(WHITE_SNEAKERS, '白レザースニーカー', 'shoes', ['白'], 2, { material: 'レザー' }),
  item('demo-8', 'カルバンクライン ボンバージャケット', 'outer', ['黒', '白'], 1),
  item('demo-9', '袴', 'tops', ['黒'], 0),
]

const outfit = (id: string, name: string, itemIds: string[]): Outfit => ({
  id,
  user_id: USER,
  name,
  scene: null,
  weather: null,
  ai_generated: false,
  score: null,
  reason: null,
  created_at: '2026-12-20T03:00:00Z',
  items: itemIds.map((item_id) => ({ item_id, role: null })),
})

const data: AppData = {
  items,
  brands: [{ id: 'demo-brand-1', name: 'adidas' }],
  outfits: [
    outfit('demo-outfit-1', '観戦の日', [BRAZIL, PANTS, SAMBA]),
    outfit('demo-outfit-2', '街歩き', [PSG, PANTS, WHITE_SNEAKERS]),
    outfit('demo-outfit-3', '冬のきれいめ', [COAT, SHIRT, SAMBA]),
  ],
  recommendations: [
    {
      id: 'demo-rec-1',
      user_id: USER,
      type: 'today',
      accepted: null,
      created_at: '2027-01-01T03:00:00Z',
      reason:
        '8℃の晴れなので、ウールコートを主役に。インナーと足元を白でそろえて、冬の重さを抜きました。白シャツはまだ着用1回。出番を増やすチャンスです。',
      payload: {
        item_ids: [COAT, SHIRT, PANTS, WHITE_SNEAKERS],
        roles: {
          [`#${COAT}`]: 'outer',
          [`#${SHIRT}`]: 'top',
          [`#${PANTS}`]: 'bottom',
          [`#${WHITE_SNEAKERS}`]: 'shoes',
        },
        score: 92,
        match_rate: 0.9,
        color_note: 'グレー × 白 × ネイビー',
      },
    },
    {
      id: 'demo-rec-2',
      user_id: USER,
      type: 'trip',
      accepted: true,
      created_at: '2026-12-27T03:00:00Z',
      reason: 'たくさん歩く日のために、履き慣れたサンバを軸にした動きやすい組み合わせです。',
      payload: {
        item_ids: [PSG, BRAZIL, PANTS, SAMBA],
        score: 84,
        match_rate: 0.8,
        color_note: '黒 × 黄色 × ネイビー',
      },
    },
  ],
  profile: {
    user_id: USER,
    display_name: 'かいとーがらし',
    gender: null,
    height_cm: null,
    weight_kg: null,
    skeleton_type: null,
    personal_color: null,
  },
  subscription: { user_id: USER, plan: 'free', status: 'active', renews_at: null },
}

const deny = async (): Promise<never> => {
  throw new DemoError()
}

export const demoRepo: Repo = {
  demo: true,
  load: async () => data,
  setFavorite: deny,
  saveItem: deny,
  deleteItem: deny,
  setAccepted: deny,
  saveProfile: deny,
  imageUrl: () => null,
}
