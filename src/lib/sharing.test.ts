import { expect, it } from 'vitest'
import { parseHash } from './router'
import { isInviteCode, newInviteCode, parseInviteInput } from './sharing'

it('招待コードは毎回違い、DB の制約に合う', () => {
  const codes = Array.from({ length: 50 }, newInviteCode)
  expect(new Set(codes).size).toBe(50)
  for (const code of codes) expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/)
})

it('リンクの貼り付けからコードを取り出し、リンクを開いても同じコードになる', () => {
  const code = newInviteCode()
  for (const input of [code, ` ${code}\n`, `https://ka1se1.github.io/closet/#/invite/${code}`, `これ https://x/#/invite/${code} 見てね`]) {
    expect(parseInviteInput(input)).toBe(code)
  }
  for (const input of ['', 'abc', `${code}!`, 'https://x/#/invite/abc']) expect(parseInviteInput(input)).toBeNull()
  expect(parseHash(`#/invite/${code}`)).toEqual({ page: 'invite', code, demo: false })
  expect(parseHash('#/demo/partner/p1')).toEqual({ page: 'partner', id: 'p1', demo: true })
  expect(isInviteCode('a'.repeat(129))).toBe(false)
})
