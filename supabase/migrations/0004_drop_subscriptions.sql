-- 0004_drop_subscriptions.sql
--
-- 使っていない subscriptions テーブルを削除する。何度実行しても同じ結果になる。
-- 行（適用前の時点で2件）も消えるので、先に scripts/backup.mjs で退避しておくこと。
--
-- 【順序】
-- 利用者を作ったときに動く handle_new_user が、このテーブルへも行を入れていた。テーブルだけを
-- 消すと利用者の作成がすべて失敗するため、先に関数を直す。
--
-- 以前のアプリは起動時にこのテーブルを読む。参照をなくした版を公開してから適用する。
--
-- 【適用後】
-- 0002 はこのテーブルを参照しているので、0004 のあとに 0002 を再実行すると失敗する
-- （例外で止まり、何も変わらない）。

begin;

-- ------------------------------------------- 1. 新規ユーザーの初期データ
-- profiles への登録は今までどおり。create or replace なので、トリガーと権限はそのまま残る

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (user_id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'name', 'ゲスト'));
  return new;
end;
$$;

-- ------------------------------------------------------- 2. テーブルの削除
-- CASCADE は付けない。想定外の依存（ビューや外部キー）があれば、巻き添えにせず止まる

drop table if exists public.subscriptions;

-- ----------------------------------------------------------------- 3. 検査

do $$
declare
  found text;
begin
  select string_agg(p.proname, ', ') into found
  from pg_proc p join pg_language l on l.oid = p.prolang
  where p.pronamespace = 'public'::regnamespace and l.lanname in ('sql', 'plpgsql')
    and p.prosrc ~* '\msubscriptions\M';
  if found is not null then
    raise exception 'subscriptions を参照する関数が残っています: %', found;
  end if;

  select string_agg(format('%s.%s', c.relname, a.attname), ', ') into found
  from pg_attribute a join pg_class c on c.oid = a.attrelid
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
    and a.attnum > 0 and not a.attisdropped
    and a.attname ~* '(subscription|premium|billing|stripe|renews_at|^plan$)';
  if found is not null then
    raise exception '課金用とみられる列が残っています: %', found;
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'auth.users'::regclass and not tgisinternal
      and tgfoid = 'public.handle_new_user()'::regprocedure
  ) then
    raise exception 'auth.users に handle_new_user のトリガーがありません';
  end if;
end;
$$;

commit;
