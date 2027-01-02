/** 画面に戻ったとき、前回の読み込みからこれ以上たっていれば読み直す */
export const RELOAD_AFTER_MS = 5 * 60 * 1000

/** 読み込めていないあいだ、この間隔で試し直す。online イベントが届かない端末もあるため */
export const RETRY_EVERY_MS = 30 * 1000

/** 画面のデータを書き換えた回数。読み直しの途中で変わったかを見るために使う */
export function createRevision() {
  let count = 0
  return { bump: () => void count++, current: () => count }
}

/** loadedAt は前回の読み込みが済んだ時刻。まだ一度も済んでいなければ null */
export const needsReload = (loadedAt: number | null, now = Date.now()) =>
  loadedAt !== null && now - loadedAt >= RELOAD_AFTER_MS
