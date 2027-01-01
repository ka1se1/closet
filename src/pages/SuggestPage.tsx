import { useEffect, useMemo, useState } from 'react'
import { CheckIcon } from '../components/icons'
import { Look } from '../components/Look'
import { Field, WearAction } from '../components/parts'
import { errorMessage } from '../lib/errors'
import { dateKey, formatLongDate } from '../lib/format'
import { slotOf } from '../lib/labels'
import { STYLES, suggestOutfits, type Style, type Suggestion } from '../lib/recommendation'
import {
  currentPlace,
  fetchWeather,
  TOKYO,
  typicalWeather,
  weatherSummary,
  type Weather,
} from '../lib/weather'
import { useHref, useStore, useToast } from '../store'
import { OutfitSegments } from './OutfitsPage'

/** 次に開いたときも現在地を使うかどうか。位置そのものは保存しない */
const GEO_KEY = 'closet:use-location'

type Forecast = { place: string; weather: Weather | null; note: string | null }
type Manual = { high: string; low: string; rainy: boolean }

const toManual = (w: Weather): Manual => ({
  high: String(w.high),
  low: String(w.low),
  rainy: w.rainy,
})

function fromManual(m: Manual): Weather | null {
  const [high, low] = [m.high, m.low].map((v) => (v.trim() ? Number(v) : NaN))
  if (!Number.isFinite(high) || !Number.isFinite(low) || low > high) return null
  return { high, low, rain: null, rainy: m.rainy, label: m.rainy ? '雨' : null }
}

async function loadForecast(useLocation: boolean): Promise<Forecast> {
  let place = TOKYO
  let note: string | null = null
  if (useLocation) {
    try {
      place = await currentPlace()
      localStorage.setItem(GEO_KEY, '1')
    } catch (e) {
      localStorage.removeItem(GEO_KEY)
      note = `${errorMessage(e)}東京の天気を使います。`
    }
  }
  try {
    return { place: place.name, weather: await fetchWeather(place), note }
  } catch (e) {
    return {
      place: place.name,
      weather: null,
      note: `${errorMessage(e)}東京の平年の気温を入れてあります。今日の気温に直すと、提案に反映されます。`,
    }
  }
}

export function SuggestPage() {
  const { data } = useStore()
  // 着用を記録しても案が並び替わらないよう、開いた時点の服で考える
  const [items] = useState(data.items)
  const [request, setRequest] = useState(() => ({
    useLocation: localStorage.getItem(GEO_KEY) === '1',
  }))
  const [forecast, setForecast] = useState<Forecast | null>(null)
  const [manual, setManual] = useState<Manual | null>(null)
  const [style, setStyle] = useState<Style>('casual')

  useEffect(() => {
    let active = true
    loadForecast(request.useLocation).then((f) => {
      if (!active) return
      setForecast(f)
      if (!f.weather) setManual((m) => m ?? toManual(typicalWeather()))
    })
    return () => {
      active = false
    }
  }, [request])

  const reload = (useLocation: boolean) => {
    if (!useLocation) localStorage.removeItem(GEO_KEY)
    setForecast(null)
    setManual(null)
    setRequest({ useLocation })
  }

  const weather = useMemo(
    () => (manual ? fromManual(manual) : (forecast?.weather ?? null)),
    [manual, forecast],
  )
  const result = useMemo(
    () => weather && suggestOutfits(items, { weather, style }),
    [items, weather, style],
  )

  return (
    <div className="outfits">
      <OutfitSegments active="suggest" />
      <header className="closet-header">
        <div>
          <p className="owner">{formatLongDate(dateKey())}</p>
          <h1 className="outfit-title">今日の提案</h1>
        </div>
      </header>

      <section className="weather" aria-label="天気">
        {forecast?.note && (
          <p className="notice" role="status">
            {forecast.note}
          </p>
        )}
        {manual ? (
          <>
            <div className="two-col">
              <Field label="最高気温（℃）">
                <input
                  type="number"
                  step="any"
                  value={manual.high}
                  onChange={(e) => setManual({ ...manual, high: e.target.value })}
                />
              </Field>
              <Field label="最低気温（℃）">
                <input
                  type="number"
                  step="any"
                  value={manual.low}
                  onChange={(e) => setManual({ ...manual, low: e.target.value })}
                />
              </Field>
            </div>
            <div className="weather-actions">
              <button
                type="button"
                className="toggle"
                aria-pressed={manual.rainy}
                onClick={() => setManual({ ...manual, rainy: !manual.rainy })}
              >
                雨の予定
              </button>
              <button
                type="button"
                className="text-link"
                onClick={() => (forecast?.weather ? setManual(null) : reload(request.useLocation))}
              >
                {forecast?.weather ? '予報に戻す' : '天気を取得し直す'}
              </button>
            </div>
            {!weather && (
              <p className="form-error" role="alert">
                気温を確認してください。最高気温は、最低気温以上にします。
              </p>
            )}
          </>
        ) : forecast?.weather ? (
          <>
            <div className="weather-now">
              <p>
                {forecast.place}
                <span>{forecast.weather.label ?? '—'}</span>
              </p>
              <p className="weather-temp">
                {forecast.weather.high}
                <small>℃</small> / {forecast.weather.low}
                <small>℃</small>
              </p>
              <p>
                降水確率
                <span>{forecast.weather.rain === null ? '—' : `${forecast.weather.rain}%`}</span>
              </p>
            </div>
            <div className="weather-actions">
              <button
                type="button"
                className="text-link"
                onClick={() => reload(forecast.place === TOKYO.name)}
              >
                {forecast.place === TOKYO.name ? '現在地を使う' : '東京に戻す'}
              </button>
              <button
                type="button"
                className="text-link"
                onClick={() => setManual(toManual(forecast.weather!))}
              >
                気温を手で入力
              </button>
            </div>
            <p className="credit">
              <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">
                Weather data by Open-Meteo.com
              </a>
              （
              <a
                href="https://creativecommons.org/licenses/by/4.0/"
                target="_blank"
                rel="noopener noreferrer"
              >
                CC BY 4.0
              </a>
              ・気温は四捨五入）
            </p>
          </>
        ) : (
          <p className="muted" role="status">
            天気を確認しています…
          </p>
        )}
      </section>

      <div className="style-tabs" role="group" aria-label="きちんと感">
        {STYLES.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className="toggle"
            aria-pressed={style === value}
            onClick={() => setStyle(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {result && weather && (
        <>
          {result.suggestions.length === 0 && (
            <p className="suggest-empty">今の条件では、コーデを組めませんでした。</p>
          )}
          {result.shortages.length > 0 && (
            <ul className="shortages">
              {result.shortages.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          )}
          {result.suggestions.map((s, i) => (
            <SuggestionCard key={s.key} suggestion={s} rank={i + 1} weather={weather} style={style} />
          ))}
          <p className="hint">
            気温・季節・フォーマル度・最後に着た日・色の決まりから選んでいます（AIは使っていません）。点数は案どうしを比べるための目安です。
          </p>
        </>
      )}
    </div>
  )
}

function SuggestionCard({
  suggestion,
  rank,
  weather,
  style,
}: {
  suggestion: Suggestion
  rank: number
  weather: Weather
  style: Style
}) {
  const { data, saveOutfit, logWear } = useStore()
  const link = useHref()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const { items, reasons, estimated, score } = suggestion
  const ids = items.map((i) => i.id)

  const today = dateKey()
  const worn = ids.every((id) =>
    data.wearLogs.some((l) => l.item_id === id && l.worn_on === today),
  )
  const saved = data.outfits.find(
    (o) => o.items.length === ids.length && o.items.every((i) => ids.includes(i.item_id)),
  )

  async function save() {
    setBusy(true)
    try {
      await saveOutfit({
        id: crypto.randomUUID(),
        previous: null,
        name: `${new Date().getMonth() + 1}月${new Date().getDate()}日のコーデ`,
        scene: STYLES.find(([v]) => v === style)![1],
        weather: weatherSummary(weather),
        reason: reasons.join(''),
        score,
        items: items.map((i) => ({ item_id: i.id, role: slotOf(i.category) })),
      })
    } catch (e) {
      toast(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className="outfit">
      <header className="closet-header">
        <h2 className="outfit-title">{rank}案目</h2>
        <p className="score">
          <span>
            <b>{score}</b>点
          </span>
        </p>
      </header>
      <Look parts={items.map((i) => ({ id: i.id }))} />
      <p className="reason">{reasons.join('')}</p>
      {estimated.length > 0 && (
        <p className="hint">
          気温の目安を推定した服: {estimated.map((i) => i.name || '名前なし').join('、')}
        </p>
      )}
      <WearAction done={worn} onWear={() => logWear(ids, saved?.id)} onUndo={null} />
      {saved ? (
        <a className="button button-outline button-full" href={link('/outfits')}>
          <CheckIcon />
          保存済み（コーデ一覧へ）
        </a>
      ) : (
        <button
          type="button"
          className="button button-outline button-full"
          disabled={busy}
          onClick={save}
        >
          {busy ? '保存しています…' : 'コーデに保存'}
        </button>
      )}
    </article>
  )
}
