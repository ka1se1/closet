-- 0002_s_tier_hardening.sql
--
-- 既存環境に適用する変更。何度実行しても同じ結果になる。
-- 最後の検査で想定外の状態が見つかった場合は例外となり、全体がロールバックされる。

begin;

-- ------------------------------------------------ 1. 写真の Storage パス

alter table public.closet_items add column if not exists image_path text;
comment on column public.closet_items.image_path is
  'Storage バケット item 内のパス（{user_id}/{item_id}/{timestamp}.jpg）。image_url より優先して表示する';

-- ------------------------------------------------------------- 2. brands
-- 全ユーザー共有のマスタ。更新・削除は許可しない。

drop policy if exists "brands read" on public.brands;
create policy "brands read" on public.brands
  for select to authenticated using (true);

drop policy if exists "brands insert" on public.brands;
create policy "brands insert" on public.brands
  for insert to authenticated
  with check (name = btrim(name) and char_length(name) between 1 and 100);

grant select, insert on public.brands to authenticated;

-- ------------------------------------- 3. subscriptions: 自己昇格を封じる

drop policy if exists "own sub" on public.subscriptions;
drop policy if exists "own sub read" on public.subscriptions;
create policy "own sub read" on public.subscriptions
  for select to authenticated using (user_id = (select auth.uid()));

revoke insert, update, delete on public.subscriptions from authenticated;

-- --------------------------- 4. 友達への全列公開をやめる（B3 で再設計）

drop policy if exists "friends can view items" on public.closet_items;
drop policy if exists "friends can view profile" on public.profiles;

-- ------------------------------------------------------- 5. friend_links

-- 既存ポリシーの条件は変えず、USING と同じ条件を WITH CHECK に明示する
do $$
declare
  p record;
begin
  for p in
    select policyname, qual from pg_policies
    where schemaname = 'public' and tablename = 'friend_links'
      and cmd in ('UPDATE', 'ALL') and with_check is null and qual is not null
  loop
    execute format('alter policy %I on public.friend_links with check (%s)', p.policyname, p.qual);
  end loop;
end;
$$;

-- RLS では変更前後の値を比べられないため、当事者と招待コードの固定はトリガーで行う。
-- addressee_id も固定されるので、B3 で招待の承認を作るときはこのトリガーの見直しが必要。
create or replace function public.friend_links_lock_identity() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.requester_id is distinct from old.requester_id
    or new.addressee_id is distinct from old.addressee_id
    or new.invite_code is distinct from old.invite_code
  then
    raise exception 'friend_links: requester_id, addressee_id, invite_code are immutable'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists friend_links_lock_identity on public.friend_links;
create trigger friend_links_lock_identity
  before update on public.friend_links
  for each row execute function public.friend_links_lock_identity();

-- -------------------------------------------- 6. outfit_items / item_tags

-- ポリシーは OR で効くため、古いものが1つでも残ると新しい条件が無意味になる。
-- 名前によらず、この2テーブルのポリシーをすべて外してから作り直す。
do $$
declare
  p record;
begin
  for p in
    select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in ('outfit_items', 'item_tags')
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end;
$$;

create policy "own outfit and item" on public.outfit_items
  for all to authenticated
  using (
    exists (select 1 from public.outfits o
            where o.id = outfit_items.outfit_id and o.user_id = (select auth.uid()))
    and exists (select 1 from public.closet_items i
                where i.id = outfit_items.item_id and i.user_id = (select auth.uid()))
  )
  with check (
    exists (select 1 from public.outfits o
            where o.id = outfit_items.outfit_id and o.user_id = (select auth.uid()))
    and exists (select 1 from public.closet_items i
                where i.id = outfit_items.item_id and i.user_id = (select auth.uid()))
  );

create policy "own item tags" on public.item_tags
  for all to authenticated
  using (
    exists (select 1 from public.closet_items i
            where i.id = item_tags.item_id and i.user_id = (select auth.uid()))
  )
  with check (
    exists (select 1 from public.closet_items i
            where i.id = item_tags.item_id and i.user_id = (select auth.uid()))
  );

-- ------------------------------------------------------------ 7. Storage

drop policy if exists "item update own" on storage.objects;
create policy "item update own" on storage.objects
  for update to authenticated
  using (bucket_id = 'item' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'item' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- --------------------------------------------------------- 8. テーブル権限

revoke all on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;

-- ------------------------------------- 9. SECURITY DEFINER 関数の search_path

alter function public.handle_new_user() set search_path = public;

-- --------------------------------------------------------------- 10. 検査

do $$
declare
  found text;
begin
  select string_agg(policyname, ', ') into found from pg_policies
  where schemaname = 'public' and tablename = 'subscriptions' and cmd <> 'SELECT';
  if found is not null then
    raise exception 'subscriptions に書き込みポリシーが残っています: %', found;
  end if;

  select string_agg(policyname, ', ') into found from pg_policies
  where schemaname = 'public' and tablename in ('closet_items', 'profiles')
    and (qual like '%friend_links%' or policyname ilike '%friend%');
  if found is not null then
    raise exception '友達向けの閲覧ポリシーが残っています: %', found;
  end if;

  select string_agg(policyname, ', ') into found from pg_policies
  where schemaname = 'public' and tablename = 'friend_links'
    and cmd in ('UPDATE', 'ALL') and with_check is null;
  if found is not null then
    raise exception 'friend_links に WITH CHECK のない更新ポリシーがあります: %', found;
  end if;

  select string_agg(c.relname, ', ') into found
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
    and has_table_privilege('anon', c.oid,
      'select, insert, update, delete, truncate, references, trigger');
  if found is not null then
    raise exception 'anon の権限が残っています: %', found;
  end if;

  select string_agg(c.relname, ', ') into found
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
    and not c.relrowsecurity;
  if found is not null then
    raise exception 'RLS が無効なテーブルがあります: %', found;
  end if;
end;
$$;

commit;
