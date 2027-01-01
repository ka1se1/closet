import { useRef, useState, type FormEvent } from 'react'
import { formatDate } from '../lib/format'
import { inviteUrl, parseInviteInput } from '../lib/sharing'
import type { Invite, Partner } from '../lib/types'
import { useHref, useStore, useToast } from '../store'
import { useAction } from '../useAction'
import { useLoad } from '../useLoad'
import { ConfirmDialog, Field } from './parts'

/** 共有で見える範囲。0005_sharing.sql のビューの列と合わせる */
export const SharingScope = () => (
  <dl className="scope">
    <dt>お互いに見えるもの</dt>
    <dd>
      表示名、服（名前・写真・カテゴリ・色・季節・サイズ・お気に入り・着用回数と最終着用日）、コーデの名前と場面、着た日
    </dd>
    <dt>見えないもの</dt>
    <dd>購入価格・購入場所・購入日、評価、素材や気温の目安、体型などのプロフィール、着た場所や予定</dd>
  </dl>
)

export function SharingSection() {
  const { repo } = useStore()
  const { data, error, retry, setData } = useLoad(repo.loadSharing)
  const toast = useToast()
  const create = useAction()
  const removal = useAction()
  const [target, setTarget] = useState<Partner | null>(null)
  const name = target?.display_name || 'パートナー'

  /** 相手の表示名は変わりうるので、一覧は消した分だけ手元で外す */
  async function removeLink(id: string) {
    await repo.deleteLink(id)
    setData((d) => d && {
      partners: d.partners.filter((p) => p.link_id !== id),
      invites: d.invites.filter((i) => i.id !== id),
    })
  }

  return (
    <section className="form sharing" aria-labelledby="sharing-title">
      <h2 id="sharing-title">共有</h2>
      <p className="hint">
        招待した相手と、お互いのクローゼットを見られるようにします。見るだけで、変更はできません。
      </p>
      <SharingScope />

      {error ? (
        <>
          <p className="form-error" role="alert">
            {error}
          </p>
          <button type="button" className="button button-outline button-full" onClick={retry}>
            もう一度読み込む
          </button>
        </>
      ) : !data ? (
        <p className="hint" role="status">
          読み込んでいます…
        </p>
      ) : (
        <>
          <h3>パートナー</h3>
          {data.partners.length > 0 ? (
            <ul>
              {data.partners.map((p) => (
                <PartnerRow
                  key={p.link_id}
                  partner={p}
                  onRemove={() => {
                    removal.clear()
                    setTarget(p)
                  }}
                />
              ))}
            </ul>
          ) : (
            <p className="hint">まだ共有している相手はいません。</p>
          )}

          <h3>招待する</h3>
          {data.invites.map((i) => (
            <InviteRow key={i.id} invite={i} onCancel={() => removeLink(i.id)} />
          ))}
          {create.error && (
            <p className="form-error" role="alert">
              {create.error}
            </p>
          )}
          <button
            type="button"
            className="button button-outline button-full"
            disabled={create.busy}
            onClick={() =>
              create.run(async () => {
                const invite = await repo.createInvite()
                setData((d) => d && { ...d, invites: [invite, ...d.invites] })
              })
            }
          >
            {create.busy ? '作っています…' : '招待リンクを作る'}
          </button>
          <p className="hint">
            リンクは7日間、1人だけが使えます。知っている人は誰でも使えるので、相手にだけ送ってください。
          </p>

          <h3>招待を受け取ったとき</h3>
          <CodeForm />
        </>
      )}

      {target && (
        <ConfirmDialog
          title="共有をやめますか？"
          body={`「${name}」との共有を解除します。お互いのクローゼットが見えなくなります。服や記録は消えません。もう一度共有するには、新しい招待が必要です。`}
          confirmLabel="共有をやめる"
          busyLabel="解除しています…"
          busy={removal.busy}
          error={removal.error}
          onConfirm={() =>
            removal.run(async () => {
              await removeLink(target.link_id)
              setTarget(null)
              toast('共有を解除しました。')
            })
          }
          onClose={() => setTarget(null)}
        />
      )}
    </section>
  )
}

function PartnerRow({ partner, onRemove }: { partner: Partner; onRemove: () => void }) {
  const link = useHref()
  const name = partner.display_name || 'パートナー'
  return (
    <li className="log-row">
      <a href={link(`/partner/${partner.user_id}`)}>
        <span className="log-text">
          <span>{name}</span>
          <small>{formatDate(partner.accepted_at)} から共有中・クローゼットを見る</small>
        </span>
      </a>
      <button
        type="button"
        className="text-link"
        aria-label={`「${name}」との共有を解除`}
        onClick={onRemove}
      >
        解除
      </button>
    </li>
  )
}

function InviteRow({ invite, onCancel }: { invite: Invite; onCancel: () => Promise<void> }) {
  const { demo } = useStore().repo
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const { busy, error, run } = useAction()
  const [openedAt] = useState(() => Date.now())
  const expired = new Date(invite.expires_at).getTime() <= openedAt

  async function copy() {
    try {
      await navigator.clipboard.writeText(inviteUrl(invite.code, demo))
      toast('招待リンクをコピーしました。')
    } catch {
      // 権限がない・対応していないときは、手でコピーできるよう選択しておく
      input.current?.select()
      toast('コピーできませんでした。選択されたリンクを手でコピーしてください。')
    }
  }

  return (
    <div>
      {expired ? (
        <p className="hint">期限切れの招待リンク</p>
      ) : (
        <div className="copy-row">
          <Field label={`招待リンク（${formatDate(invite.expires_at)} まで）`}>
            <input
              ref={input}
              type="text"
              readOnly
              value={inviteUrl(invite.code, demo)}
              onFocus={(e) => e.target.select()}
            />
          </Field>
          <button type="button" className="button" onClick={copy}>
            コピー
          </button>
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        className="text-link hint"
        style={{ margin: 0 }}
        disabled={busy}
        onClick={() => run(onCancel)}
      >
        {expired ? '一覧から消す' : 'この招待を取り消す'}
      </button>
    </div>
  )
}

/** 承認の前に内容を読んでもらうため、ここでは承認せず招待の画面へ進む */
function CodeForm() {
  const link = useHref()
  const [value, setValue] = useState('')
  const [invalid, setInvalid] = useState(false)
  function submit(e: FormEvent) {
    e.preventDefault()
    const code = parseInviteInput(value)
    setInvalid(!code)
    if (code) window.location.hash = link(`/invite/${code}`)
  }
  return (
    <form onSubmit={submit} noValidate>
      <div className="copy-row">
        <Field label="招待リンクまたはコード">
          <input
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </Field>
        <button type="submit" className="button">
          確認
        </button>
      </div>
      {invalid && (
        <p className="form-error" role="alert">
          招待リンクかコードを、途中で切れないようにすべて貼り付けてください。
        </p>
      )}
    </form>
  )
}
