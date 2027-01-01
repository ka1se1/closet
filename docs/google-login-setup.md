# Googleログインの設定手順

アプリ側の実装は済んでいる。次の設定が終わるまで「Googleでログイン」を押しても移動せず、「まだ設定されていません」と表示される。

| 値 | 内容 |
| --- | --- |
| 公開URL | `https://ka1se1.github.io/closet/` |
| ローカルのURL | `http://localhost:5173/closet/` |
| Supabase のコールバック（redirect URI） | `https://iieewuqomlyzpuywgais.supabase.co/auth/v1/callback` |

## 始める前に: 既存アカウントとのひも付け

服のデータは Supabase の `user_id` に付いている。別の利用者としてログインすると、服が見えなくなる。

- Supabase は、**同じメールアドレス**の既存ユーザーがいれば、Googleのログインをその人に自動でひも付ける。`user_id` は変わらず、パスワードでのログインも引き続き使える想定。
- **Googleアカウントのメールが、今の登録メールと同じことを先に確かめる。** 違うメールは自動ではひも付かない。
- 既存ユーザーのメールが確認済みかも見ておく（Authentication > Users）。未確認のままひも付くと、確認の済んでいないログイン手段は安全のため取り除かれ、パスワードで入れなくなることがある。
- 公開サインアップは**オフのまま**にする（Authentication > Sign In / Providers の「Allow new users to sign up」）。違うメールのGoogleアカウントを選んでも、新しい利用者は作られず、アプリに理由が出る。

## 1. Google Cloud でクライアントを作る

1. [Google Cloud Console](https://console.cloud.google.com/) でプロジェクトを作る（名前は `closet` など）。
2. [Google Auth Platform](https://console.cloud.google.com/auth/overview) を開き、初期設定をする。アプリ名は `CLOSET`、サポートメールは自分のアドレス、対象（Audience）は **External（外部）**。
3. [Audience](https://console.cloud.google.com/auth/audience) の公開ステータスが Testing の間は、**Test users に使う人のGoogleアカウントを追加**する。追加していない人はログインできない。
4. [Data Access](https://console.cloud.google.com/auth/scopes) で、次の3つだけを使う。ほかを足すと審査が必要になることがある。
   - `openid`（手動で追加）
   - `.../auth/userinfo.email`
   - `.../auth/userinfo.profile`
5. [Clients](https://console.cloud.google.com/auth/clients/create) で OAuth クライアントを作る。
   - 種類: **Web application（ウェブ アプリケーション）**
   - Authorized JavaScript origins: `https://ka1se1.github.io` と `http://localhost:5173`（パスは付けない）
   - Authorized redirect URIs: `https://iieewuqomlyzpuywgais.supabase.co/auth/v1/callback`
6. 表示された **Client ID** と **Client Secret** を控える。Secret はリポジトリやチャットに貼らない。

## 2. Supabase に設定する

1. [Google プロバイダの設定](https://supabase.com/dashboard/project/iieewuqomlyzpuywgais/auth/providers?provider=Google)を開いて有効にし、Client ID と Client Secret を入れて保存する。
2. [URL Configuration](https://supabase.com/dashboard/project/iieewuqomlyzpuywgais/auth/url-configuration) を確かめる。
   - Site URL: `https://ka1se1.github.io/closet/`
   - Redirect URLs: `https://ka1se1.github.io/closet/` と `http://localhost:5173/closet/`

   ここにないURLへは戻れず、Site URL に送られる。

## 3. 確かめる

1. Authentication > Users で、自分の `user_id`（UID）を控える。
2. アプリからログアウトし、「Googleでログイン」で同じメールのアカウントを選ぶ。
3. **自分の服が今までどおり表示される**こと、Users の UID と人数が変わっていないことを確かめる。
4. ログアウトし、メールとパスワードでもログインできることを確かめる。
5. iPhone のホーム画面から開いた場合も試す。Googleの画面から戻ったあと、ログイン状態になるかは実機で未確認。

服が1着も表示されないときは、別の利用者になっている可能性がある。**服を登録し直さず**、ログアウトして Users を確認する。

## うまくいかないとき

| 表示 | 確かめること |
| --- | --- |
| まだ設定されていません | 手順2-1 の有効化と保存 |
| `redirect_uri_mismatch`（Googleの画面） | 手順1-5 の redirect URI が一字一句同じか |
| アクセスをブロック（Googleの画面） | 手順1-3 の Test users |
| 使える利用者が見つかりません | 登録メールと違うGoogleアカウントを選んでいないか |
| ログイン後に別のページが開く | 手順2-2 の Redirect URLs |

参考: [Login with Google](https://supabase.com/docs/guides/auth/social-login/auth-google) / [Identities](https://supabase.com/docs/guides/auth/identities)
