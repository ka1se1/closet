-- 0001_baseline_schema.sql
--
-- 【記録用】既存環境（Supabase プロジェクト fashion）へ再適用するためのものではない。
-- S ティア改修（0002）前のスキーマを、実DBの確認結果をもとに書き起こした。
-- `supabase db dump` の出力そのものではない。
--
-- 実DBで確認済み:
--   * 一意制約の対象、外部キーの ON DELETE、インデックス
--   * closet_items の name（null可）・category（not null）・embedding の次元、
--     wear_logs.worn_on の既定値（そのほかの列はスキーマ要約と生成型による）
--   * ポリシーの名前・対象コマンド・USING / WITH CHECK の有無と条件
--   * handle_new_user の本文とトリガー名、拡張
-- 未確認（一般的な既定に合わせて書いたもの）:
--   * 制約の名前
--   * public スキーマの各ポリシーの対象ロール（TO 句。省略＝public として記載）
--   * ivfflat インデックスの lists（省略＝既定値として記載）
--   * 拡張を置くスキーマ
-- ポリシーの条件式は意味が同じになるように書いたもので、字面は実DBと異なることがある。

-- 確認時点の vector は 0.8.2。pg_stat_statements と supabase_vault は Supabase が用意するもの
create extension if not exists vector;
create extension if not exists pgcrypto;
create extension if not exists "uuid-ossp";
create extension if not exists pg_stat_statements;
create extension if not exists supabase_vault;

-- ---------------------------------------------------------------- テーブル

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  gender text,
  height_cm numeric,
  weight_kg numeric,
  style_prefs jsonb,
  skeleton_type text,
  personal_color text,
  created_at timestamptz default now()
);

create table public.subscriptions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan text default 'free',
  status text default 'active',
  renews_at timestamptz
);

create table public.brands (
  id uuid primary key default gen_random_uuid(),
  name text not null unique
);

create table public.closet_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text,
  brand_id uuid references public.brands (id), -- ON DELETE の指定なし（NO ACTION）
  category text not null,
  colors text[] default '{}',
  pattern text,
  material text,
  season text[] default '{}',
  size text,
  formality int,
  temp_min int,
  temp_max int,
  image_url text,
  original_url text,
  purchase_price int,
  purchase_date date,
  purchase_place text,
  wear_count int default 0,
  last_worn_at date,
  favorite boolean default false,
  rating int,
  resale_estimate numeric,
  embedding vector(1536),
  created_at timestamptz default now()
);

create table public.item_tags (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.closet_items (id) on delete cascade,
  tag text not null,
  source text default 'ai',
  confidence numeric
);

create table public.outfits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text,
  scene text,
  weather text,
  ai_generated boolean default false,
  score int,
  reason text,
  created_at timestamptz default now()
);

create table public.outfit_items (
  outfit_id uuid not null references public.outfits (id) on delete cascade,
  item_id uuid not null references public.closet_items (id) on delete cascade,
  role text,
  primary key (outfit_id, item_id)
);

create table public.wear_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  worn_on date not null default current_date,
  outfit_id uuid references public.outfits (id) on delete set null,
  weather text,
  temp numeric,
  location text,
  event text,
  created_at timestamptz default now()
);

create table public.ai_recommendations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text,
  payload jsonb,
  reason text,
  accepted boolean,
  created_at timestamptz default now()
);

create table public.friend_links (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users (id) on delete cascade,
  addressee_id uuid references auth.users (id) on delete cascade,
  invite_code text not null unique,
  status text not null default 'pending',
  created_at timestamptz default now()
);

create table public.try_ons (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  result_url text not null,
  source_kind text,
  item_id uuid references public.closet_items (id) on delete set null,
  outfit_id uuid references public.outfits (id) on delete set null,
  label text,
  created_at timestamptz default now()
);

-- ------------------------------------------------------------ インデックス
-- 主キーと一意制約（brands.name, friend_links.invite_code）によるものは除く。

create index closet_items_user_idx on public.closet_items (user_id);
create index closet_items_embed_idx on public.closet_items
  using ivfflat (embedding vector_cosine_ops);
create index friend_links_requester_idx on public.friend_links (requester_id);
create index friend_links_addressee_idx on public.friend_links (addressee_id);
create index item_tags_item_idx on public.item_tags (item_id);
create index try_ons_user_idx on public.try_ons (user_id, created_at desc);
create index wear_logs_user_idx on public.wear_logs (user_id, worn_on);

-- --------------------------------------------------------------------- RLS

alter table public.profiles enable row level security;
alter table public.subscriptions enable row level security;
alter table public.brands enable row level security; -- この時点ではポリシーなし
alter table public.closet_items enable row level security;
alter table public.item_tags enable row level security;
alter table public.outfits enable row level security;
alter table public.outfit_items enable row level security;
alter table public.wear_logs enable row level security;
alter table public.ai_recommendations enable row level security;
alter table public.friend_links enable row level security;
alter table public.try_ons enable row level security;

create policy "own profile" on public.profiles for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own sub" on public.subscriptions for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own items" on public.closet_items for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own outfits" on public.outfits for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own logs" on public.wear_logs for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own recs" on public.ai_recommendations for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own tryons" on public.try_ons for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 親の所有だけを見る。WITH CHECK はなく、outfit_items は item_id の所有者も見ていない
create policy "own item tags" on public.item_tags for all
  using (exists (
    select 1 from public.closet_items i
    where i.id = item_tags.item_id and i.user_id = auth.uid()
  ));
create policy "own outfit items" on public.outfit_items for all
  using (exists (
    select 1 from public.outfits o
    where o.id = outfit_items.outfit_id and o.user_id = auth.uid()
  ));

create policy "see own friend links" on public.friend_links for select
  using (auth.uid() = requester_id or auth.uid() = addressee_id);
create policy "create own invite" on public.friend_links for insert
  with check (auth.uid() = requester_id);
create policy "update own friend links" on public.friend_links for update -- WITH CHECK なし
  using (auth.uid() = requester_id or auth.uid() = addressee_id);
create policy "delete own friend links" on public.friend_links for delete
  using (auth.uid() = requester_id or auth.uid() = addressee_id);

create policy "friends can view items" on public.closet_items for select
  using (exists (
    select 1 from public.friend_links f
    where f.status = 'active'
      and ((f.requester_id = auth.uid() and f.addressee_id = closet_items.user_id)
        or (f.addressee_id = auth.uid() and f.requester_id = closet_items.user_id))
  ));
create policy "friends can view profile" on public.profiles for select
  using (
    auth.uid() = user_id
    or exists (
      select 1 from public.friend_links f
      where f.status = 'active'
        and ((f.requester_id = auth.uid() and f.addressee_id = profiles.user_id)
          or (f.addressee_id = auth.uid() and f.requester_id = profiles.user_id))
    )
  );

-- ------------------------------------------------ 新規ユーザーの初期データ

-- この時点では search_path が未設定（0002 で固定する）
create function public.handle_new_user() returns trigger
language plpgsql security definer as $$
begin
  insert into public.profiles (user_id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'name', 'ゲスト'));
  insert into public.subscriptions (user_id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------- Storage

insert into storage.buckets (id, name, public) values ('item', 'item', true);

create policy "item read all" on storage.objects for select to public
  using (bucket_id = 'item');
create policy "item upload own" on storage.objects for insert to authenticated
  with check (bucket_id = 'item' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "item update own" on storage.objects for update to authenticated -- WITH CHECK なし
  using (bucket_id = 'item' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "item delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'item' and (storage.foldername(name))[1] = auth.uid()::text);
