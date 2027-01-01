// Supabase のデータと写真を手元に退避する。使い方は docs/backup.md を参照。
//
// 読み取り専用のAPIだけを使い、プロジェクトには何も書き込まない。
// トークンやキーは、画面にも保存するファイルにも出さない。

import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const DEFAULT_REF = 'iieewuqomlyzpuywgais'
const PAGE = 200 // 1回の応答が大きくなりすぎないようにする行数（embedding が1行で約20KB）
const REPO = fileURLToPath(new URL('..', import.meta.url))

const HELP = `Supabase のデータ（public の全テーブル）と Storage のファイルを退避します。

使い方:
  node scripts/backup.mjs [オプション]

オプション:
  --tables-only        テーブルだけを退避し、Storage のファイルは取得しない
  --with-user-map      利用者のIDとメールアドレスの対応も保存する（個人情報）
  --out <dir>          保存先の親フォルダ（既定: ~/closet-backups）
  --project-ref <ref>  対象のプロジェクト（既定: ${DEFAULT_REF}）
  --dry-run            設定と実行内容だけを表示する（通信せず、トークンも読まない）
  --help               この説明を表示する

トークン（Management API）:
  環境変数 SUPABASE_ACCESS_TOKEN、なければ ~/.supabase/access-token を読みます。

非公開バケットのファイルも退避するときだけ、環境変数 SUPABASE_SECRET_KEY が必要です。`

class UserError extends Error {}

function readOptions() {
  try {
    return parseArgs({
      options: {
        'tables-only': { type: 'boolean', default: false },
        'with-user-map': { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false },
        help: { type: 'boolean', default: false },
        out: { type: 'string', default: join(homedir(), 'closet-backups') },
        'project-ref': { type: 'string', default: DEFAULT_REF },
      },
    }).values
  } catch (e) {
    throw new UserError(`${e.message}\n\n${HELP}`)
  }
}

async function readToken() {
  const fromEnv = process.env.SUPABASE_ACCESS_TOKEN?.trim()
  if (fromEnv) return fromEnv
  const file = join(homedir(), '.supabase', 'access-token')
  const token = await readFile(file, 'utf8').then(
    (s) => s.trim(),
    () => '',
  )
  if (!token) {
    throw new UserError(`トークンがありません。SUPABASE_ACCESS_TOKEN か ${file} を用意してください。`)
  }
  return token
}

function createClient(ref, token) {
  return async function query(sql) {
    const res = await fetch(
      `https://api.supabase.com/v1/projects/${ref}/database/query/read-only`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: sql }),
        signal: AbortSignal.timeout(60_000),
      },
    )
    if (!res.ok) {
      const hint =
        res.status === 401 || res.status === 403 ? '（トークンの期限か権限を確認してください）' : ''
      // 応答の本文にはSQLなどが含まれるので、状態だけを出す
      throw new UserError(`Management API がエラーを返しました: HTTP ${res.status}${hint}`)
    }
    return res.json()
  }
}

const ident = (name) => `"${name.replaceAll('"', '""')}"`

async function dumpTables(query, save) {
  // RLS が効く権限で読むと、エラーにならず0件になる。空のバックアップを防ぐため先に確かめる
  const [role] = await query(
    'select rolbypassrls or rolsuper as ok from pg_catalog.pg_roles where rolname = current_user',
  )
  if (!role?.ok) throw new UserError('RLS を越えて読める権限ではないため、中止しました。')

  const tables = await query(`
    select c.relname as name,
      coalesce((
        select json_agg(a.attname order by k.n)
        from pg_catalog.pg_index i
        cross join lateral unnest(i.indkey::int2[]) with ordinality as k(attnum, n)
        join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum
        where i.indrelid = c.oid and i.indisprimary
      ), '[]'::json) as pk
    from pg_catalog.pg_class c
    where c.relnamespace = 'public'::pg_catalog.regnamespace and c.relkind in ('r', 'p')
    order by c.relname`)
  if (tables.length === 0) throw new UserError('public スキーマにテーブルが見つかりません。')

  const counts = {}
  for (const { name, pk } of tables) {
    const from = `public.${ident(name)}`
    const order = pk.length > 0 ? pk.map(ident).join(', ') : 'ctid'
    const count = async () => Number((await query(`select count(*)::int as n from ${from}`))[0].n)
    const before = await count()
    const rows = []
    while (rows.length < before) {
      const page = await query(
        `select to_jsonb(t) as row from ${from} t order by ${order} limit ${PAGE} offset ${rows.length}`,
      )
      if (page.length === 0) break
      rows.push(...page.map((r) => r.row))
    }
    // 取得中に増減すると、ページの境目で抜けや重複が起こりうる
    if (rows.length !== before || (await count()) !== before) {
      throw new UserError(`${name}: 取得中に件数が変わりました。もう一度実行してください。`)
    }
    await save(`tables/${name}.json`, JSON.stringify(rows, null, 1))
    counts[name] = rows.length
    console.log(`  ${name}: ${rows.length}件`)
  }
  return counts
}

async function dumpStorage(query, save, ref) {
  const objects = await query(`
    select o.bucket_id as bucket, o.name, b.public
    from storage.objects o join storage.buckets b on b.id = o.bucket_id
    order by o.bucket_id, o.name`)
  const secret = process.env.SUPABASE_SECRET_KEY?.trim()
  const failed = []
  let saved = 0
  for (const { bucket, name, public: isPublic } of objects) {
    const path = [bucket, ...name.split('/')].map(encodeURIComponent).join('/')
    try {
      if (!isPublic && !secret) throw new Error('非公開バケット（SUPABASE_SECRET_KEY が必要）')
      const res = await fetch(
        `https://${ref}.supabase.co/storage/v1/object/${isPublic ? 'public/' : ''}${path}`,
        {
          headers: isPublic ? {} : { apikey: secret, Authorization: `Bearer ${secret}` },
          signal: AbortSignal.timeout(60_000),
        },
      )
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      await save(`storage/${bucket}/${name}`, Buffer.from(await res.arrayBuffer()))
      saved++
    } catch (e) {
      failed.push(`${bucket}/${name}`)
      console.error(`  取得できません: ${bucket}/${name}: ${e.message}`)
    }
  }
  console.log(`  ファイル: ${saved} / ${objects.length}件`)
  return { total: objects.length, saved, failed }
}

async function main() {
  const options = readOptions()
  if (options.help) {
    console.log(HELP)
    return
  }
  const ref = options['project-ref']
  if (!/^[a-z]{20}$/.test(ref)) throw new UserError('--project-ref は英小文字20文字です。')

  const parent = resolve(options.out)
  const inside = relative(REPO, parent)
  if (!inside.startsWith('..') && resolve(REPO, inside) === parent) {
    throw new UserError(
      '保存先がリポジトリの中です。公開リポジトリに個人のデータが入らないよう、別の場所にしてください。',
    )
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
  const target = join(parent, `${ref}-${stamp}`)

  console.log(`対象: ${ref}`)
  console.log(`保存先: ${target}`)
  console.log(`内容: public の全テーブル${options['tables-only'] ? '' : ' + Storage のファイル'}`)
  if (options['with-user-map']) console.log('利用者のIDとメールアドレスの対応も保存します。')
  if (options['dry-run']) {
    console.log('--dry-run のため、ここで終わります。通信も保存もしていません。')
    return
  }

  const query = createClient(ref, await readToken())
  // 途中で止まったものを完成品と取り違えないよう、終わってから正式な名前にする
  const work = `${target}.partial`
  if (existsSync(target) || existsSync(work)) throw new UserError('同じ名前の保存先があります。')
  await mkdir(work, { recursive: true, mode: 0o700 })
  const files = {}
  async function save(path, content) {
    const file = resolve(work, path)
    // Storage のファイル名に .. などが含まれていても、保存先の外へは書かない
    if (!file.startsWith(work + sep)) throw new Error('保存先の外を指す名前です')
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    await writeFile(file, content, { mode: 0o600 })
    files[path] = createHash('sha256').update(content).digest('hex')
  }

  console.log('テーブル:')
  const tables = await dumpTables(query, save)
  if (options['with-user-map']) {
    const users = await query('select id, email, created_at from auth.users order by created_at')
    await save('auth-users.json', JSON.stringify(users, null, 1))
  }
  let storage = null
  if (!options['tables-only']) {
    console.log('Storage:')
    storage = await dumpStorage(query, save, ref)
  }
  await writeFile(
    join(work, 'manifest.json'),
    JSON.stringify(
      { project_ref: ref, created_at: new Date().toISOString(), tables, storage, sha256: files },
      null,
      2,
    ),
    { mode: 0o600 },
  )
  await rename(work, target)
  if (storage?.failed.length) {
    throw new UserError(
      `保存しましたが、取得できなかったファイルが${storage.failed.length}件あります（manifest.json の storage.failed）。`,
    )
  }
  console.log('完了しました。')
}

main().catch((e) => {
  // 想定外のエラーも、通信内容を含みうる詳細は出さず種類だけを伝える
  console.error(e instanceof UserError ? e.message : `失敗しました: ${e.name}: ${e.cause?.code ?? e.message}`)
  process.exitCode = 1
})
