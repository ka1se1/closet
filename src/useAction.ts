import { useState } from 'react'
import { errorMessage } from './lib/errors'

/** 通信をともなう操作の、実行中とエラーの状態 */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return {
    busy,
    error,
    clear: () => setError(null),
    async run(action: () => Promise<unknown>) {
      setBusy(true)
      setError(null)
      try {
        await action()
      } catch (e) {
        setError(errorMessage(e))
      } finally {
        setBusy(false)
      }
    },
  }
}
