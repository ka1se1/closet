# バックアップと復元

`scripts/backup.mjs` で、`public` の全テーブルと Storage のファイルを手元に保存する。読み取り専用のAPIだけを使い、Supabase には何も書き込まない。自動実行は設定していない。

## 退避する

Node.js 24 で動く。追加のインストールは不要。

```sh
node scripts/backup.mjs --dry-run      # 保存先と内容の確認だけ。通信しない
node scripts/backup.mjs                # テーブル + 写真
node scripts/backup.mjs --tables-only  # テーブルだけ（軽い）
node scripts/backup.mjs --with-user-map  # 利用者のIDとメールの対応も保存
```

トークンは、環境変数 `SUPABASE_ACCESS_TOKEN`、なければ `~/.supabase/access-token` から読む。画面にも保存ファイルにも出さない。

目安は月1回と、次の作業の前。

- マイグレーションの適用
- 大量の編集・削除

無料プランは、使われない状態が続くとプロジェクトが停止されることがある。再開の期限や条件は変わりうるので、長く使わないときは事前に退避し、管理画面で確かめる。

### 保存されるもの

既定の保存先は `~/closet-backups/<プロジェクト>-<日時>/`。持ち物や体格などの個人情報を含むため、公開リポジトリの中には保存できないようにしてある。

| ファイル | 内容 |
| --- | --- |
| `tables/<テーブル>.json` | 全行（全ユーザー分） |
| `storage/<バケット>/…` | 写真などのファイル |
| `manifest.json` | 件数、取得できなかったファイル、SHA-256 |
| `auth-users.json` | `--with-user-map` のときだけ。IDとメールアドレス |

名前が `.partial` で終わるフォルダは、途中で止まったもの。復元には使わない。

`item` バケットを非公開にしたあとは、写真の退避に環境変数 `SUPABASE_SECRET_KEY` も必要になる。この鍵は RLS を越えるので、実行するときだけ設定し、ファイルには書かない。

### 保存されないもの

- パスワードなどの認証情報（利用者は作り直しになる）
- スキーマとポリシー（`supabase/migrations/` が記録。0001 はダンプではなく書き起こし）
- Edge Function の設定、Auth の設定、鍵

## 復元する

**本番では未実施。** 先に別の空プロジェクトで試すこと。

1. スキーマを用意する。新しいプロジェクトなら `0001` から `0005` までを番号順に適用する。0003 より前のバックアップを戻すときは、0002 まで適用してデータを入れ、残りを適用する。
2. 利用者を用意する。すべての行が `auth.users` の ID を参照しているため、**元と同じ ID** が必要。新しいプロジェクトでは、ID を指定して利用者を作る（Auth の管理API `createUser` の `id`）。
3. 次の順にテーブルを入れる。参照される側が先。

   `profiles`, `brands`, `closet_items`, `item_tags`, `outfits`, `outfit_items`, `wear_logs`, `ai_recommendations`, `friend_links`, `try_ons`

   ```sql
   -- $json$ と $json$ の間に、tables/closet_items.json の中身を貼る
   insert into public.closet_items
   select * from json_populate_recordset(null::public.closet_items, $json$ [ … ] $json$)
   on conflict do nothing;
   ```

   - `on conflict do nothing` は、すでにある行を変えない。一部だけ消えたときの復旧にも使える。
   - 0004 より前のバックアップにある `subscriptions.json` は、もう使わないテーブルなので戻さない。
   - `friend_links` に 0005 より前の行があれば、新しい制約に合わないので戻さず、招待し直す。
   - `profiles` は利用者を作った時点で行ができるので、中身を戻すには `update` するか、その行を確認してから置き換える。
   - 0003 より前のバックアップの `closet_items` には `wear_count_base` がない。0003 を適用する**前**に入れる。
   - `wear_logs` を入れると着用回数は数え直されるが、`wear_count_base` も一緒に戻していれば二重にはならない。
4. 写真を、`storage/item/` の中と同じパスで `item` バケットへ上げる。
5. `manifest.json` の件数と、次の結果を比べる。アプリで写真と着用回数も見る。

   ```sql
   select count(*) from public.closet_items;
   ```
