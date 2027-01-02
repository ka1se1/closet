import { DemoError } from './errors'
import { newInviteCode } from './sharing'
import type {
  AppData,
  ClosetItem,
  Invite,
  Outfit,
  PartnerCloset,
  Repo,
  SharedItem,
  WearLog,
} from './types'
import { mergeLogs, recount, type WearBase } from './wear'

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

// 編集画面で2つの画像候補が並ぶ様子を見せるための見本。外部のサイトには取りに行かない
const SAMPLE_SITE_IMAGE = new URL(
  `${import.meta.env.BASE_URL}demo-site-image.svg`,
  globalThis.location?.origin ?? 'https://ka1se1.github.io',
).href

// 商品候補の見本。店もページも架空で、.example は実在しないことが保証されたドメイン
const sampleProducts = [
  {
    url: 'https://shop-a.example/products/samba-og-grey',
    name: 'サンバ OG グレー（見本）',
    brand: 'adidas',
    image_url: SAMPLE_SITE_IMAGE,
    price: 15400,
    currency: 'JPY',
    site_name: '見本ストアA',
  },
  {
    url: 'https://shop-b.example/products/samba-og-suede',
    name: 'サンバ OG スエード（見本）',
    brand: 'adidas',
    image_url: SAMPLE_SITE_IMAGE,
    price: 14300,
    currency: 'JPY',
    site_name: '見本ストアB',
  },
]

const items: ClosetItem[] = [
  item(SHIRT, '白オックスフォードシャツ', 'tops', ['白'], 1, {
    favorite: true,
    season: ['spring', 'autumn', 'winter'],
    formality: 3,
    purchase_price: 7900,
    created_at: '2026-06-01T00:00:00Z',
  }),
  item(SAMBA, 'サンバOG', 'shoes', ['グレー'], 12, {
    favorite: true,
    brand_id: 'demo-brand-1',
    brand_name: 'adidas',
    season: ['spring', 'summer', 'autumn', 'winter'],
    formality: 2,
    last_worn_at: '2026-12-30',
    purchase_price: 15400,
    image_path: 'demo/samba.jpg', // 実体はない。デモではシルエットを表示する
    image_url: SAMPLE_SITE_IMAGE,
  }),
  item(COAT, 'グレーウールコート', 'outer', ['グレー'], 4, {
    material: 'ウール',
    season: ['winter'],
    formality: 4,
    last_worn_at: '2026-12-28',
    purchase_price: 32000,
  }),
  item(PANTS, 'ネイビーテーパードパンツ', 'bottoms', ['ネイビー'], 6, {
    formality: 3,
    last_worn_at: '2026-12-31',
    purchase_price: 5990,
  }),
  item(PSG, 'PSG ジョーダン アンセムジャケット', 'outer', ['黒', '白'], 5, {
    last_worn_at: '2026-12-27',
  }),
  item(BRAZIL, 'ブラジル代表2026 ユニフォーム', 'tops', ['黄色'], 3, { last_worn_at: '2026-12-26' }),
  item(WHITE_SNEAKERS, '白レザースニーカー', 'shoes', ['白'], 2, {
    material: 'レザー',
    formality: 3,
    last_worn_at: '2026-08-20',
    purchase_price: 9800,
    created_at: '2026-04-10T00:00:00Z',
  }),
  item('demo-8', 'カルバンクライン ボンバージャケット', 'outer', ['黒', '白'], 1, {
    last_worn_at: '2026-10-05',
  }),
  item('demo-9', '袴', 'tops', ['黒'], 0, { created_at: '2026-05-01T00:00:00Z' }),
]

const wear = (id: string, worn_on: string, item_id: string | null, outfit_id: string | null = null): WearLog => ({
  id: `demo-log-${id}`,
  worn_on,
  item_id,
  outfit_id,
  created_at: `${worn_on}T00:00:00Z`,
})

// 着用回数のうち、直近の一部だけを記録として持たせる
const wearLogs: WearLog[] = [
  wear('1', '2026-12-31', PANTS),
  wear('2', '2026-12-30', SAMBA),
  wear('3', '2026-12-28', COAT),
  wear('4', '2026-12-26', BRAZIL, 'demo-outfit-1'),
  wear('5', '2026-12-26', PANTS, 'demo-outfit-1'),
  wear('6', '2026-12-26', SAMBA, 'demo-outfit-1'),
  wear('7', '2026-07-14', null),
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

const initial: AppData = {
  items,
  wearLogs,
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
}

// 共有のデモ。服も人も架空で、実在の利用者のデータは使わない
const sharedItem = (
  id: string,
  name: string,
  category: string,
  colors: string[],
  wear_count: number,
  extra: Partial<SharedItem> = {},
): SharedItem => ({
  id: `demo-partner-${id}`,
  name,
  category,
  colors,
  wear_count,
  season: [],
  size: null,
  favorite: false,
  last_worn_at: null,
  image_url: null,
  image_path: null,
  created_at: '2026-11-01T00:00:00Z',
  ...extra,
})
const sharedWear = (id: string, worn_on: string, item: string, outfit: string | null = null) => ({
  ...wear(`partner-${id}`, worn_on, `demo-partner-${item}`, outfit),
  weather: null,
  temp: null,
})

const partnerCloset: PartnerCloset = {
  partner: {
    link_id: 'demo-link-1',
    user_id: 'demo-partner',
    display_name: 'サンプルパートナー',
    accepted_at: '2026-12-15T03:00:00Z',
  },
  items: [
    sharedItem('1', 'キャメルチェスターコート', 'outer', ['キャメル'], 7, {
      favorite: true, season: ['winter'], size: 'M', last_worn_at: '2026-12-31',
    }),
    sharedItem('2', 'アイボリーニット', 'tops', ['白'], 9, {
      season: ['autumn', 'winter'], size: 'M', last_worn_at: '2026-12-31',
    }),
    sharedItem('3', 'ボルドーカーディガン', 'tops', ['赤'], 3, { size: 'F', last_worn_at: '2026-12-24' }),
    sharedItem('4', 'ストレートデニム', 'bottoms', ['ネイビー'], 14, {
      favorite: true, size: '26', last_worn_at: '2026-12-31',
    }),
    sharedItem('5', '黒ローファー', 'shoes', ['黒'], 11, { size: '23.5', last_worn_at: '2026-12-31' }),
  ],
  outfits: [
    {
      id: 'demo-partner-outfit-1',
      name: '年末のおでかけ',
      scene: 'おでかけ',
      created_at: '2026-12-30T03:00:00Z',
      items: ['1', '2', '4', '5'].map((i) => ({ item_id: `demo-partner-${i}`, role: null })),
    },
  ],
  wearLogs: [
    ...['1', '2', '4', '5'].map((i) => sharedWear(i, '2026-12-31', i, 'demo-partner-outfit-1')),
    sharedWear('6', '2026-12-24', '3'),
  ],
}

const deny = async (): Promise<never> => {
  throw new DemoError()
}

/**
 * 着用記録・コーデ・共有だけは、画面を閉じるまでの間メモリ上で試せる。
 * それ以外の書き込みは案内を出して断る。
 */
export function createDemoRepo(): Repo {
  let logs = initial.wearLogs
  let outfits = initial.outfits
  let serial = 0
  let sharing = true
  let invites: Invite[] = []
  // DB の wear_count_base / last_worn_base にあたる値
  const bases = new Map(
    initial.items.map((i): [string, WearBase] => {
      const logged = initial.wearLogs.filter((l) => l.item_id === i.id).length
      return [i.id, { count: (i.wear_count ?? 0) - logged, last: logged ? null : i.last_worn_at }]
    }),
  )
  const count = (ids: string[]) =>
    ids.flatMap((id) => {
      const base = bases.get(id)
      return base ? [recount(id, base, logs)] : []
    })

  return {
    demo: true,
    load: async () => ({
      ...initial,
      items: initial.items.map((i) => ({ ...i, ...count([i.id])[0] })),
      outfits,
      wearLogs: logs,
    }),
    setFavorite: deny,
    saveItem: deny,
    deleteItem: deny,
    setAccepted: deny,
    saveProfile: deny,

    async logWear({ itemIds, outfitId, wornOn }) {
      const ids = [...new Set(itemIds)]
      const ofDay = () =>
        logs.filter((l) => l.worn_on === wornOn && l.item_id && ids.includes(l.item_id))
      const done = new Set(ofDay().map((l) => l.item_id))
      const added = ids
        .filter((id) => !done.has(id))
        .map((item_id): WearLog => ({
          id: `demo-new-${++serial}`,
          worn_on: wornOn,
          item_id,
          outfit_id: outfitId,
          created_at: new Date().toISOString(),
        }))
      logs = mergeLogs(logs, added)
      return { added: added.length, logs: ofDay(), counters: count(ids) }
    },
    async deleteWear(removed) {
      const ids = new Set(removed.map((l) => l.id))
      logs = logs.filter((l) => !ids.has(l.id))
      return { counters: count(removed.flatMap((l) => l.item_id ?? [])) }
    },
    async saveOutfit({ previous, ...fields }) {
      const saved: Outfit = {
        ...(previous ?? {
          user_id: USER,
          ai_generated: false,
          created_at: new Date().toISOString(),
        }),
        ...fields,
      }
      outfits = previous
        ? outfits.map((o) => (o.id === saved.id ? saved : o))
        : [saved, ...outfits]
      return saved
    },
    async deleteOutfit(id) {
      outfits = outfits.filter((o) => o.id !== id)
      logs = logs.map((l) => (l.outfit_id === id ? { ...l, outfit_id: null } : l))
    },
    // 見本の候補だけは、用意した内容を返す。通信はしない
    importUrl: async (url) => {
      const product = sampleProducts.find((p) => p.url === url)
      if (!product) throw new DemoError('デモでは商品ページを読み取れません。')
      return product
    },
    // 検索はしない。Search Suggestions も、Google検索を使うときだけのものなので空
    findProducts: async () => ({
      candidates: sampleProducts.map(({ url, name, site_name, price, image_url }) => ({
        url,
        title: name,
        shop: site_name,
        price,
        image_url,
      })),
      suggestions: [],
    }),
    // デモの認識は画像を見ないので、取得もしない
    fetchSiteImage: deny,
    fetchStoredImage: deny,
    uploadLensPhoto: deny,
    // 渡された写真は見ない。見本であることは画面に出す
    recognizeItem: async () => ({
      name: 'adidas サンバOG グレースエード スニーカー',
      category: 'shoes',
      colors: ['グレー', '白'],
      pattern: '無地',
      material: 'スエード',
      season: ['spring', 'autumn', 'winter'],
      brand: 'adidas',
      formality: 2,
      tags: [
        { tag: 'ローカット', confidence: 0.96 },
        { tag: 'ガムソール', confidence: 0.91 },
        { tag: 'サイドライン', confidence: 0.88 },
        { tag: 'レトロ', confidence: 0.7 },
      ],
      search_keywords: ['adidas サンバ OG グレー', 'adidas SAMBA OG スエード'],
      confidence: {
        name: 0.86,
        category: 0.99,
        colors: 0.93,
        pattern: 0.9,
        material: 0.55,
        season: 0.5,
        brand: 0.95,
      },
    }),

    loadSharing: async () => ({ partners: sharing ? [partnerCloset.partner] : [], invites }),
    async createInvite() {
      const expires_at = new Date(Date.now() + 7 * 86400000).toISOString()
      const invite = { id: `demo-invite-${++serial}`, code: newInviteCode(), expires_at }
      invites = [invite, ...invites]
      return invite
    },
    acceptInvite: async () => {
      throw new DemoError('デモでは招待を承認できません。')
    },
    async deleteLink(id) {
      if (id === partnerCloset.partner.link_id) sharing = false
      invites = invites.filter((i) => i.id !== id)
    },
    loadPartner: async (id) =>
      sharing && id === partnerCloset.partner.user_id ? partnerCloset : null,
    imageUrl: () => null,
  }
}

export const demoRepo = createDemoRepo()
