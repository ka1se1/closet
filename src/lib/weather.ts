import { dateKey } from './format'

export type Place = { name: string; lat: number; lon: number }
export type Weather = {
  high: number
  low: number
  /** 降水確率（%）。取得できないことがある */
  rain: number | null
  /** 雨や雪への備えが要る日か */
  rainy: boolean
  /** 天気の名前。手入力のときは null */
  label: string | null
}

export const TOKYO: Place = { name: '東京', lat: 35.68, lon: 139.69 }

/** WMO の天気コード（Open-Meteo の weather_code） */
export function weatherLabel(code: number | null): string | null {
  if (code === null) return null
  if (code === 0) return '快晴'
  if (code === 1) return '晴れ'
  if (code === 2) return '晴れ時々くもり'
  if (code === 3) return 'くもり'
  if (code === 45 || code === 48) return '霧'
  if (code >= 51 && code <= 57) return '霧雨'
  if (code >= 61 && code <= 67) return '雨'
  if (code >= 71 && code <= 77) return '雪'
  if (code >= 80 && code <= 82) return 'にわか雨'
  if (code === 85 || code === 86) return 'にわか雪'
  if (code >= 95) return '雷雨'
  return null
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function parseForecast(body: unknown): Weather {
  const daily = (body as { daily?: Record<string, unknown> } | null)?.daily
  const first = (key: string) => {
    const values = daily?.[key]
    return Array.isArray(values) ? num(values[0]) : null
  }
  const high = first('temperature_2m_max')
  const low = first('temperature_2m_min')
  if (high === null || low === null) throw new Error('天気の情報を読み取れませんでした。')
  const rain = first('precipitation_probability_max')
  const label = weatherLabel(first('weather_code'))
  return {
    high: Math.round(high),
    low: Math.round(low),
    rain,
    // 確率があればそれを、なければ天気の名前を見る
    rainy: rain === null ? /雨|雪/.test(label ?? '') : rain >= 50,
    label,
  }
}

// 画面を行き来するたびに取得しないための控え
const cache = new Map<string, { at: number; weather: Weather }>()
const CACHE_MS = 30 * 60 * 1000

export async function fetchWeather(place: Place): Promise<Weather> {
  const key = `${dateKey()}/${place.lat}/${place.lon}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.weather

  const url = new URL('https://api.open-meteo.com/v1/forecast')
  url.search = new URLSearchParams({
    latitude: String(place.lat),
    longitude: String(place.lon),
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'auto',
    forecast_days: '1',
  }).toString()
  let res: Response
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(8000) })
  } catch {
    throw new Error('天気を取得できませんでした。')
  }
  if (!res.ok) {
    throw new Error(
      res.status === 429
        ? '天気サービスの利用上限に達しています。'
        : '天気を取得できませんでした。',
    )
  }
  const weather = parseForecast(await res.json())
  cache.set(key, { at: Date.now(), weather })
  return weather
}

/** 現在地。小数2桁（約1km）に丸めてから天気サービスへ送る */
export function currentPlace(): Promise<Place> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('この端末では現在地を使えません。'))
      return
    }
    const round = (n: number) => Math.round(n * 100) / 100
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({ name: '現在地', lat: round(coords.latitude), lon: round(coords.longitude) }),
      (e) =>
        reject(
          new Error(
            e.code === e.PERMISSION_DENIED
              ? '位置情報が許可されていません。'
              : '現在地を取得できませんでした。',
          ),
        ),
      { timeout: 10000, maximumAge: 30 * 60 * 1000 },
    )
  })
}

// 東京の月ごとの平年値（最高, 最低。四捨五入）。天気を取得できないときの入力欄の初期値
const TOKYO_NORMALS: [number, number][] = [
  [10, 1], [11, 2], [14, 5], [19, 10], [24, 15], [26, 19],
  [30, 22], [31, 24], [28, 20], [22, 15], [17, 9], [12, 4],
]

export function typicalWeather(now = new Date()): Weather {
  const [high, low] = TOKYO_NORMALS[now.getMonth()]
  return { high, low, rain: null, rainy: false, label: null }
}

/** 「晴れ 10℃ / 1℃」。保存するコーデの天気欄にも使う */
export function weatherSummary(w: Weather): string {
  return [w.label, `${w.high}℃ / ${w.low}℃`].filter(Boolean).join(' ')
}
