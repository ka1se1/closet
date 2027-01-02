import { useEffect, useState } from 'react'
import { errorMessage } from './lib/errors'

/** 画面を開いたときに一度だけ読み込む。load は useCallback などで固定して渡す */
export function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    load().then(
      (d) => {
        if (!active) return
        setData(() => d)
        setError(null)
      },
      (e) => active && setError(errorMessage(e)),
    )
    return () => {
      active = false
    }
  }, [load, attempt])
  return {
    /** 読み込みが終わるまで undefined */
    data,
    /** 読み直しに失敗しても（途中でオフラインになったなど）、表示中のものがあれば null */
    error: data === undefined ? error : null,
    setData,
    retry() {
      setError(null)
      setAttempt((n) => n + 1)
    },
  }
}
