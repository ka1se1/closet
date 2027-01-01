-- 0007_storage_read_own.sql
--
-- 写真（Storage の item バケット）の一覧を、本人だけができるようにする。
-- 既存環境に適用する変更で、何度実行しても同じ結果になる。既存のデータには触れない。
--
-- 【理由】
-- * これまでの "item read all" は誰にでも SELECT を許していたため、ログインしなくても
--   全員の写真のパスを一覧できた。
-- * 写真の表示は公開URL（バケットが public）を通り、このポリシーを使わないので影響しない。
-- * 写真の削除（remove()）には SELECT の権限も要る。なくすだけでは古い写真を消せなくなるため、
--   自分のフォルダだけを読めるポリシーに置き換える。

begin;

drop policy if exists "item read all" on storage.objects;
drop policy if exists "item read own" on storage.objects;
create policy "item read own" on storage.objects for select to authenticated
  using (bucket_id = 'item' and (storage.foldername(name))[1] = (select auth.uid())::text);

commit;
