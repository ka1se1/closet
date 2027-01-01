# 写真のAI認識の設定手順

服の写真から、名前・カテゴリ・色・ブランドなどの候補を入れる機能。Google の Gemini API を使うので、APIキーの設定が要る。設定が終わるまで「AIで認識」を押すと「まだ設定されていません」と出て、手で入力して保存できる。

## 始める前に

- **写真が Google に送られる。** 「AIで認識」を押したときだけ、長辺1200pxに縮小した写真（位置情報などは取り除いたもの）が Gemini API に送信される。無料枠では、送った内容が Google のサービス改善に使われることがある。人の顔や個人情報が写った写真は避け、最新の扱いは [利用規約](https://ai.google.dev/gemini-api/terms) で確かめる。
- **APIキーは Supabase の Secrets にだけ置く。** チャット・リポジトリ・フロントのコード（`src/`）・スクリーンショットに残さない。漏れたら、すぐに Google AI Studio で削除して作り直す。
- **費用。** 無料枠の回数や対象のモデルは変わることがあり、Google 側で課金を有効にしていると、使った分が請求されうる。[料金](https://ai.google.dev/gemini-api/docs/pricing)を確かめ、課金を有効にするなら予算の通知も設定する。アプリ側でも、1人1日20回（日本時間の0時に戻る）の上限を付けている。

## 1. APIキーを作る

1. [Google AI Studio の API Keys](https://aistudio.google.com/api-keys) を開き、Google アカウントでログインする。
2. 「Create API key（APIキーを作成）」を押し、プロジェクトを選ぶか新しく作る。
3. 表示されたキーをコピーする。

## 2. Supabase にキーを設定する

回数制限のマイグレーション（`supabase/migrations/0006_ai_recognition.sql`）の適用と、Edge Function `recognize-item` のデプロイ（`verify_jwt` 有効）は済んでいる。残っているのはキーの設定だけ。

1. [Edge Functions の Secrets](https://supabase.com/dashboard/project/iieewuqomlyzpuywgais/functions/secrets) に、次の値を入れて保存する。

   | 名前 | 必須 | 内容 |
   | --- | --- | --- |
   | `GEMINI_API_KEY` | はい | 手順1のキー |
   | `GEMINI_MODEL` | いいえ | 使うモデル。既定は `gemini-3.8-flash` |
   | `GEMINI_FALLBACK_MODEL` | いいえ | `GEMINI_MODEL` が混雑などで使えないときの代わり。既定は `gemini-3.5-flash-lite`。空にするか `GEMINI_MODEL` と同じにすると、代えない |
   | `AI_RECOGNITION_DAILY_LIMIT` | いいえ | 1人1日の回数。既定は `20`、`0` で停止 |

Secrets を変えたときは、デプロイし直さなくてよい（関数が要求のたびに読む）。

関数自体を直してデプロイし直すときは、`verify_jwt` を既定（有効）のままにする。

```sh
npx supabase functions deploy recognize-item --project-ref iieewuqomlyzpuywgais
```

### モデルを変える

[モデルの一覧](https://ai.google.dev/gemini-api/docs/models)から、画像の入力と構造化出力（JSON）に対応したものを選び、そのIDを `GEMINI_MODEL` に入れる。コードの変更は要らない。今のモデルの提供が終わったときも同じ。代わりのモデル（`GEMINI_FALLBACK_MODEL`）も同じ条件で選ぶ。

### 混雑したときのやり直し

Gemini が一時的に失敗したとき（429・500・502・503・504、接続の失敗、15秒たっても返事がない）は、自動で次の順に最大3回まで試す。

1. `GEMINI_MODEL`
2. すぐに `GEMINI_FALLBACK_MODEL`
3. 1秒待って、もう一度 `GEMINI_FALLBACK_MODEL`

混雑は同じモデルで続きやすく、失敗が返るまでに10秒ほどかかることもあるので、先にモデルを代える。代えない設定なら、`GEMINI_MODEL` を試し、1秒待ってもう一度試す（最大2回）。

1回の呼び出しは15秒まで、待ちも含めて全体で45秒まで。残りが5秒を切るとき（待ちを除く）は、やり直さずにエラーを出す。キーの間違いや写真の問題など、やり直しても変わらない失敗では、やり直さない。表示するエラーは最後の失敗のもの。

2027-01-01 の本番設定: `gemini-3.8-flash` が503と無応答を繰り返したため、Secrets で `GEMINI_MODEL=gemini-3.5-flash-lite`、`GEMINI_FALLBACK_MODEL=gemini-3.8-flash` に入れ替えてある。3.8-flash が安定したら、Secrets を消すか入れ替え直せば既定に戻る。

## 3. 確かめる

1. アプリにログインし、「アイテムを追加」を開く。
2. 服が1点だけ大きく写った写真を選び、「AIで認識」を押す。
3. 認識結果が表示され、空いている項目に値が入ることを確かめる。「自信低め」の項目は特に見直す。
4. 「商品ページを探す」のリンクから商品を見つけ、URLを「商品ページURL」に貼って「読み取る」を押す。
5. 内容を直して「保存する」を押す。押すまでは保存されない。

## うまくいかないとき

| 表示 | 確かめること |
| --- | --- |
| まだ設定されていません | `GEMINI_API_KEY` の名前と値。前後に余分な文字がないか |
| AI認識の設定に問題があり… | キーが無効か、プロジェクトで Gemini API を使えない（403など）。またはモデル名の間違い・提供終了（404） |
| AIが混み合っているか、停止しています | やり直しても Google 側の失敗（503など）が続いた。時間をおく。続くなら `GEMINI_MODEL` か `GEMINI_FALLBACK_MODEL` を変える |
| AI側の利用上限に達しました | Google 側の上限（429）。しばらく待つ。続くなら AI Studio で使用量を見る |
| AI認識は1日◯回までです | アプリ側の上限（429）。翌日に戻る。変えるなら `AI_RECOGNITION_DAILY_LIMIT` |
| 利用回数を確認できませんでした | `0006_ai_recognition.sql` を適用したか |
| AI認識につながりませんでした | `recognize-item` をデプロイしたか。通信の状態 |
| 時間内に認識が終わりませんでした | 1回15秒、やり直しも含めて45秒で打ち切る。もう一度試す。続くなら `GEMINI_MODEL` か `GEMINI_FALLBACK_MODEL` を変える |
| 写真から服を見つけられませんでした | 服が1点だけ大きく、明るく写った写真に変える |

Supabase の Edge Functions > `recognize-item` > Logs に、Gemini が返した状態の番号・モデル・何回目かが、試すたびに出る（`gemini HTTP 503 model=gemini-3.8-flash attempt=1/3` など。返事がなければ、番号の代わりに `TimeoutError`）。写真・キー・認識結果はログに出さない。

Gemini に送ったあとで失敗した場合も、1回と数える（Google 側では使用量になりうるため）。自動でやり直しても、アプリ側で数えるのは1回分だけ（Google 側では、試した回数だけ数えられうる）。キーの未設定や、写真の形式の間違いでは数えない。
