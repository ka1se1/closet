// assets/app-icon-source.png.b64（バーガンディ地に白ハンガーの生成元PNG、512x512）から
// ホーム画面用のPNGアイコンを作る。npm run build の前に自動で動く。
//
//   node scripts/generate-icons.mjs
//
// 生成元をbase64テキストで持つのは、snapshot push がUTF-8ファイルしか送れないため。
// アイコンを変えるときは、正方形で全面が背景色（角丸の外側も背景色）のPNGを
// base64化して assets/app-icon-source.png.b64 を差し替える。
// PNGの読み書きと縮小は、ブラウザや画像ライブラリがない環境でも動くよう Node の標準機能だけ。
// 読めるPNGは8ビット・非インターレースのRGB/RGBAに限る。それ以外はエラーで止まる。

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync, inflateSync } from 'node:zlib'

// maskable は端が丸や角丸に切り抜かれるので、絵柄を中央の80%（安全領域）に収める
const ICONS = [
  ['icons/icon-192.png', 192, 1],
  ['icons/icon-512.png', 512, 1],
  ['icons/maskable-192.png', 192, 0.8],
  ['icons/maskable-512.png', 512, 0.8],
  ['apple-touch-icon.png', 180, 1],
  ['favicon.png', 64, 1],
]

/** PNG（8ビットRGB/RGBA、非インターレース）を { size, pixels(RGB) } にする */
function decodePng(buffer) {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (!signature.every((byte, i) => buffer[i] === byte)) throw new Error('生成元がPNGではありません。')
  let width = 0
  let height = 0
  let channels = 0
  const idat = []
  for (let offset = 8; offset < buffer.length;) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('latin1', offset + 4, offset + 8)
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      const [depth, color, , , interlace] = data.subarray(8)
      if (depth !== 8 || interlace !== 0 || ![2, 6].includes(color)) {
        throw new Error('生成元PNGは8ビット・非インターレースのRGB/RGBAにしてください。')
      }
      channels = color === 6 ? 4 : 3
    } else if (type === 'IDAT') {
      idat.push(data)
    }
    offset += 12 + length
  }
  if (width !== height || width === 0) throw new Error('生成元PNGは正方形にしてください。')
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const rows = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const out = rows.subarray(y * stride, (y + 1) * stride)
    const prev = y ? rows.subarray((y - 1) * stride, y * stride) : null
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? out[x - channels] : 0
      const up = prev ? prev[x] : 0
      const upLeft = prev && x >= channels ? prev[x - channels] : 0
      let predictor = 0
      if (filter === 1) predictor = left
      else if (filter === 2) predictor = up
      else if (filter === 3) predictor = (left + up) >> 1
      else if (filter === 4) {
        const p = left + up - upLeft
        const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - upLeft)]
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft
      } else if (filter !== 0) {
        throw new Error(`生成元PNGのフィルター ${filter} には対応していません。`)
      }
      out[x] = (line[x] + predictor) & 0xff
    }
  }
  const pixels = Buffer.alloc(width * height * 3)
  for (let i = 0; i < width * height; i++) {
    pixels.set(rows.subarray(i * channels, i * channels + 3), i * 3)
  }
  return { size: width, pixels }
}

/** 生成元を size に縮小し、scale<1 のときは周囲を生成元の角の色（背景色）で埋める */
function draw(source, size, scale) {
  const inner = Math.round(size * scale)
  const offset = Math.round((size - inner) / 2)
  const pixels = Buffer.alloc(size * size * 3)
  for (let i = 0; i < size * size; i++) pixels.set(source.pixels.subarray(0, 3), i * 3)
  // 面積平均で縮小する
  const ratio = source.size / inner
  for (let py = 0; py < inner; py++) {
    for (let px = 0; px < inner; px++) {
      const [x0, y0] = [px * ratio, py * ratio]
      const [x1, y1] = [x0 + ratio, y0 + ratio]
      const sum = [0, 0, 0]
      let area = 0
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) {
        for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
          const weight =
            (Math.min(x1, sx + 1) - Math.max(x0, sx)) * (Math.min(y1, sy + 1) - Math.max(y0, sy))
          const at = (Math.min(sy, source.size - 1) * source.size + Math.min(sx, source.size - 1)) * 3
          for (let c = 0; c < 3; c++) sum[c] += source.pixels[at + c] * weight
          area += weight
        }
      }
      const out = ((py + offset) * size + px + offset) * 3
      for (let c = 0; c < 3; c++) pixels[out + c] = Math.round(sum[c] / area)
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

const rootDir = fileURLToPath(new URL('../', import.meta.url))
const publicDir = join(rootDir, 'public')
const source = decodePng(
  Buffer.from(readFileSync(join(rootDir, 'assets/app-icon-source.png.b64'), 'utf8'), 'base64'),
)
mkdirSync(join(publicDir, 'icons'), { recursive: true })
for (const [file, size, scale] of ICONS) {
  writeFileSync(join(publicDir, file), encodePng(draw(source, size, scale), size))
  console.log(`${file} (${size}x${size})`)
}
