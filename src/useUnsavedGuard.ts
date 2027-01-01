import { useCallback, useEffect, useRef } from 'react'

const MESSAGE =
  '保存していない変更があります。この画面を離れると、入力した内容は消えます。離れますか？'

/** この画面から離れるリンクか。別のタブで開く操作、外部リンク、同じ画面へのリンクは含めない */
function leavesPage(e: MouseEvent): boolean {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false
  const a = e.target instanceof Element ? e.target.closest('a') : null
  const href = a?.getAttribute('href')
  return !!href?.startsWith('#') && a?.target !== '_blank' && href !== window.location.hash
}

/**
 * 未保存の変更があるあいだ、画面内のリンクと、再読み込み・タブを閉じる操作の前に確認する。
 * 保存に成功したら、移動する前に、返り値の関数を呼んで解除する
 */
export function useUnsavedGuard(dirty: boolean): () => void {
  const released = useRef(false)

  useEffect(() => {
    if (!dirty) return
    const onClick = (e: MouseEvent) => {
      if (released.current || !leavesPage(e) || window.confirm(MESSAGE)) return
      e.preventDefault()
      e.stopPropagation()
    }
    const onUnload = (e: BeforeUnloadEvent) => {
      if (released.current) return
      e.preventDefault()
      e.returnValue = true // preventDefault だけでは確認を出さない、古いブラウザのため
    }
    document.addEventListener('click', onClick, true)
    window.addEventListener('beforeunload', onUnload)
    return () => {
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('beforeunload', onUnload)
    }
  }, [dirty])

  return useCallback(() => {
    released.current = true
  }, [])
}
