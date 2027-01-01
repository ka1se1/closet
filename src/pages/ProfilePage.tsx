import { useState, type FormEvent } from 'react'
import { Field, SelectWithCurrent } from '../components/parts'
import { errorMessage } from '../lib/errors'
import { formatDate } from '../lib/format'
import { useStore } from '../store'

const same = (values: string[]) => values.map((v): [string, string] => [v, v])
const GENDERS = same(['男性', '女性', 'その他'])
const SKELETONS = same(['ストレート', 'ウェーブ', 'ナチュラル'])
const PERSONAL_COLORS = same(['イエベ春', 'ブルベ夏', 'イエベ秋', 'ブルベ冬'])

function toNumber(label: string, value: string, max: number): number | null {
  if (!value.trim()) return null
  const n = Number(value)
  if (!(n > 0 && n <= max)) throw new Error(`${label}の値を確認してください。`)
  return n
}

export function ProfilePage({ onLogout }: { onLogout: () => void }) {
  const { data, email, repo, saveProfile } = useStore()
  const { profile, subscription } = data
  const [v, setV] = useState({
    display_name: profile.display_name ?? '',
    gender: profile.gender ?? '',
    height: profile.height_cm?.toString() ?? '',
    weight: profile.weight_kg?.toString() ?? '',
    skeleton_type: profile.skeleton_type ?? '',
    personal_color: profile.personal_color ?? '',
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (key: keyof typeof v) => (value: string) => setV((p) => ({ ...p, [key]: value }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await saveProfile({
        user_id: profile.user_id,
        display_name: v.display_name.trim() || null,
        gender: v.gender || null,
        height_cm: toNumber('身長', v.height, 300),
        weight_kg: toNumber('体重', v.weight, 500),
        skeleton_type: v.skeleton_type || null,
        personal_color: v.personal_color || null,
      })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <header className="closet-header">
        <h1 className="wordmark">PROFILE</h1>
      </header>

      <form className="form" onSubmit={submit} noValidate>
        <section>
          <Field label="表示名">
            <input
              type="text"
              autoComplete="nickname"
              value={v.display_name}
              onChange={(e) => set('display_name')(e.target.value)}
            />
          </Field>
          <Field label="性別">
            <SelectWithCurrent value={v.gender} onChange={set('gender')} options={GENDERS} />
          </Field>
          <div className="two-col">
            <Field label="身長（cm）">
              <input
                type="number"
                inputMode="decimal"
                step="any"
                value={v.height}
                onChange={(e) => set('height')(e.target.value)}
              />
            </Field>
            <Field label="体重（kg）">
              <input
                type="number"
                inputMode="decimal"
                step="any"
                value={v.weight}
                onChange={(e) => set('weight')(e.target.value)}
              />
            </Field>
          </div>
          <Field label="骨格タイプ">
            <SelectWithCurrent
              value={v.skeleton_type}
              onChange={set('skeleton_type')}
              options={SKELETONS}
            />
          </Field>
          <Field label="パーソナルカラー">
            <SelectWithCurrent
              value={v.personal_color}
              onChange={set('personal_color')}
              options={PERSONAL_COLORS}
            />
          </Field>
        </section>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="button button-full" disabled={busy}>
          {busy ? '保存しています…' : '保存する'}
        </button>
      </form>

      <section className="form account">
        <h2>アカウント</h2>
        <dl className="specs">
          <div>
            <dt>メール</dt>
            <dd>{email ?? '—'}</dd>
          </div>
          <div>
            <dt>プラン</dt>
            <dd>{(subscription?.plan ?? 'free') === 'free' ? '無料' : subscription?.plan}</dd>
          </div>
          {subscription?.renews_at && (
            <div>
              <dt>次回更新日</dt>
              <dd>{formatDate(subscription.renews_at)}</dd>
            </div>
          )}
        </dl>
        <button type="button" className="button button-outline button-full" onClick={onLogout}>
          {repo.demo ? 'デモを終了' : 'ログアウト'}
        </button>
      </section>
    </>
  )
}
