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
      (d) => active && setData(() => d),
      (e) => active && setError(errorMessage(e)),
    )
    return () => {
      active = false
    }
  }, [load, attempt])
  return {
    /** 読み込みが終わるまで undefined */
    data,
    error,
    setData,
    retry() {
      setError(null)
      setAttempt((n) => n + 1)
    },
  }
}
