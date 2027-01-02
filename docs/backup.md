# バックアップと復元

`scripts/backup.mjs` で、`public` の全テーブルと Storage のファイルを手元に保存する。読み取り専用のAPIだけを使い、Supabase には何も書き込まない。

## 退避する

Node.js 24 で動く。追加のインストールは不要。

```sh
node scripts/backup.mjs --with-user-map                # 標準。テーブル + 写真 + 利用者のIDとメールの対応
node scripts/backup.mjs --with-user-map --dry-run      # 保存先と内容の確認だけ。通信しない
node scripts/backup.mjs --with-user-map --tables-only  # 写真を除く（軽い）
```

`--with-user-map` は必ず付ける。復元では元と同じIDの利用者を作る必要があり、どのIDが誰かの対応がないと、別のプロジェクトに戻せない。

トークンは、環境変数 `SUPABASE_ACCESS_TOKEN`、なければ `~/.supabase/access-token` から読む。画面にも保存ファイルにも出さない。

月1回の定期実行（下の「自動実行」）のほか、次の作業の前にも手で実行する。

- マイグレーションの適用
- 大量の編集・削除

無料プランは、使われない状態が続くとプロジェクトが停止されることがある。再開の期限や条件は変わりうるので、長く使わないときは事前に退避し、管理画面で確かめる。

### 自動実行

この環境（Muse側）で月1回の定期実行を設定し、`~/closet-backups` に保存する運用にする。

GitHub Actions での定期バックアップは採用しない。理由は次の2つ。

- 持ち物や体格、メールアドレスなどの個人データを含むバックアップが、成果物（artifact）として GitHub に残る。
- Management API のトークンを GitHub Secrets に置く必要がある。

### 保存されるもの

既定の保存先は `~/closet-backups/<プロジェクト>-<日時>/`。持ち物や体格などの個人情報を含むため、公開リポジトリの中には保存できないようにしてある。

| ファイル | 内容 |
| --- | --- |
| `tables/<テーブル>.json` | 全行（全ユーザー分） |
| `storage/<バケット>/…` | 写真などのファイル |
| `manifest.json` | 件数、取得できなかったファイル、SHA-256 |
| `auth-users.json` | `--with-user-map` のときだけ。利用者のID・メールアドレス・作成日時。復元で使う |

名前が `.partial` で終わるフォルダは、途中で止まったもの。復元には使わない。

`item` バケットを非公開にしたあとは、写真の退避に環境変数 `SUPABASE_SECRET_KEY` も必要になる。この鍵は RLS を越えるので、実行するときだけ設定し、ファイルには書かない。

### 保存されないもの

- パスワードなどの認証情報（利用者は作り直しになる）
- スキーマとポリシー（`supabase/migrations/` が記録。0001 はダンプではなく書き起こし）
- Edge Function の設定、Auth の設定、鍵

## 復元する

**本番への復元は未実施。** 先に別の空プロジェクトで試すこと。

2027-01-01 のバックアップでは、次を確認済み。manifest の SHA-256 が全ファイルと一致すること、テーブル件数が manifest と一致すること、参照先（利用者・ブランド・服・コーデ）がバックアップ内にそろっていること、写真ファイルが服の `image_path` 分そろっていること。さらに、本番DB上に一時テーブルを作って全テーブルを `json_populate_recordset` で入れ直し、件数が manifest と一致することを確認してからロールバックした（本番データは変更していない）。新しいプロジェクトへの通し復元（利用者作成・Storage への再アップロード含む）は未実施。

1. スキーマを用意する。新しいプロジェクトなら `0001` から `0008`（最新）までを番号順に適用する。写真を入れる `item` バケットも 0001 で作られる。0003 より前のバックアップを戻すときは、0002 まで適用してデータを入れ、残りを適用する。
2. 利用者を用意する。すべての行が `auth.users` の ID を参照しているため、**元と同じ ID** が必要。新しいプロジェクトでは、`auth-users.json` の対応を見ながら、ID を指定して利用者を作る（Auth の管理API `createUser` の `id`）。
3. 次の順にテーブルを入れる。参照される側が先。

   `profiles`, `brands`, `closet_items`, `item_tags`, `outfits`, `outfit_items`, `wear_logs`, `ai_recommendations`, `friend_links`, `try_ons`

   ```sql
   -- $json$ と $json$ の間に、tables/closet_items.json の中身を貼る
   insert into public.closet_items
   select * from json_populate_recordset(null::public.closet_items, $json$ [ … ] $json$)
   on conflict do nothing;
   ```

   - `on conflict do nothing` は、すでにある行を変えない。一部だけ消えたときの復旧にも使える。
   - `ai_recognition_usage.json` は戻さなくてよい。AI認識の1日の回数を数えるだけのテーブルで、空から始めても困らない。
   - 0004 より前のバックアップにある `subscriptions.json` は、もう使わないテーブルなので戻さない。
   - `friend_links` に 0005 より前の行があれば、新しい制約に合わないので戻さず、招待し直す。
   - `profiles` は利用者を作った時点で行ができるので、中身を戻すには `update` するか、その行を確認してから置き換える。
   - 0003 より前のバックアップの `closet_items` には `wear_count_base` がない。0003 を適用する**前**に入れる。
   - 0008 より前のバックアップの `closet_items` には、削除した購入情報（`purchase_price` など）が残っている。0008 のあとに上のSQLで入れれば、列がないので読み飛ばされ、戻らない。
   - `wear_logs` を入れると着用回数は数え直されるが、`wear_count_base` も一緒に戻していれば二重にはならない。
4. 写真を、`storage/item/` の中と同じパスで `item` バケットへ上げる。
5. `manifest.json` の件数と、次の結果を比べる。アプリで写真と着用回数も見る。

   ```sql
   select count(*) from public.closet_items;
   ```
