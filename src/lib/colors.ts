type ColorDef = { label: string; hex: string; aliases: string[] }

const COLORS: ColorDef[] = [
  { label: '白', hex: '#ffffff', aliases: ['white', 'ホワイト', '白色'] },
  {
    label: 'オフホワイト',
    hex: '#f3efe4',
    aliases: ['offwhite', 'ivory', 'アイボリー', 'cream', 'クリーム', '生成り', 'エクリュ', 'ecru'],
  },
  { label: '黒', hex: '#1f2023', aliases: ['black', 'ブラック', '黒色'] },
  { label: 'グレー', hex: '#8f9296', aliases: ['gray', 'grey', '灰色', 'グレイ', '灰'] },
  {
    label: 'チャコール',
    hex: '#4a4b4f',
    aliases: ['charcoal', 'チャコールグレー', 'ダークグレー', 'darkgray', 'darkgrey'],
  },
  { label: 'ライトグレー', hex: '#cfcfd0', aliases: ['lightgray', 'lightgrey'] },
  { label: 'シルバー', hex: '#c3c5c8', aliases: ['silver', '銀'] },
  { label: 'ネイビー', hex: '#27324a', aliases: ['navy', '紺', '紺色', 'navyblue'] },
  { label: '青', hex: '#3563a8', aliases: ['blue', 'ブルー', '青色'] },
  {
    label: '水色',
    hex: '#a9c8e2',
    aliases: ['lightblue', 'ライトブルー', 'サックス', 'サックスブルー', 'skyblue'],
  },
  { label: 'インディゴ', hex: '#34466b', aliases: ['indigo', 'デニム', 'denim'] },
  { label: '緑', hex: '#3f7350', aliases: ['green', 'グリーン', '緑色'] },
  { label: 'カーキ', hex: '#77714d', aliases: ['khaki'] },
  { label: 'オリーブ', hex: '#5d6140', aliases: ['olive'] },
  { label: 'ベージュ', hex: '#d8c7a8', aliases: ['beige', 'サンド', 'sand'] },
  { label: 'キャメル', hex: '#b88a55', aliases: ['camel', 'tan', 'タン'] },
  { label: '茶', hex: '#6d4a33', aliases: ['brown', 'ブラウン', '茶色', 'ダークブラウン'] },
  { label: '赤', hex: '#b4292f', aliases: ['red', 'レッド', '赤色'] },
  {
    label: 'バーガンディ',
    hex: '#6b1f2e',
    aliases: ['burgundy', 'ボルドー', 'bordeaux', 'wine', 'ワイン', 'ワインレッド'],
  },
  { label: 'ピンク', hex: '#e3a9b4', aliases: ['pink', '桃色'] },
  { label: '紫', hex: '#6d4f86', aliases: ['purple', 'パープル', '紫色'] },
  { label: '黄色', hex: '#e3bf35', aliases: ['yellow', 'イエロー', '黄'] },
  { label: 'オレンジ', hex: '#d77b36', aliases: ['orange', '橙'] },
  { label: 'ゴールド', hex: '#bf9f55', aliases: ['gold', '金'] },
]

const key = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s_\-・]/g, '')

const INDEX = new Map<string, ColorDef>()
for (const c of COLORS) {
  for (const name of [c.label, ...c.aliases]) INDEX.set(key(name), c)
}

/** 表示名とドットの色。未知の色は原文のまま、hex は null（ドットは斜線で表示） */
export function resolveColor(name: string): { label: string; hex: string | null } {
  const def = INDEX.get(key(name))
  return def ? { label: def.label, hex: def.hex } : { label: name.trim(), hex: null }
}

/** 服の色（#rrggbb）から、背景タイルの淡い色と、線を明るくすべき暗い色かどうかを決める */
export function garmentTone(hex: string): { tile: string; dark: boolean } {
  const n = parseInt(hex.slice(1), 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const range = max - min
  const light = (max + min) / 2
  const sat = range === 0 ? 0 : range / (1 - Math.abs(2 * light - 1))
  const dark = light < 0.35
  // 白い服は背景に溶けやすいので、少し濃い生成りに置く
  if (sat < 0.08) return { tile: light > 0.9 ? 'hsl(40 19% 84%)' : 'hsl(36 6% 85%)', dark }
  const sector =
    max === r ? (g - b) / range + 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4
  const hue = Math.round((sector % 6) * 60)
  return { tile: `hsl(${hue} ${Math.round(sat * 47)}% 86%)`, dark }
}

/** 検索用: その色を指すすべての呼び名 */
export function colorSearchTerms(name: string): string[] {
  const def = INDEX.get(key(name))
  return def ? [name, def.label, ...def.aliases] : [name]
}

/** 「白、ネイビー, white」→ ['白', 'ネイビー']（同じ色の重複は先勝ち） */
export function parseColors(input: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of input.split(/[,、，\n]/)) {
    const name = raw.trim()
    if (!name) continue
    const k = key(resolveColor(name).label)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(name)
  }
  return out
}

export const COMMON_COLORS = ['白', '黒', 'グレー', 'ネイビー', '青', 'ベージュ', '茶', 'カーキ', '緑', '赤']
