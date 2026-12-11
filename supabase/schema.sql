-- Tabletopd schema. Paste into the Supabase SQL editor and run (safe to re-run).

-- ---------------------------------------------------------------------------
-- profiles: one row per user, created automatically on sign-up
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text unique,
  bio         text not null default '',
  -- 4-slot array, in order, of full Game objects or nulls
  top_four    jsonb not null default '[]'::jsonb,
  updated_at  timestamptz not null default now(),
  constraint profiles_username_format
    check (username is null or username ~ '^[A-Za-z0-9_]{3,20}$')
);

-- Usernames are unique regardless of case ("Josh" and "josh" collide).
create unique index if not exists profiles_username_lower_key
  on public.profiles (lower(username));

-- ---------------------------------------------------------------------------
-- user_games: a user's relationship to a game
--
-- `status` is the single summary value the spec asks for (owned > wishlist >
-- played). Because one game can be owned AND rated AND wishlisted at once, the
-- `owned` / `wishlist` booleans are the source of truth the app reads; `status`
-- is kept in sync by the app for easy querying.
-- ---------------------------------------------------------------------------
create table if not exists public.user_games (
  user_id      uuid    not null references auth.users (id) on delete cascade,
  bgg_id       integer not null,
  game_data    jsonb   not null,
  status       text    not null check (status in ('owned', 'wishlist', 'played')),
  owned        boolean not null default false,
  wishlist     boolean not null default false,
  rating       numeric(2, 1) check (rating is null or (rating >= 0.5 and rating <= 5.0)),
  review_text  text,
  played_date  date,
  updated_at   timestamptz not null default now(),
  primary key (user_id, bgg_id)
);

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists user_games_set_updated_at on public.user_games;
create trigger user_games_set_updated_at
  before update on public.user_games
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Auto-create a profile whenever someone signs up.
-- The username comes from the sign-up metadata; if it is missing, taken or
-- invalid we fall back to a generated one so sign-up never fails.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  wanted text := nullif(trim(new.raw_user_meta_data ->> 'username'), '');
begin
  begin
    insert into public.profiles (id, username) values (new.id, wanted);
  exception when unique_violation or check_violation then
    insert into public.profiles (id, username)
    values (new.id, 'user_' || substr(replace(new.id::text, '-', ''), 1, 8));
  end;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Row Level Security: everyone can read (public profiles later);
-- users can only write their own rows.
-- ---------------------------------------------------------------------------
alter table public.profiles   enable row level security;
alter table public.user_games enable row level security;

drop policy if exists "profiles are readable by everyone" on public.profiles;
create policy "profiles are readable by everyone"
  on public.profiles for select using (true);

drop policy if exists "users insert their own profile" on public.profiles;
create policy "users insert their own profile"
  on public.profiles for insert with check (auth.uid() = id);

drop policy if exists "users update their own profile" on public.profiles;
create policy "users update their own profile"
  on public.profiles for update
  using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "user_games are readable by everyone" on public.user_games;
create policy "user_games are readable by everyone"
  on public.user_games for select using (true);

drop policy if exists "users insert their own user_games" on public.user_games;
create policy "users insert their own user_games"
  on public.user_games for insert with check (auth.uid() = user_id);

drop policy if exists "users update their own user_games" on public.user_games;
create policy "users update their own user_games"
  on public.user_games for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "users delete their own user_games" on public.user_games;
create policy "users delete their own user_games"
  on public.user_games for delete using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- game_images: shared cache of box-art URLs (one row per BGG game)
-- Written by the /api/bgg/image route. With SUPABASE_SERVICE_ROLE_KEY set the
-- route bypasses RLS; without it, anonymous and signed-in visitors can insert
-- (never update or delete) rows, and only for URLs on BGG's image CDN.
-- Set the service key and drop the insert policy to lock this down.
-- ---------------------------------------------------------------------------
create table if not exists public.game_images (
  bgg_id      integer primary key,
  image_url   text not null,
  updated_at  timestamptz not null default now()
);

-- Only BGG's image CDN is allowed.
alter table public.game_images drop constraint if exists game_images_url_is_geekdo;
alter table public.game_images drop constraint if exists game_images_url_is_trusted;
alter table public.game_images add constraint game_images_url_is_trusted
  check (image_url ~ '^https://([a-z0-9-]+\.)*geekdo-images\.com/');

alter table public.game_images enable row level security;

drop policy if exists "game_images are readable by everyone" on public.game_images;
create policy "game_images are readable by everyone"
  on public.game_images for select to anon, authenticated using (true);

drop policy if exists "signed-in users can cache new game images" on public.game_images;
drop policy if exists "anyone can cache new game images" on public.game_images;
create policy "anyone can cache new game images"
  on public.game_images for insert to anon, authenticated with check (true);

-- ---------------------------------------------------------------------------
-- Custom lists ("Fav 2-Player Games", "Travel Games", ...)
-- Public lists are readable by everyone (so they can be shared by link);
-- private lists only by their owner. Only owners can write.
-- ---------------------------------------------------------------------------
create table if not exists public.lists (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  title       text not null,
  description text default '',
  is_ranked   boolean default false,
  is_public   boolean default true,
  created_at  timestamptz default now(),
  updated_at  timestamptz default now()
);
create index if not exists lists_user_id_idx on public.lists (user_id);

create table if not exists public.list_items (
  id         uuid primary key default gen_random_uuid(),
  list_id    uuid not null references public.lists (id) on delete cascade,
  bgg_id     integer not null,
  game_data  jsonb not null,
  note       text default '',
  position   integer not null default 0,
  unique (list_id, bgg_id)
);
create index if not exists list_items_list_position_idx on public.list_items (list_id, position);

drop trigger if exists lists_set_updated_at on public.lists;
create trigger lists_set_updated_at
  before update on public.lists
  for each row execute function public.set_updated_at();

alter table public.lists      enable row level security;
alter table public.list_items enable row level security;

-- lists
drop policy if exists "public lists are readable; owners read their own" on public.lists;
create policy "public lists are readable; owners read their own"
  on public.lists for select
  using (is_public = true or auth.uid() = user_id);

drop policy if exists "users insert their own lists" on public.lists;
create policy "users insert their own lists"
  on public.lists for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "users update their own lists" on public.lists;
create policy "users update their own lists"
  on public.lists for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "users delete their own lists" on public.lists;
create policy "users delete their own lists"
  on public.lists for delete to authenticated using (auth.uid() = user_id);

-- list_items (visibility and ownership follow the parent list)
drop policy if exists "items of readable lists are readable" on public.list_items;
create policy "items of readable lists are readable"
  on public.list_items for select
  using (exists (
    select 1 from public.lists l
    where l.id = list_items.list_id and (l.is_public = true or l.user_id = auth.uid())
  ));

drop policy if exists "users insert items into their own lists" on public.list_items;
create policy "users insert items into their own lists"
  on public.list_items for insert to authenticated
  with check (exists (
    select 1 from public.lists l where l.id = list_items.list_id and l.user_id = auth.uid()
  ));

drop policy if exists "users update items in their own lists" on public.list_items;
create policy "users update items in their own lists"
  on public.list_items for update to authenticated
  using (exists (
    select 1 from public.lists l where l.id = list_items.list_id and l.user_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.lists l where l.id = list_items.list_id and l.user_id = auth.uid()
  ));

drop policy if exists "users delete items from their own lists" on public.list_items;
create policy "users delete items from their own lists"
  on public.list_items for delete to authenticated
  using (exists (
    select 1 from public.lists l where l.id = list_items.list_id and l.user_id = auth.uid()
  ));

-- ---------------------------------------------------------------------------
-- follows: who follows whom. Public (for follower / following counts and the
-- public /u/[username] page); users can only add or remove their own follows.
--
-- Public profile pages also rely on the public-read policies above:
-- profiles, user_games, and lists / list_items where is_public = true.
-- ---------------------------------------------------------------------------
create table if not exists public.follows (
  follower_id  uuid not null references auth.users (id) on delete cascade,
  following_id uuid not null references auth.users (id) on delete cascade,
  created_at   timestamptz default now(),
  primary key (follower_id, following_id),
  check (follower_id <> following_id)
);
create index if not exists follows_following_idx on public.follows (following_id);

-- Powers the "Friends activity" feed (latest changes per user).
create index if not exists user_games_user_updated_idx on public.user_games (user_id, updated_at desc);

alter table public.follows enable row level security;

drop policy if exists "follows are readable by everyone" on public.follows;
create policy "follows are readable by everyone"
  on public.follows for select using (true);

drop policy if exists "users follow as themselves" on public.follows;
create policy "users follow as themselves"
  on public.follows for insert to authenticated
  with check (auth.uid() = follower_id);

drop policy if exists "users unfollow as themselves" on public.follows;
create policy "users unfollow as themselves"
  on public.follows for delete to authenticated
  using (auth.uid() = follower_id);

-- ---------------------------------------------------------------------------
-- game_meta: searchable facts about games, used by Discover's filters and shelves.
--
-- Filled automatically whenever the app fetches a game from BGG's XML API, and in bulk by
-- scripts/warm-game-meta.ts. Everyone can read it. Anyone can add a row that doesn't exist yet
-- (insert only, with sanity checks below); updating existing rows needs the service role key,
-- so set SUPABASE_SERVICE_ROLE_KEY on the server (and drop the insert policy) to lock it down.
-- ---------------------------------------------------------------------------
create table if not exists public.game_meta (
  bgg_id                 integer primary key,
  name                   text not null,
  year_published         integer,
  weight                 numeric(3, 2),                       -- complexity, 1 (light) to 5 (heavy)
  min_players            smallint,
  max_players            smallint,
  playing_time           smallint,                            -- minutes
  best_at_players        smallint[] not null default '{}',    -- BGG community "Best" player counts
  recommended_at_players smallint[] not null default '{}',    -- "Best" or "Recommended"
  categories             text[] not null default '{}',
  mechanics              text[] not null default '{}',
  rating                 numeric(4, 2),                       -- BGG average, 0-10
  users_rated            integer,
  min_age                smallint,
  updated_at             timestamptz not null default now(),
  constraint game_meta_weight_range  check (weight is null or (weight >= 1 and weight <= 5)),
  constraint game_meta_players_range check (
    (min_players is null or (min_players >= 1 and min_players <= 100)) and
    (max_players is null or (max_players >= 1 and max_players <= 1000))
  ),
  constraint game_meta_time_range    check (playing_time is null or (playing_time >= 0 and playing_time <= 10000)),
  constraint game_meta_rating_range  check (rating is null or (rating >= 0 and rating <= 10))
);

create index if not exists game_meta_weight_idx       on public.game_meta (weight);
create index if not exists game_meta_players_idx      on public.game_meta (min_players, max_players);
create index if not exists game_meta_time_idx         on public.game_meta (playing_time);
create index if not exists game_meta_users_rated_idx  on public.game_meta (users_rated desc);
create index if not exists game_meta_rating_idx       on public.game_meta (rating desc);
create index if not exists game_meta_year_idx         on public.game_meta (year_published desc);
create index if not exists game_meta_mechanics_gin    on public.game_meta using gin (mechanics);
create index if not exists game_meta_categories_gin   on public.game_meta using gin (categories);
create index if not exists game_meta_best_at_gin      on public.game_meta using gin (best_at_players);

drop trigger if exists game_meta_set_updated_at on public.game_meta;
create trigger game_meta_set_updated_at
  before update on public.game_meta
  for each row execute function public.set_updated_at();

alter table public.game_meta enable row level security;

drop policy if exists "game_meta is readable by everyone" on public.game_meta;
create policy "game_meta is readable by everyone"
  on public.game_meta for select to anon, authenticated using (true);

drop policy if exists "anyone can add game_meta rows" on public.game_meta;
create policy "anyone can add game_meta rows"
  on public.game_meta for insert to anon, authenticated with check (true);

-- ---------------------------------------------------------------------------
-- game_trending: how much Tabletopd members care about each game, all time, with recent activity
-- counting extra. Powers the "Trending on Tabletopd" shelf and sort.
--
-- Every user_games row scores points:  +3 rated 4.0 or higher, +2 on a wishlist,
-- +1 owned or played (a row can earn several). Rows rated below 3.0 are ignored entirely.
-- Points are multiplied by 3 if the row changed in the last 14 days, by 1.5 if in the last 30,
-- otherwise by 1, so older activity is the baseline and fresh activity floats to the top.
--
-- (CREATE OR REPLACE keeps the old columns bgg_id, adds and last_activity as they were and adds
-- "score" at the end, so it is safe to run on top of the earlier version.)
-- ---------------------------------------------------------------------------
create or replace view public.game_trending
  with (security_invoker = true) as
select
  bgg_id,
  count(*)::int                  as adds,           -- how many shelf entries count
  max(updated_at)                as last_activity,
  round(sum(points * boost), 1)  as score
from (
  select
    bgg_id,
    updated_at,
    (case when rating >= 4 then 3 else 0 end)
      + (case when wishlist then 2 else 0 end)
      + (case when owned or played_date is not null then 1 else 0 end) as points,
    case
      when updated_at > now() - interval '14 days' then 3
      when updated_at > now() - interval '30 days' then 1.5
      else 1
    end as boost
  from public.user_games
  where rating is null or rating >= 3
) scored
where points > 0
group by bgg_id;

grant select on public.game_trending to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Profile pictures: profiles.avatar_url + a public "avatars" Storage bucket.
-- Each user's photo lives at avatars/{user_id}/avatar.jpg (256x256 JPEG, resized in the browser).
-- Safe to re-run.
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists avatar_url text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true,
      file_size_limit = 2097152,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- Anyone can look at avatars (they appear on public profiles and link previews).
drop policy if exists "avatars are publicly readable" on storage.objects;
create policy "avatars are publicly readable"
  on storage.objects for select
  using (bucket_id = 'avatars');

-- Signed-in users can add, replace and delete files only inside their own {user id}/ folder.
drop policy if exists "users upload their own avatar" on storage.objects;
create policy "users upload their own avatar"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "users update their own avatar" on storage.objects;
create policy "users update their own avatar"
  on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "users delete their own avatar" on storage.objects;
create policy "users delete their own avatar"
  on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
