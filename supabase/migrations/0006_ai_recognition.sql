-- 0006_ai_recognition.sql
--
-- 写真のAI認識（Edge Function recognize-item）の、利用者ごとの1日の回数制限。
-- 既存環境に適用する変更で、何度実行しても同じ結果になる。既存のデータには触れない。
-- 最後の検査で想定外の状態が見つかった場合は例外となり、全体がロールバックされる。
--
-- 【設計】
-- * 1行が「ある利用者の、ある日（日本時間）の利用回数」。日付が変われば新しい行になるので、
--   リセットの処理は要らない。
-- * 利用者はテーブルを直接読み書きできない。数えるのは claim_ai_recognition() だけ。
-- * 上限の値は呼び出し側（Edge Function の環境変数）が渡す。利用者が自分でこの関数を呼んでも、
--   自分の回数が増えるだけで、減らすことはできない。Edge Function は毎回自分の上限で判定するので、
--   大きな p_limit を渡しても、認識できる回数は増えない。

begin;

-- ------------------------------------------------------------- 1. テーブル

create table if not exists public.ai_recognition_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  count int not null default 0 check (count >= 0),
  primary key (user_id, day)
);

comment on table public.ai_recognition_usage is
  'AI認識の利用回数。day は日本時間の日付。claim_ai_recognition() だけが書き込む';

-- ポリシーは作らない（＝利用者からは1行も見えない）。権限も外して二重に守る
alter table public.ai_recognition_usage enable row level security;
revoke all on public.ai_recognition_usage from public, anon, authenticated;

-- --------------------------------------------------------------- 2. 数える

-- 上限未満なら1回分を数えて allowed = true を返す。上限に達していれば数えない
create or replace function public.claim_ai_recognition(p_limit int)
returns table (allowed boolean, used int, daily_limit int)
language plpgsql security definer set search_path = '' as $$
declare
  v_user constant uuid := auth.uid();
  v_day constant date := (now() at time zone 'Asia/Tokyo')::date;
  v_used int;
begin
  if v_user is null then
    raise exception 'login is required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 0 then
    raise exception 'p_limit must be zero or more' using errcode = '22023';
  end if;

  -- 判定と加算を1つの文で行う。同時に呼ばれても、あとの呼び出しは行のロックを待ってから
  -- 最新の値で判定するので、上限を超えない
  if p_limit > 0 then
    insert into public.ai_recognition_usage as u (user_id, day, count)
    values (v_user, v_day, 1)
    on conflict (user_id, day) do update set count = u.count + 1 where u.count < p_limit
    returning u.count into v_used;
  end if;

  if v_used is not null then
    return query select true, v_used, p_limit;
    return;
  end if;

  select u.count into v_used from public.ai_recognition_usage u
  where u.user_id = v_user and u.day = v_day;
  return query select false, coalesce(v_used, 0), p_limit;
end;
$$;

revoke all on function public.claim_ai_recognition(int) from public, anon, authenticated;
grant execute on function public.claim_ai_recognition(int) to authenticated;

-- ----------------------------------------------------------------- 3. 検査

do $$
declare
  found text;
begin
  select string_agg(policyname, ', ') into found from pg_policies
  where schemaname = 'public' and tablename = 'ai_recognition_usage';
  if found is not null then
    raise exception 'ai_recognition_usage に想定外のポリシーがあります: %', found;
  end if;

  if has_table_privilege('authenticated', 'public.ai_recognition_usage',
      'select, insert, update, delete, truncate')
    or has_table_privilege('anon', 'public.ai_recognition_usage',
      'select, insert, update, delete, truncate')
  then
    raise exception 'ai_recognition_usage を利用者が直接読み書きできます';
  end if;

  if has_function_privilege('anon', 'public.claim_ai_recognition(int)', 'execute')
    or not has_function_privilege('authenticated', 'public.claim_ai_recognition(int)', 'execute')
  then
    raise exception 'claim_ai_recognition の権限が想定と違います';
  end if;
end;
$$;

-- PostgREST に新しい関数を知らせる
notify pgrst, 'reload schema';

commit;
