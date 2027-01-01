# CLOSET

手持ちの服を登録・検索し、コーデの提案を見返すための個人用Webアプリ。スマートフォン（幅390px）を基準に作っている。

Vite + React + TypeScript の静的サイトで、データと認証は Supabase を使う。

## 開発

```sh
npm ci
npm run dev        # http://localhost:5173/closet/
npm run typecheck
npm test
npm run lint
npm run build      # dist/ に出力
```

`#/demo` を開くと、ログインせずにデモデータで全画面を確認できる（保存はできない）。アイテム名は実物に合わせてあるが、着用回数・価格・スコアなどの数値は仮のもの。

### 構成

| 場所 | 内容 |
| --- | --- |
| `src/App.tsx` | 認証状態と画面の出し分け、トースト |
| `src/pages/` | 一覧・詳細・フォーム・コーデ・プロフィール・ログイン |
| `src/components/` | 下部タブ、画像、アイコンなどの共通部品 |
| `src/store.ts` | 画面から使うデータと操作 |
| `src/lib/repo.ts` | Supabase への読み書き |
| `src/lib/demo.ts` | デモ用データ（`repo.ts` と同じ形） |
| `src/lib/router.ts` | ハッシュルーティング |
| `supabase/migrations/` | DBの変更履歴 |

`src/lib/database.types.ts` は Supabase の生成ファイル。手で編集せず、補足の型は `src/lib/types.ts` に書く。

## デプロイ

`main` への push で GitHub Actions（`.github/workflows/deploy.yml`）がテストとビルドを行い、GitHub Pages に公開する。

- リポジトリ名は `closet` を前提にしている。変える場合は `vite.config.ts` の `base` も変える。
- 初回は Settings > Pages > Source を「GitHub Actions」にしておく。ワークフローからの自動有効化は、標準の `GITHUB_TOKEN` では権限不足で失敗することがある。

## Supabase

- 接続先と publishable key は `src/lib/config.ts` にある。publishable key は公開前提の値で、データは RLS で守る。secret key / service_role key はリポジトリに置かない。
- 認証はメールアドレスとパスワード。公開サインアップは使わず、アプリにも登録画面はない。
- パスワード再設定メールを使うには、Authentication > URL Configuration の Redirect URLs に公開URL（`https://<owner>.github.io/closet/`）を登録する。ローカルで試すなら `http://localhost:5173/closet/` も加える。
- 写真は Storage の `item` バケットの `{user_id}/{item_id}/{timestamp}.jpg` に置き、`closet_items.image_path` にパスを保存する。表示は `image_path`、`image_url` の順に優先する。

### マイグレーション

- `0001_baseline_schema.sql` は改修前のスキーマの記録。**既存環境には適用しない。** 実DBの確認結果から書き起こしたもので、ダンプではない（未確認の点はファイル冒頭を参照）。
- `0002_s_tier_hardening.sql` が適用する変更。SQL Editor に全文を貼るか、次のように実行する。

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0002_s_tier_hardening.sql
```

全体が1つのトランザクションで、再実行しても同じ結果になる。想定外のポリシーが残っていると例外で止まり、変更はすべて取り消される。

**フロントは `image_path` 列を読むため、0002 を適用してから公開すること。** 適用後に型を再生成する。

```sh
npx supabase gen types typescript --project-id <project-ref> > src/lib/database.types.ts
```

## 次の本命機能: 写真から商品情報を取り込む

このアプリの核になる構想。服を撮るだけで、登録がほぼ終わる状態を目指す。

1. 写真をAIで認識する（カテゴリ・色・ブランド・特徴）
2. 該当しそうな商品ページの候補を出す
3. 本人が候補を選び、内容を確認する
4. 名前・ブランド・価格・画像を取り込んで保存する

### 先に作るもの: URL貼り付け取り込み

3と4は「商品ページのURLから情報を取る」処理で、写真認識がなくても単独で役に立つ。そこで、URLの貼り付けから始める。

- 商品ページの JSON-LD（`Product`）と OG タグを読み、フォームに入力する。保存前に必ず本人が確認し、取得できなければ手入力に進む。
- ブラウザからは CORS で他サイトを読めないため、Supabase Edge Function で取得する。
- 任意のURLをサーバーに取得させる機能なので、ログイン必須とし、SSRF対策を入れる（https のみ、内部・プライベートアドレスの拒否をリダイレクト先でも行う、サイズと時間の上限）。

**今回は実装していない。** Edge Function のデプロイと SSRF 対策まで含めると、復活に必要な範囲（Sティア）を圧迫するため。

### 受け皿

| 場所 | 使い道 |
| --- | --- |
| `closet_items.original_url` | 取り込み元の商品ページ。今も手入力で保存できる |
| `closet_items.name` / `brand_id` / `purchase_price` / `image_url`, `image_path` | 取り込んだ商品情報 |
| `item_tags.source` / `confidence` | タグの由来（AI・取り込み・手入力）と確信度。`source` の既定値は `ai` なので、AI以外は明示する |
| `closet_items.embedding`（`vector(1536)`） | 候補の照合や、似た服の検索 |
| 追加フォーム冒頭の「写真と商品ページ」 | 取り込みの操作を置く場所。結果は下の各項目へ入れる |

スキーマの変更なしで始められる見込み。アプリ側は、タグの保存（`SaveItemInput` と `repo.ts` の `saveItem`）を足す必要がある。

## 既知の制約

- `item` バケットは public のまま。写真のURLを知っていれば、ログインしなくても閲覧できる。
- 友達共有・AI試着・課金は未実装。`friend_links` と `try_ons` のテーブルはあるが、画面はない。
- 0002 で `friend_links` の当事者と招待コードを変更不可にした。友達共有を作るときは、招待を承認する方法を別に設計する。
- アイテムの保存中に通信が切れると、使われない写真が Storage に残ることがある（保存済みの写真を誤って消さないため）。
- コーデの手動作成、着用の記録、タグの編集はまだない。
- 一覧はまとめて読み込む。Supabase の既定では1回に1000件が上限。
