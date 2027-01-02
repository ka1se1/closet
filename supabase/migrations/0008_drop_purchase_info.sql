-- 0008_drop_purchase_info.sql
--
-- 使わないことにした購入情報（購入価格・購入日・購入場所・推定リセール額）の列を、
-- closet_items から削除する。何度実行しても同じ結果になる。
-- 入力済みの値も消えるので、先に scripts/backup.mjs で退避しておくこと。
--
-- 【順序】
-- 以前のアプリは、服の一覧を読むときにこれらの列を名前で指定している。列を先に消すと一覧を
-- 読み込めなくなるため、参照をなくした版を公開してから適用する。新しいアプリは、適用の前でも
-- 後でも動く。
--
-- 【影響しないもの】
-- * 共有のビュー（shared_*）は、もともとこれらの列を含まない。作り直さなくてよい。
-- * 0001〜0007 に、これらの列を使う関数・制約・インデックス・ポリシーはない。

begin;

-- --------------------------------------------------------- 1. 列の削除
-- CASCADE は付けない。想定外の依存（ビューなど）があれば、巻き添えにせず止まる

alter table public.closet_items
  drop column if exists purchase_price,
  drop column if exists purchase_date,
  drop column if exists purchase_place,
  drop column if exists resale_estimate;

-- ----------------------------------------------------------------- 2. 検査

do $$
declare
  found text;
begin
  select string_agg(format('%s.%s', c.relname, a.attname), ', ') into found
  from pg_attribute a join pg_class c on c.oid = a.attrelid
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
    and a.attnum > 0 and not a.attisdropped
    and a.attname ~* '^(purchase|resale)_';
  if found is not null then
    raise exception '購入情報とみられる列が残っています: %', found;
  end if;

  -- 関数の本文は依存として記録されず、列を消しても止まらないので、ここで確かめる
  select string_agg(p.proname, ', ') into found
  from pg_proc p join pg_language l on l.oid = p.prolang
  where p.pronamespace = 'public'::regnamespace and l.lanname in ('sql', 'plpgsql')
    and p.prosrc ~* '\m(purchase_(price|date|place)|resale_estimate)\M';
  if found is not null then
    raise exception '購入情報の列を参照する関数が残っています: %', found;
  end if;
end;
$$;

-- PostgREST に列の削除を知らせる
notify pgrst, 'reload schema';

commit;
