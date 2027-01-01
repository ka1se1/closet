// public/favicon.svg から、ホーム画面用のPNGアイコンを作る。npm run build の前に自動で動く。
//
//   node scripts/generate-icons.mjs
//
// PNG はリポジトリに入れず、ビルドのたびに作る。ブラウザや画像ライブラリがない環境でも動くよう、
// Node の標準機能だけで線を描き、PNG に書き出す。
// 読めるのは favicon.svg の作りに限る: 背景の rect 1つと、線だけの path（丸い端と角）。
// 対応していない書き方に変えたときは、崩れた絵を出さずエラーで止まる。

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'

// maskable は端が丸や角丸に切り抜かれるので、絵柄を中央の80%（安全領域）に収める
const ICONS = [
  ['icons/icon-192.png', 192, 1],
  ['icons/icon-512.png', 512, 1],
  ['icons/maskable-192.png', 192, 0.8],
  ['icons/maskable-512.png', 512, 0.8],
  ['apple-touch-icon.png', 180, 1],
]

const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, A: 7, Z: 0 }
const CURVE_STEPS = 48

/** 円弧（半径が等しい場合だけ）を点の列にする。SVG 仕様の端点から中心を求める式 */
function arcPoints(x0, y0, [rx, ry, , large, sweep, x, y]) {
  if (rx !== ry) throw new Error('favicon.svg: 楕円の弧には対応していません。')
  const dx = (x0 - x) / 2
  const dy = (y0 - y) / 2
  const half = Math.hypot(dx, dy)
  if (half === 0) return []
  const r = Math.max(rx, half)
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(r * r - half * half, 0)) / half
  const cx = (x0 + x) / 2 + k * dy
  const cy = (y0 + y) / 2 - k * dx
  const start = Math.atan2(y0 - cy, x0 - cx)
  let delta = Math.atan2(y - cy, x - cx) - start
  if (sweep && delta < 0) delta += 2 * Math.PI
  if (!sweep && delta > 0) delta -= 2 * Math.PI
  return Array.from({ length: CURVE_STEPS }, (_, i) => {
    const t = start + (delta * (i + 1)) / CURVE_STEPS
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)]
  })
}

/** path の d 属性を、線分 [x1, y1, x2, y2] の配列にする */
function pathSegments(d) {
  const segments = []
  let x = 0
  let y = 0
  let startX = 0
  let startY = 0
  const lineTo = (nx, ny) => {
    segments.push([x, y, nx, ny])
    x = nx
    y = ny
  }
  const commands = [...d.matchAll(/([a-z])([^a-z]*)/gi)]
  if (commands.map((m) => m[0]).join('') !== d) throw new Error(`favicon.svg: 読めない path です: ${d}`)
  for (const [, letter, rest] of commands) {
    let command = letter.toUpperCase()
    const relative = letter !== command
    const size = ARGS[command]
    if (size === undefined) throw new Error(`favicon.svg: 命令 ${letter} には対応していません。`)
    const values = (rest.match(/[-+]?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number)
    if (size === 0 ? values.length > 0 : values.length === 0 || values.length % size !== 0) {
      throw new Error(`favicon.svg: 命令 ${letter} の値の数が合いません: ${rest}`)
    }
    if (command === 'Z') lineTo(startX, startY)
    for (let i = 0; i < values.length; i += size) {
      const v = values.slice(i, i + size)
      const ox = relative ? x : 0
      const oy = relative ? y : 0
      if (command === 'H') lineTo(ox + v[0], y)
      else if (command === 'V') lineTo(x, oy + v[0])
      else if (command === 'L') lineTo(ox + v[0], oy + v[1])
      else if (command === 'M') {
        x = startX = ox + v[0]
        y = startY = oy + v[1]
        command = 'L' // 続く座標は直線とみなす決まり
      } else if (command === 'A') {
        const points = arcPoints(x, y, [...v.slice(0, 5), ox + v[5], oy + v[6]])
        for (const p of points) lineTo(...p)
      } else {
        const [x0, y0] = [x, y]
        const p = v.map((n, j) => n + (j % 2 ? oy : ox))
        for (let s = 1; s <= CURVE_STEPS; s++) {
          const t = s / CURVE_STEPS
          const u = 1 - t
          const at = (a, b, c, e) => u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t ** 3 * e
          lineTo(at(x0, p[0], p[2], p[4]), at(y0, p[1], p[3], p[5]))
        }
      }
    }
  }
  return segments
}

function parseIcon(svg) {
  const pick = (pattern, what) => {
    const found = pattern.exec(svg)?.[1]
    if (!found) throw new Error(`favicon.svg: ${what}を読み取れませんでした。`)
    return found
  }
  if (/transform=|<(?:circle|ellipse|line|poly|text|use)/.test(svg)) {
    throw new Error('favicon.svg: rect と path 以外の図形や変形には対応していません。')
  }
  const rgb = (hex) => {
    const full = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1)
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16))
  }
  const color = '(#(?:[0-9a-f]{6}|[0-9a-f]{3}))"'
  return {
    view: Number(pick(/viewBox="0 0 (\d+) \1"/, '正方形の viewBox')),
    background: rgb(pick(new RegExp(`<rect[^>]*fill="${color}`, 'i'), '背景色')),
    stroke: rgb(pick(new RegExp(`stroke="${color}`, 'i'), '線の色')),
    width: Number(pick(/stroke-width="([\d.]+)"/, '線の太さ')),
    segments: [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].flatMap((m) => pathSegments(m[1])),
  }
}

/** 端も角も丸い線は「線分からの距離が太さの半分以内」の範囲なので、距離から濃さを決める */
function draw({ view, background, stroke, width, segments }, size, scale) {
  const unit = (size * scale) / view
  const offset = (size * (1 - scale)) / 2
  const radius = (width * unit) / 2
  const lines = segments.map((s) => s.map((n) => n * unit + offset))
  const pixels = Buffer.alloc(size * size * 3)
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const [cx, cy] = [px + 0.5, py + 0.5]
      let nearest = Infinity
      for (const [x1, y1, x2, y2] of lines) {
        const [dx, dy] = [x2 - x1, y2 - y1]
        const length = dx * dx + dy * dy
        const t = length && Math.min(Math.max(((cx - x1) * dx + (cy - y1) * dy) / length, 0), 1)
        nearest = Math.min(nearest, (cx - x1 - t * dx) ** 2 + (cy - y1 - t * dy) ** 2)
      }
      const alpha = Math.min(Math.max(radius - Math.sqrt(nearest) + 0.5, 0), 1)
      for (let c = 0; c < 3; c++) {
        pixels[(py * size + px) * 3 + c] = Math.round(
          background[c] + (stroke[c] - background[c]) * alpha,
        )
      }
    }
  }
  return pixels
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

/** 8ビットRGB、透過なし。iOS は透過部分を黒く塗るので、透過は持たせない */
function encodePng(pixels, size) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const stride = size * 3
  const rows = Buffer.alloc((stride + 1) * size) // 各行の先頭の0は「フィルターなし」
  for (let y = 0; y < size; y++) pixels.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const publicDir = fileURLToPath(new URL('../public/', import.meta.url))
const icon = parseIcon(readFileSync(join(publicDir, 'favicon.svg'), 'utf8'))
mkdirSync(join(publicDir, 'icons'), { recursive: true })
for (const [file, size, scale] of ICONS) {
  writeFileSync(join(publicDir, file), encodePng(draw(icon, size, scale), size))
  console.log(`${file} (${size}x${size})`)
}
