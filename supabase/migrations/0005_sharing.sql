-- 0005_sharing.sql
--
-- パートナー共有（B3）。既存環境に適用する変更で、何度実行しても同じ結果になる。
-- 最後の検査で想定外の状態が見つかった場合は例外となり、全体がロールバックされる。
-- 0004 には依存しない。公開中のアプリを止めないため、0004 より先に適用する（README を参照）。
--
-- 【設計】
-- * friend_links の1行が、1つの招待であり、承認後は1つの共有になる。
--     pending  … 招待中。相手は未定（addressee_id は null）
--     accepted … 共有中。双方が互いのクローゼットを見られる
--   取り消しと解除は、どちらも行の削除。revoked のような状態は持たない。終わった関係の記録を
--   残す理由がなく、行がなければ「消し忘れの状態」で見え続けることもないため。
-- * 利用者が直接できるのは、自分の pending 行を作ること・見ること・消すことだけ。UPDATE は
--   権限ごと外す。承認は accept_invite() だけが行い、トリガーも「pending → accepted を1回」
--   以外の変更を拒否する（権限の設定を間違えたときの二重の守り）。
-- * INSERT も requester_id と invite_code の列だけに絞る。以前のポリシーは requester_id しか
--   見ておらず、他人を addressee にした accepted の行を自分で作れてしまった。その状態で共有の
--   ビューを足すと、相手の同意なしに中身が見えてしまう。
-- * 期限と作成日時は DB が決める。端末の時計のずれや、長すぎる期限の指定を防ぐ。
-- * 同じ二人の共有は1つだけ。すでに共有中の相手からの招待を承認すると CL003 になり、招待は
--   使われずに残る（期限が来るか、作った人が取り消すまで）。
-- * 別の相手との共有は何人とでもできる。
--
-- 【見える範囲】
-- * 元のテーブルの行ポリシーは「本人だけ」のまま変えない。行ポリシーでは列を隠せないため、
--   列を選んだビュー（shared_*）だけを見せる。
-- * ビューは所有者の権限で元のテーブルを読む（security_invoker にしない）。そのため、見せる行の
--   条件はすべてビューの中にある。Supabase の Advisor は security_definer_view と警告するが、
--   意図したもの。
-- * 自分の分は含まない。共有中の相手の行だけを返す。
-- * 単純なビューは UPDATE や DELETE もでき、所有者の権限で元のテーブルに届いてしまう。
--   SELECT 以外の権限は必ず外す（最後に検査する）。
--
-- 【エラーコード】 CL001: 無効か期限切れ  CL002: 自分の招待  CL003: すでに共有中

begin;

-- ------------------------------------------------- 1. friend_links の列と制約

alter table public.friend_links
  add column if not exists expires_at timestamptz not null default (now() + interval '7 days'),
  add column if not exists accepted_at timestamptz;
alter table public.friend_links alter column created_at set default now();

comment on column public.friend_links.expires_at is '招待の期限。承認後は意味を持たない';
comment on column public.friend_links.accepted_at is '共有を始めた日時。pending の間は null';

-- 0001 の時点で一意制約があるはずだが、名前が未確認なので、列の構成で確かめてから足す
do $$
begin
  if not exists (
    select 1 from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'public.friend_links'::regclass and i.indisunique and i.indisvalid
      and i.indnkeyatts = 1 and i.indpred is null and a.attname = 'invite_code'
  ) then
    alter table public.friend_links
      add constraint friend_links_invite_code_key unique (invite_code);
  end if;
end;
$$;

alter table public.friend_links drop constraint if exists friend_links_state_check;
alter table public.friend_links add constraint friend_links_state_check check (
  (status = 'pending' and addressee_id is null and accepted_at is null)
  or (status = 'accepted' and addressee_id is not null and accepted_at is not null
      and addressee_id <> requester_id)
);

-- base64url。32文字で192ビット。総当たりでは当たらない長さを、DB の側でも求める
alter table public.friend_links drop constraint if exists friend_links_invite_code_format;
alter table public.friend_links add constraint friend_links_invite_code_format
  check (invite_code ~ '^[A-Za-z0-9_-]{32,128}$');

-- どちらが招待したかによらず、同じ二人の共有は1つだけ
create unique index if not exists friend_links_pair_key on public.friend_links
  (least(requester_id, addressee_id), greatest(requester_id, addressee_id))
  where status = 'accepted';

-- ------------------------------------------------------- 2. 変更できる内容

create or replace function public.friend_links_lock_identity() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'pending' and new.status = 'accepted'
    and old.addressee_id is null and new.addressee_id is not null
    and (new.id, new.requester_id, new.invite_code, new.created_at, new.expires_at)
      is not distinct from
        (old.id, old.requester_id, old.invite_code, old.created_at, old.expires_at)
  then
    return new;
  end if;
  raise exception 'friend_links: only the acceptance of a pending invite is allowed'
    using errcode = '42501';
end;
$$;

revoke all on function public.friend_links_lock_identity() from public, anon, authenticated;

drop trigger if exists friend_links_lock_identity on public.friend_links;
create trigger friend_links_lock_identity
  before update on public.friend_links
  for each row execute function public.friend_links_lock_identity();

-- ------------------------------------------------------- 3. ポリシーと権限
-- ポリシーは OR で効くので、名前によらずすべて外してから作り直す

do $$
declare
  p record;
begin
  for p in
    select policyname from pg_policies where schemaname = 'public' and tablename = 'friend_links'
  loop
    execute format('drop policy %I on public.friend_links', p.policyname);
  end loop;
end;
$$;

create policy "see own friend links" on public.friend_links
  for select to authenticated
  using ((select auth.uid()) in (requester_id, addressee_id));

create policy "create own invite" on public.friend_links
  for insert to authenticated
  with check (
    requester_id = (select auth.uid())
    and addressee_id is null and status = 'pending' and accepted_at is null
  );

-- 招待の取り消し（作った人）と、共有の解除（どちらからでも）
create policy "delete own friend links" on public.friend_links
  for delete to authenticated
  using ((select auth.uid()) in (requester_id, addressee_id));

revoke all on public.friend_links from public, anon, authenticated;
grant select, delete on public.friend_links to authenticated;
-- 状態・相手・期限は既定値だけにする
grant insert (requester_id, invite_code) on public.friend_links to authenticated;

-- ------------------------------------------------------------- 4. 承認

-- 承認の本体。p_user_id を信用するので、利用者からは呼べないようにする。
-- 直接呼ぶのは Edge Function invite-signup（service_role）だけ
create or replace function public.accept_invite_for(p_code text, p_user_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  link public.friend_links;
begin
  -- 同じ招待を二人が同時に承認したとき、あとの人は先の結果を待ってから判定する
  select * into link from public.friend_links f
  where f.invite_code = p_code and f.status = 'pending'
  for update;

  if p_user_id is null or link.id is null or link.expires_at <= now() then
    raise exception 'invite is invalid or expired' using errcode = 'CL001';
  end if;
  if link.requester_id = p_user_id then
    raise exception 'cannot accept your own invite' using errcode = 'CL002';
  end if;

  begin
    update public.friend_links
    set addressee_id = p_user_id, status = 'accepted', accepted_at = now()
    where id = link.id;
  exception when unique_violation then
    raise exception 'already linked' using errcode = 'CL003';
  end;
  return link.requester_id;
end;
$$;

comment on function public.accept_invite_for(text, uuid) is
  'service_role 専用。利用者は accept_invite を使う';
revoke all on function public.accept_invite_for(text, uuid) from public, anon, authenticated;
grant execute on function public.accept_invite_for(text, uuid) to service_role;

-- 招待を承認し、相手の user_id を返す
create or replace function public.accept_invite(code text) returns uuid
language sql security definer set search_path = '' as $$
  select public.accept_invite_for(code, auth.uid());
$$;

revoke all on function public.accept_invite(text) from public, anon, authenticated;
grant execute on function public.accept_invite(text) to authenticated;

-- ----------------------------------------------------------- 5. 共有のビュー
-- 依存の順に外してから作り直す。列を変えたときも同じ手順で適用できる

drop view if exists public.shared_outfit_items;
drop view if exists public.shared_outfits;
drop view if exists public.shared_items;
drop view if exists public.shared_wear_logs;
drop view if exists public.shared_profiles;
drop view if exists public.shared_partners;

-- パートナーの一覧。「誰の分を見てよいか」の条件はここだけに書き、ほかのビューはこれを使う
create view public.shared_partners with (security_barrier = true) as
select f.id as link_id, u.user_id, p.display_name, f.accepted_at
from public.friend_links f
cross join lateral (
  select case when f.requester_id = auth.uid() then f.addressee_id else f.requester_id end as user_id
) u
left join public.profiles p on p.user_id = u.user_id
where f.status = 'accepted' and auth.uid() in (f.requester_id, f.addressee_id);

create view public.shared_profiles with (security_barrier = true) as
select p.user_id, p.display_name
from public.profiles p
where p.user_id in (select s.user_id from public.shared_partners s);

create view public.shared_items with (security_barrier = true) as
select i.id, i.user_id, i.name, i.category, i.colors, i.season, i.size, i.favorite,
  i.wear_count, i.last_worn_at, i.image_url, i.image_path, i.created_at
from public.closet_items i
where i.user_id in (select s.user_id from public.shared_partners s);

create view public.shared_outfits with (security_barrier = true) as
select o.id, o.user_id, o.name, o.scene, o.created_at
from public.outfits o
where o.user_id in (select s.user_id from public.shared_partners s);

-- コーデと服の持ち主が同じものだけ。0002 より前にできた、他人の服を含む行は見せない
create view public.shared_outfit_items with (security_barrier = true) as
select oi.outfit_id, oi.item_id, oi.role
from public.outfit_items oi
join public.outfits o on o.id = oi.outfit_id
join public.closet_items i on i.id = oi.item_id and i.user_id = o.user_id
where o.user_id in (select s.user_id from public.shared_partners s);

create view public.shared_wear_logs with (security_barrier = true) as
select w.id, w.user_id, w.worn_on, w.item_id, w.outfit_id, w.weather, w.temp
from public.wear_logs w
where w.user_id in (select s.user_id from public.shared_partners s);

-- Supabase の既定では、新しいビューに anon と authenticated の全権限が付く
revoke all on public.shared_partners, public.shared_profiles, public.shared_items,
  public.shared_outfits, public.shared_outfit_items, public.shared_wear_logs
  from public, anon, authenticated;
grant select on public.shared_partners, public.shared_profiles, public.shared_items,
  public.shared_outfits, public.shared_outfit_items, public.shared_wear_logs
  to authenticated;

-- ----------------------------------------------------------------- 6. 検査

do $$
declare
  found text;
  expected constant jsonb := '{
    "shared_partners": "link_id,user_id,display_name,accepted_at",
    "shared_profiles": "user_id,display_name",
    "shared_items": "id,user_id,name,category,colors,season,size,favorite,wear_count,last_worn_at,image_url,image_path,created_at",
    "shared_outfits": "id,user_id,name,scene,created_at",
    "shared_outfit_items": "outfit_id,item_id,role",
    "shared_wear_logs": "id,user_id,worn_on,item_id,outfit_id,weather,temp"
  }';
begin
  -- 本人以外に行を見せるポリシーが、元のテーブルにないこと
  select string_agg(format('%s: %s', tablename, policyname), ', ') into found from pg_policies
  where schemaname = 'public' and tablename <> 'friend_links'
    and (concat(qual, with_check) ~* '(friend_links|shared_)' or policyname ilike '%friend%');
  if found is not null then
    raise exception '共有相手向けの行ポリシーが残っています: %', found;
  end if;

  select string_agg(format('%s: %s', tablename, policyname), ', ') into found from pg_policies
  where schemaname = 'public' and cmd in ('SELECT', 'ALL')
    and tablename in ('profiles', 'closet_items', 'outfits', 'outfit_items', 'wear_logs')
    and coalesce(qual, '') not like '%auth.uid()%';
  if found is not null then
    raise exception '本人に限らない行ポリシーがあります: %', found;
  end if;

  select string_agg(policyname, ', ') into found from pg_policies
  where schemaname = 'public' and tablename = 'friend_links'
    and policyname not in ('see own friend links', 'create own invite', 'delete own friend links');
  if found is not null then
    raise exception 'friend_links に想定外のポリシーがあります: %', found;
  end if;

  if has_table_privilege('authenticated', 'public.friend_links', 'update, truncate')
    or has_any_column_privilege('authenticated', 'public.friend_links', 'update')
    or has_column_privilege('authenticated', 'public.friend_links', 'addressee_id', 'insert')
    or has_column_privilege('authenticated', 'public.friend_links', 'status', 'insert')
    or has_column_privilege('authenticated', 'public.friend_links', 'accepted_at', 'insert')
    or has_column_privilege('authenticated', 'public.friend_links', 'expires_at', 'insert')
  then
    raise exception 'friend_links に余分な書き込み権限があります';
  end if;

  select string_agg(e.key, ', ') into found
  from jsonb_each_text(expected) e
  where e.value is distinct from (
    select string_agg(a.attname, ',' order by a.attnum) from pg_attribute a
    where a.attrelid = to_regclass('public.' || e.key) and a.attnum > 0 and not a.attisdropped
  );
  if found is not null then
    raise exception '共有のビューの列が想定と違います: %', found;
  end if;

  select string_agg(c.relname, ', ') into found
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relname like 'shared\_%'
    and (not expected ? c.relname
      or c.relkind <> 'v'
      or not coalesce(c.reloptions @> array['security_barrier=true'], false)
      or not has_table_privilege('authenticated', c.oid, 'select')
      or has_table_privilege('authenticated', c.oid,
        'insert, update, delete, truncate, references, trigger'));
  if found is not null then
    raise exception '共有のビューの設定か権限が想定と違います: %', found;
  end if;

  select string_agg(c.relname, ', ') into found
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
    and (has_table_privilege('anon', c.oid,
        'select, insert, update, delete, truncate, references, trigger')
      or has_any_column_privilege('anon', c.oid, 'select, insert, update, references'));
  if found is not null then
    raise exception 'anon の権限が残っています: %', found;
  end if;

  if has_function_privilege('anon', 'public.accept_invite(text)', 'execute')
    or has_function_privilege('anon', 'public.accept_invite_for(text, uuid)', 'execute')
    or has_function_privilege('authenticated', 'public.accept_invite_for(text, uuid)', 'execute')
  then
    raise exception '招待を承認する関数を、想定外の利用者が呼び出せます';
  end if;
end;
$$;

-- PostgREST に新しいビューと関数を知らせる
notify pgrst, 'reload schema';

commit;
