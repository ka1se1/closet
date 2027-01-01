// 取得先URLの検査。任意のURLをサーバーに取得させる機能なので、内部のアドレスへ
// 届かないようにする（SSRF対策）。vitest からも読み込むため、Deno 固有の API は使わない。

/** 利用者に見せるエラー。code は画面側の出し分けに、status はHTTP応答に使う */
export class ImportError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, message: string, status = 422) {
    super(message)
    this.code = code
    this.status = status
  }
}

const blocked = () => new ImportError('blocked_url', 'このURLは読み取れません。公開されている商品ページのURLを入れてください。', 400)

const V4_BLOCKED: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // キャリアNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // リンクローカル。クラウドのメタデータ（169.254.169.254）を含む
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // マルチキャスト
  ['240.0.0.0', 4],
]

function v4ToInt(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)
  if (!m) return null
  const parts = m.slice(1).map(Number)
  if (parts.some((n) => n > 255)) return null
  return parts.reduce((acc, n) => acc * 256 + n, 0)
}

/** IPv6 を16ビット×8に展開する。読めなければ null */
function v6ToWords(ip: string): number[] | null {
  let s = ip.toLowerCase()
  const tail = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s)
  if (tail) {
    const v4 = v4ToInt(tail[2])
    if (v4 === null) return null
    s = `${tail[1]}${Math.floor(v4 / 65536).toString(16)}:${(v4 % 65536).toString(16)}`
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const words = (h: string) => (h ? h.split(':') : [])
  const head = words(halves[0])
  const rest = halves.length === 2 ? words(halves[1]) : []
  const missing = 8 - head.length - rest.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null
  const all = [...head, ...Array<string>(Math.max(missing, 0)).fill('0'), ...rest]
  if (!all.every((w) => /^[0-9a-f]{1,4}$/.test(w))) return null
  return all.map((w) => parseInt(w, 16))
}

/** インターネット上の公開アドレスだけ true。読めないものは false（安全側） */
export function isPublicIp(ip: string): boolean {
  const v4 = v4ToInt(ip)
  if (v4 !== null) {
    return !V4_BLOCKED.some(([net, bits]) => {
      const size = 2 ** (32 - bits)
      return Math.floor(v4 / size) === Math.floor(v4ToInt(net)! / size)
    })
  }
  const w = v6ToWords(ip)
  if (!w) return false
  // グローバルユニキャスト 2000::/3 だけを許す。::1、fc00::/7、fe80::/10、
  // IPv4射影（::ffff:0:0/96）、NAT64（64:ff9b::/96）はこの時点で外れる
  if (w[0] >> 13 !== 1) return false
  if (w[0] === 0x2001 && w[1] < 0x200) return false // 2001::/23（Teredo など特殊用途）
  if (w[0] === 0x2001 && w[1] === 0xdb8) return false // 文書用
  if (w[0] === 0x2002) return false // 6to4。IPv4 の内部アドレスを埋め込める
  if (w[0] === 0x3fff && w[1] < 0x1000) return false // 文書用
  return true
}

const INTERNAL_SUFFIXES = [
  'localhost', 'local', 'internal', 'intranet', 'lan', 'home', 'corp', 'private', 'arpa',
  'test', 'example', 'invalid', 'onion',
]

/** URLの形だけで分かる検査。リダイレクト先にも毎回かける */
export function checkUrl(input: string, base?: string): URL {
  let url: URL
  try {
    url = new URL(input, base)
  } catch {
    throw new ImportError('invalid_url', 'URLの形式を確認してください。', 400)
  }
  if (url.protocol !== 'https:') {
    throw new ImportError('not_https', 'https:// から始まるURLだけを読み取れます。', 400)
  }
  // 既定の443は URL が空文字にする。認証情報つきのURLも受け付けない
  if (url.port || url.username || url.password) throw blocked()

  const host = url.hostname.toLowerCase().replace(/\.+$/, '')
  // 10進・16進などの変則的なIPv4は、URL の正規化でドット区切りになっている。
  // 商品ページをIPアドレスで開くことはないので、公開アドレスでも拒否する
  if (host.startsWith('[') || v4ToInt(host) !== null) throw blocked()
  const labels = host.split('.')
  if (labels.length < 2 || INTERNAL_SUFFIXES.includes(labels[labels.length - 1])) throw blocked()
  url.hash = ''
  return url
}

/** 名前解決の結果が、1つでも公開アドレスでなければ拒否する */
export function checkAddresses(addresses: string[]): void {
  if (addresses.length === 0) {
    throw new ImportError('not_found', 'サイトが見つかりませんでした。URLを確認してください。')
  }
  if (!addresses.every(isPublicIp)) throw blocked()
}
