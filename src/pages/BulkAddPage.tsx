import { useEffect, useRef, useState } from 'react'
import { CloseIcon } from '../components/icons'
import { SubHeader } from '../components/parts'
import { toFillTarget, toItemFields } from '../lib/autofill'
import { DemoError, errorMessage } from '../lib/errors'
import { categoryLabel } from '../lib/labels'
import { OFFLINE_MESSAGE } from '../lib/offline'
import {
  AI_DAILY_LIMIT,
  AI_DISCLOSURE,
  fillFromRecognition,
  isAiBlocked,
  type RecognitionResult,
} from '../lib/recognize'
import type { ClosetItem } from '../lib/types'
import { useHref, useStore, useToast } from '../store'
import { useUnsavedGuard } from '../useUnsavedGuard'

/** 1回に選べる枚数。1枚に数十秒かかることもあり、途中で画面を閉じると残りは登録されないため */
const MAX_PHOTOS = 30

type Row = {
  /** 服のid。保存をやり直しても、同じ服として登録される */
  id: string
  file: File
  preview: string
  status: 'waiting' | 'reading' | 'saving' | 'done' | 'failed'
  /** 読み取った結果。保存だけが失敗したとき、やり直しで回数を使わないために持っておく */
  result: RecognitionResult | null
  /** AIを使えずに、写真だけで登録した理由 */
  aiNote: string | null
  /** 保存に失敗した理由 */
  error: string | null
  /** 保存はできたが、知らせたいこと */
  warning: string | null
  saved: ClosetItem | null
}

const STATUS: Record<Row['status'], string> = {
  waiting: '待機中',
  reading: 'AIで読み取り中…',
  saving: '保存中…',
  done: '登録しました',
  failed: '保存できませんでした',
}

/** 複数の写真を、1枚につき1着として順に登録する */
export function BulkAddPage() {
  const store = useStore()
  const { repo, offline } = store
  const link = useHref()
  const toast = useToast()
  const [rows, setRows] = useState<Row[]>([])
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null)
  const [stopping, setStopping] = useState(false)
  /** AIを使えなくなって止まっている理由。残りをどうするかを選んでもらう */
  const [blocked, setBlocked] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const running = progress !== null

  // 順に処理している間も、オフラインになったことや、新しい一覧を見るための控え
  const latest = useRef(store)
  useEffect(() => {
    latest.current = store
  })
  const stop = useRef(false)
  const alive = useRef(false)
  const previews = useRef(new Set<string>())
  useEffect(() => {
    const urls = previews.current
    alive.current = true
    return () => {
      alive.current = false
      for (const url of urls) URL.revokeObjectURL(url)
    }
  }, [])

  const count = (status: Row['status']) => rows.filter((r) => r.status === status).length
  const waiting = count('waiting')
  const failed = count('failed')
  const done = count('done')
  const withoutAi = rows.filter((r) => r.status === 'done' && r.aiNote !== null).length
  const finished = !running && rows.length > 0 && done === rows.length

  useUnsavedGuard(rows.length > done)

  function addPhotos(files: File[]) {
    const room = MAX_PHOTOS - (rows.length - done)
    setNotice(
      files.length > room
        ? `1回に登録できるのは${MAX_PHOTOS}枚までです。${files.length - room}枚は追加していません。`
        : null,
    )
    setError(null)
    const added = files.slice(0, room).map((file): Row => {
      const preview = URL.createObjectURL(file)
      previews.current.add(preview)
      return {
        id: crypto.randomUUID(), file, preview, status: 'waiting',
        result: null, aiNote: null, error: null, warning: null, saved: null,
      }
    })
    setRows((rs) => [...rs, ...added])
  }

  function remove(row: Row) {
    URL.revokeObjectURL(row.preview)
    previews.current.delete(row.preview)
    setRows((rs) => rs.filter((r) => r.id !== row.id))
  }

  /** queue の写真を1枚ずつ登録する。1枚の失敗では止めず、次へ進む */
  async function run(queue: Row[], useAi: boolean) {
    setError(null)
    setBlocked(null)
    setNotice(null)
    if (offline) {
      setError(OFFLINE_MESSAGE)
      return
    }
    if (repo.demo) {
      setError(new DemoError().message)
      return
    }
    // 切れた直後は、画面がオフライン表示に替わる前に通信の失敗が届くことがある
    const isOffline = () => latest.current.offline !== null || !navigator.onLine
    const offlineError = `${OFFLINE_MESSAGE}残りの写真は、まだ登録していません。`
    const ids = new Set(queue.map((r) => r.id))
    const update = (id: string, change: Partial<Row>) =>
      setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...change } : r)))
    setRows((rs) =>
      rs.map((r) => (ids.has(r.id) ? { ...r, status: 'waiting', error: null, aiNote: null } : r)),
    )
    stop.current = false
    setStopping(false)

    for (const [i, row] of queue.entries()) {
      if (stop.current || !alive.current) break
      if (isOffline()) {
        setError(offlineError)
        break
      }
      setProgress({ current: i + 1, total: queue.length })

      let { result } = row
      let aiNote: string | null = null
      if (!result && useAi) {
        update(row.id, { status: 'reading' })
        try {
          result = await latest.current.repo.recognizeItem(row.file, { quality: 'normal' })
          update(row.id, { result })
        } catch (e) {
          // 途中で切れたのなら、AIなしで登録してしまわずに、つながるのを待つ
          if (isOffline()) {
            update(row.id, { status: 'waiting' })
            setError(offlineError)
            break
          }
          if (isAiBlocked(e)) {
            update(row.id, { status: 'waiting' })
            setBlocked(errorMessage(e))
            break
          }
          aiNote = errorMessage(e)
        }
      } else if (!result) {
        aiNote = 'AIを使わずに登録しました。'
      }
      if (!alive.current) break

      update(row.id, { status: 'saving' })
      try {
        const empty = toFillTarget(null)
        const filled = result ? fillFromRecognition(empty, result).next : empty
        const { item, warning } = await latest.current.saveItemQuietly({
          id: row.id,
          previous: null,
          fields: toItemFields(filled, { size: null, original_url: null, image_url: null }),
          brandName: filled.brand,
          photo: row.file,
          siteImage: null,
          removePhoto: false,
          aiTags: result?.tags.length ? result.tags : undefined,
        })
        update(row.id, { status: 'done', saved: item, aiNote, warning: warning ?? null })
      } catch (e) {
        update(row.id, { status: 'failed', error: errorMessage(e) })
      }
    }
    if (!alive.current) toast('画面を離れたため、まとめて登録を途中で止めました。')
    setProgress(null)
  }

  const waitingRows = rows.filter((r) => r.status === 'waiting')
  const active = rows.find((r) => r.status === 'reading' || r.status === 'saving')

  return (
    <>
      <SubHeader title="写真をまとめて登録" back={link('/new')} />
      <div className="form">
        <section>
          <p>
            写真1枚を1着として、順に登録します。名前・カテゴリ・色・素材などは、AIが写真から読み取って入れます。
          </p>
          <label className="button button-outline file-button">
            写真を選ぶ（複数可）
            <input
              type="file"
              accept="image/*"
              multiple
              disabled={running}
              onChange={(e) => {
                addPhotos([...(e.target.files ?? [])])
                e.target.value = ''
              }}
            />
          </label>
          <p className="hint">
            1回に{MAX_PHOTOS}枚まで。服が1点だけ大きく写った写真が向いています。写真は長辺1200pxに縮小し、位置情報などは取り除いて保存します。
          </p>
          {notice && (
            <p className="notice" role="status">
              {notice}
            </p>
          )}

          {rows.length > 0 && (
            <ul className="bulk-list" aria-label="選んだ写真">
              {rows.map((r, i) => (
                <li key={r.id}>
                  <span className="candidate-image">
                    <img src={r.preview} alt={`${i + 1}枚目の写真`} />
                  </span>
                  <div>
                    {r.saved ? (
                      <a className="text-link" href={link(`/item/${r.saved.id}`)}>
                        {r.saved.name || '名前なし'}
                      </a>
                    ) : (
                      <span>{i + 1}枚目</span>
                    )}
                    <span className="recognition-note">
                      {STATUS[r.status]}
                      {r.saved && `・${categoryLabel(r.saved.category)}`}
                    </span>
                    {r.status === 'done' && r.aiNote && (
                      <span className="recognition-note">AIなし: {r.aiNote}</span>
                    )}
                    {r.warning && <span className="recognition-note">{r.warning}</span>}
                    {r.error && <p className="form-error">{r.error}</p>}
                  </div>
                  {!running && r.status !== 'done' && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`${i + 1}枚目を外す`}
                      onClick={() => remove(r)}
                    >
                      <CloseIcon />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="bulk-actions">
            {progress && (
              <>
                <div>
                  <p role="status">
                    {progress.total}枚中{progress.current}枚目
                    {active && `: ${STATUS[active.status]}`}
                  </p>
                  <span className="bar" aria-hidden="true">
                    <i style={{ width: `${((progress.current - 1) / progress.total) * 100}%` }} />
                  </span>
                </div>
                <p className="hint">終わるまで、この画面を開いたままにしてください。</p>
                <button
                  type="button"
                  className="button button-outline button-full"
                  disabled={stopping}
                  onClick={() => {
                    stop.current = true
                    setStopping(true)
                  }}
                >
                  {stopping ? 'この写真が終わったら止めます…' : '途中で止める'}
                </button>
              </>
            )}

            {!running && done + failed > 0 && (
              <p className="notice" role="status">
                {done}枚を登録しました。
                {withoutAi > 0 &&
                  `うち${withoutAi}枚はAIで読み取れなかったため、名前なし・カテゴリ「${categoryLabel('other')}」で写真だけ登録しています。詳細の「AIで読み直す」か編集で補えます。`}
                {failed > 0 && `${failed}枚は保存できませんでした。`}
                {waiting > 0 && `${waiting}枚はまだ登録していません。`}
              </p>
            )}

            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}

            {blocked && (
              <>
                <p className="form-error" role="alert">
                  {blocked}残りの{waiting}枚をどうするか選んでください。
                </p>
                <button
                  type="button"
                  className="button button-full"
                  disabled={offline !== null}
                  onClick={() => run(waitingRows, false)}
                >
                  残りはAIなしで保存
                </button>
                <button
                  type="button"
                  className="button button-outline button-full"
                  onClick={() => setBlocked(null)}
                >
                  ここで止める
                </button>
              </>
            )}

            {!running && !blocked && waiting > 0 && (
              <>
                <button
                  type="button"
                  className="button button-accent button-full"
                  disabled={offline !== null}
                  onClick={() => run(waitingRows, true)}
                >
                  {done + failed > 0 ? `残りの${waiting}枚を保存` : `まとめて保存（${waiting}枚）`}
                </button>
                <p className="hint">
                  {repo.demo
                    ? 'デモでは、写真の送信も保存もしません。'
                    : `写真1枚につきAI認識を1回使います（1日${AI_DAILY_LIMIT}回まで、商品候補の検索と共通）。押すと、${AI_DISCLOSURE}`}
                </p>
              </>
            )}

            {!running && !blocked && failed > 0 && (
              <button
                type="button"
                className="button button-outline button-full"
                disabled={offline !== null}
                onClick={() =>
                  run(
                    rows.filter((r) => r.status === 'failed'),
                    true,
                  )
                }
              >
                保存できなかった{failed}枚をやり直す
              </button>
            )}

            {!running && done > 0 && (
              <a
                className={`button button-full ${finished ? 'button-accent' : 'button-outline'}`}
                href={link('/')}
              >
                クローゼットへ戻る
              </a>
            )}
          </div>
        </section>
      </div>
    </>
  )
}
