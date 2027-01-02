// ブランド・モデル名のヒント。フォームの中だけで持ち、保存はしない。

/** ヒントの長さ（文字数）。recognize-item と find-product の上限と同じにする */
export const MAX_HINT = 60

/**
 * 入力されたヒントを、送れる形に整える。改行や見えない文字は空白にし、引用符と括弧の類は、
 * AIへの指示や検索語の区切りと紛れるので除く。同じ処理を Edge Function でも行う
 */
export function cleanHint(input: string): string {
  const s = input.replace(/[\p{Cc}\p{Cf}\s"`\\<>{}[\]]+/gu, ' ').trim()
  return [...s].slice(0, MAX_HINT).join('').trim() // 絵文字などの途中で切らない
}
