-- 0003_wear_tracking.sql
--
-- 着用記録（A1）。既存環境に適用する変更で、何度実行しても同じ結果になる。
-- 最後の検査で想定外の状態が見つかった場合は例外となり、全体がロールバックされる。
--
-- 【設計】
-- * wear_logs は「1行 = ある日に、ある服を1回着た」とする。コーデの記録は、その時点の
--   outfit_items を服ごとの行に展開し、outfit_id を添えて入れる（展開はアプリ側で行う）。
--   コーデだけを記録して集計時に outfit_items をたどる方式では、あとでコーデを編集・削除した
--   ときに過去の回数が変わり、取り消しも正確にできないため。
-- * 同じ服は1日1回まで（item_id, worn_on で一意）。単品とコーデの両方で記録しても、
--   ボタンを連打しても、通信断のあと再送しても、二重に数えない。
-- * closet_items.wear_count / last_worn_at は、加算・減算ではなく毎回数え直して決める:
--       wear_count   = wear_count_base + ログの件数
--       last_worn_at = last_worn_base とログの最終日の、新しいほう
--   増減方式と違ってずれが溜まらず、バックアップからログを入れ直しても二重加算にならない。
-- * *_base は、ログにひも付かない過去の着用。この変更の前からある値をここへ移すので、
--   適用しても既存の wear_count / last_worn_at は変わらない。
--
-- 【既存の wear_logs 2件】
-- item_id も outfit_id もなく、どの服の記録か分からない。推測でひも付けず、そのまま残す。
-- item_id が null の行は集計の対象外。この2件に当たる着用は *_base 側に含まれている想定。
--
-- 【限界】
-- * 1日に同じ服を2回着ても1回と数える。
-- * wear_count を直接 UPDATE しても、次にその服を記録・取り消ししたとき数え直した値に戻る。
--   手で直すときは wear_count_base（必要なら last_worn_base）を変え、
--   select public.refresh_item_wear('<item_id>'); を実行する。
-- * 服を削除すると、その服の記録も消える（下の ON DELETE CASCADE）。

begin;

-- -------------------------------------------------- 1. ログ以前の値を移す列

-- 列を追加したときだけ現在値を写す。再実行でログ分を二重に写さないため
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'closet_items' and column_name = 'wear_count_base'
  ) then
    alter table public.closet_items
      add column wear_count_base int not null default 0,
      add column last_worn_base date;
    update public.closet_items
      set wear_count_base = coalesce(wear_count, 0), last_worn_base = last_worn_at;
  end if;
end;
$$;

comment on column public.closet_items.wear_count_base is
  'wear_logs にひも付かない過去の着用回数。wear_count = これ + ログの件数（トリガーが維持）';
comment on column public.closet_items.last_worn_base is
  'wear_logs にひも付かない過去の最終着用日';

-- ------------------------------------------------------- 2. wear_logs.item_id

-- ON DELETE CASCADE の理由: この表の行は「どの服を着たか」そのものなので、服がなくなると
-- 意味を持たない。SET NULL では中身のない行が残り、既存2件の「服が不明な記録」と区別が
-- つかなくなる。RESTRICT では、一度でも着た服を削除できなくなる。
-- outfit_id は既存の ON DELETE SET NULL のまま。コーデを消しても、服ごとの回数は残る。
alter table public.wear_logs
  add column if not exists item_id uuid references public.closet_items (id) on delete cascade;

comment on column public.wear_logs.item_id is
  '着た服。null は 0003 以前の記録で、集計の対象外';

-- null どうしは重複とみなされないため、既存2件には影響しない。
-- 外部キーの参照元と、最終着用日の取得のためのインデックスも兼ねる。
-- 部分インデックスにすると PostgREST の on_conflict から使えない
create unique index if not exists wear_logs_item_day_key
  on public.wear_logs (item_id, worn_on);

-- ------------------------------------------------------------- 3. 数え直し

-- SECURITY INVOKER のまま使う。呼び出した人の RLS が効くので、他人の服は変えられない
create or replace function public.refresh_item_wear(p_item_id uuid) returns void
language plpgsql set search_path = '' as $$
begin
  -- 先に行をロックし、次の文で数える。同時に記録されても、READ COMMITTED では
  -- 後の文が相手のコミット済みの行を見るため、数え漏れない
  perform 1 from public.closet_items where id = p_item_id for update;

  update public.closet_items i
  set wear_count = i.wear_count_base + s.worn,
      last_worn_at = greatest(i.last_worn_base, s.last_on) -- greatest は null を無視する
  from (
    select count(*)::int as worn, max(w.worn_on) as last_on
    from public.wear_logs w where w.item_id = p_item_id
  ) s
  where i.id = p_item_id
    and (i.wear_count, i.last_worn_at)
      is distinct from (i.wear_count_base + s.worn, greatest(i.last_worn_base, s.last_on));
end;
$$;

revoke all on function public.refresh_item_wear(uuid) from public, anon;
grant execute on function public.refresh_item_wear(uuid) to authenticated, service_role;

create or replace function public.wear_logs_sync_item() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op <> 'INSERT' and old.item_id is not null then
    perform public.refresh_item_wear(old.item_id);
  end if;
  if tg_op <> 'DELETE' and new.item_id is not null
    and (tg_op = 'INSERT' or new.item_id is distinct from old.item_id)
  then
    perform public.refresh_item_wear(new.item_id);
  end if;
  return null;
end;
$$;

-- トリガー関数は直接呼ばない
revoke all on function public.wear_logs_sync_item() from public, anon, authenticated;

drop trigger if exists wear_logs_sync_item on public.wear_logs;
create trigger wear_logs_sync_item
  after insert or delete or update of item_id, worn_on on public.wear_logs
  for each row execute function public.wear_logs_sync_item();

-- ------------------------------------------------------------------ 4. RLS
-- 服とコーデの持ち主も確かめる。他人の item_id で記録を作れると、(item_id, worn_on) の
-- 一意制約を使って、本人の記録を妨げられてしまう。

drop policy if exists "own logs" on public.wear_logs;
create policy "own logs" on public.wear_logs
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (item_id is null or exists (
      select 1 from public.closet_items i
      where i.id = wear_logs.item_id and i.user_id = (select auth.uid())))
    and (outfit_id is null or exists (
      select 1 from public.outfits o
      where o.id = wear_logs.outfit_id and o.user_id = (select auth.uid())))
  );

-- ----------------------------------------------------------------- 5. 検査

do $$
declare
  found text;
begin
  -- ポリシーは OR で効くため、ほかに残っていると上の条件が無意味になる
  select string_agg(policyname, ', ') into found from pg_policies
  where schemaname = 'public' and tablename = 'wear_logs' and policyname <> 'own logs';
  if found is not null then
    raise exception 'wear_logs に想定外のポリシーがあります: %', found;
  end if;

  select string_agg(i.id::text, ', ') into found
  from public.closet_items i
  left join lateral (
    select count(*)::int as worn, max(w.worn_on) as last_on
    from public.wear_logs w where w.item_id = i.id
  ) s on true
  where coalesce(i.wear_count, 0) <> i.wear_count_base + s.worn
    or i.last_worn_at is distinct from greatest(i.last_worn_base, s.last_on);
  if found is not null then
    raise exception '着用回数とログが一致しないアイテムがあります: %', found;
  end if;
end;
$$;

commit;
