-- AniPes · схема для Supabase
-- Выполните этот файл целиком в Supabase → SQL Editor → New query → Run.
-- Файл идемпотентен: повторный запуск не ломает данные.

create extension if not exists pgcrypto;

/* --------------------------------------------------------------- профили */

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nickname text not null check (char_length(nickname) between 2 and 24),
  avatar_hue integer not null default 0 check (avatar_hue between 0 and 359),
  created_at timestamptz not null default now()
);

-- Профиль создаётся сам при регистрации: клиенту не нужен service key.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, nickname, avatar_hue)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'nickname'), ''), split_part(new.email, '@', 1)),
    floor(random() * 360)::int
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

/* ----------------------------------------------------------- списки и история */

create table if not exists public.lists (
  user_id uuid not null references public.profiles (id) on delete cascade,
  slug text not null,
  status text not null check (status in ('watching', 'planned', 'completed', 'on_hold', 'dropped')),
  score integer check (score is null or score between 1 and 10),
  progress integer not null default 0 check (progress >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, slug)
);

create index if not exists lists_user_updated on public.lists (user_id, updated_at desc);

create table if not exists public.history (
  user_id uuid not null references public.profiles (id) on delete cascade,
  slug text not null,
  episode integer not null check (episode > 0),
  watched_at timestamptz not null default now(),
  duration integer not null default 24,
  episode_name text not null default '',
  primary key (user_id, slug, episode)
);

create index if not exists history_user_time on public.history (user_id, watched_at desc);

create table if not exists public.notification_reads (
  user_id uuid not null references public.profiles (id) on delete cascade,
  slug text not null,
  episode integer not null,
  primary key (user_id, slug, episode)
);

/* ---------------------------------------------------------------- комментарии */

create table if not exists public.comments (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  slug text not null,
  text text not null check (char_length(text) between 1 and 1200),
  created_at timestamptz not null default now()
);

create index if not exists comments_slug_time on public.comments (slug, created_at desc);

/* ------------------------------------------------------------ ежедневная игра */

create table if not exists public.daily_game (
  user_id uuid not null references public.profiles (id) on delete cascade,
  date date not null,
  solved boolean not null default false,
  finished boolean not null default false,
  attempts integer not null default 0 check (attempts >= 0),
  guesses jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, date)
);

/* ---------------------------------------------------------------------- RLS */

alter table public.profiles enable row level security;
alter table public.lists enable row level security;
alter table public.history enable row level security;
alter table public.notification_reads enable row level security;
alter table public.comments enable row level security;
alter table public.daily_game enable row level security;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select using (true);

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert with check (auth.uid() = id);

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists lists_own on public.lists;
create policy lists_own on public.lists for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists history_own on public.history;
create policy history_own on public.history for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists notification_reads_own on public.notification_reads;
create policy notification_reads_own on public.notification_reads for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists daily_game_own on public.daily_game;
create policy daily_game_own on public.daily_game for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists comments_read on public.comments;
create policy comments_read on public.comments for select using (true);

drop policy if exists comments_insert on public.comments;
create policy comments_insert on public.comments for insert with check (auth.uid() = user_id);

drop policy if exists comments_delete on public.comments;
create policy comments_delete on public.comments for delete using (auth.uid() = user_id);

/* ------------------------------------------------------------ права доступа */

grant usage on schema public to anon, authenticated;
grant select on public.profiles to anon, authenticated;
grant insert, update on public.profiles to authenticated;
grant all on public.lists to authenticated;
grant all on public.history to authenticated;
grant all on public.notification_reads to authenticated;
grant all on public.daily_game to authenticated;
grant select on public.comments to anon, authenticated;
grant insert, delete on public.comments to authenticated;
grant usage, select on all sequences in schema public to authenticated;

/* ------------------------------------------------ каталог и пул загадок */

-- Компактный индекс каталога: нужен только для подсказок «год совпал» и
-- проверки повторов. Сам каталог на Pages отдаётся статическим JSON.
create table if not exists public.catalog_index (
  slug text primary key,
  ru text not null,
  orig text,
  english text,
  year integer,
  genres text[] not null default '{}'
);

alter table public.catalog_index enable row level security;
drop policy if exists catalog_index_read on public.catalog_index;
create policy catalog_index_read on public.catalog_index for select using (true);
grant select on public.catalog_index to anon, authenticated;

-- Ответы ежедневной загадки. RLS включён без политик: читать таблицу может
-- только SECURITY DEFINER функция, поэтому ответ не утекает в браузер.
create table if not exists public.game_pool (
  id bigint generated always as identity primary key,
  character_name text not null,
  character_native text,
  image text not null,
  anime jsonb not null,
  active boolean not null default true,
  unique (image)
);

alter table public.game_pool enable row level security;
grant select, insert, update, delete on public.game_pool to service_role;

/* ------------------------------------------------------- функции игры */

create or replace function public.anipes_norm(value text)
returns text
language sql
immutable
as $$
  select btrim(regexp_replace(
    regexp_replace(lower(coalesce(value, '')), 'ё', 'е', 'g'),
    '[^0-9a-zа-я]+', ' ', 'g'
  ));
$$;

create or replace function public.anipes_hints(anime jsonb)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_array(
    'Формат: ' || (case coalesce(anime ->> 'type', 'tv')
      when 'tv' then 'Сериал' when 'movie' then 'Фильм' when 'ova' then 'OVA'
      when 'ona' then 'ONA' when 'special' then 'Спешл' when 'music' then 'Клип'
      else 'Аниме' end)
      || case when coalesce(anime ->> 'type', 'tv') = 'movie' then ''
              else ' · ' || coalesce(anime ->> 'episodes', '0') || ' серий' end,
    'Жанры: ' || coalesce((
      select string_agg(value, ', ')
      from jsonb_array_elements_text(coalesce(anime -> 'genres', '[]'::jsonb)) value
    ), 'не указаны'),
    'Студия: ' || coalesce(nullif(anime ->> 'studio', ''), 'не указана')
  );
$$;

create or replace function public.anipes_puzzle(p_date date)
returns public.game_pool
language sql
stable
as $$
  select *
  from public.game_pool
  where active
  order by md5(p_date::text || ':' || id::text)
  limit 1;
$$;

create or replace function public.anipes_streak(p_user uuid, p_date date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_run integer := 0;
  v_best integer := 0;
  v_prev date;
  v_cursor date;
  v_solved boolean;
  r record;
begin
  if p_user is null then return null; end if;

  for r in select date, solved from public.daily_game where user_id = p_user order by date loop
    if not r.solved then
      v_run := 0;
      v_prev := r.date;
      continue;
    end if;
    if v_run > 0 and v_prev is not null and v_prev + 1 = r.date then
      v_run := v_run + 1;
    else
      v_run := 1;
    end if;
    v_best := greatest(v_best, v_run);
    v_prev := r.date;
  end loop;

  select solved into v_solved from public.daily_game where user_id = p_user and date = p_date;
  if v_solved = false then
    return jsonb_build_object('current', 0, 'best', v_best);
  end if;

  v_cursor := case when coalesce(v_solved, false) then p_date else p_date - 1 end;
  loop
    select solved into v_solved from public.daily_game where user_id = p_user and date = v_cursor;
    exit when not coalesce(v_solved, false);
    v_cursor := v_cursor - 1;
  end loop;

  return jsonb_build_object('current', p_date - v_cursor - 1, 'best', v_best);
end;
$$;

create or replace function public.game_daily(p_date date default current_date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_puzzle public.game_pool;
  v_row public.daily_game;
  v_answer jsonb := null;
begin
  select * into v_puzzle from public.anipes_puzzle(p_date);
  if v_puzzle.id is null then
    raise exception 'Загадки пока недоступны' using errcode = 'P0001';
  end if;

  if v_uid is not null then
    select * into v_row from public.daily_game where user_id = v_uid and date = p_date;
  end if;

  if coalesce(v_row.finished, false) then
    v_answer := jsonb_build_object(
      'character', jsonb_build_object('name', v_puzzle.character_name, 'native', v_puzzle.character_native, 'image', v_puzzle.image),
      'anime', v_puzzle.anime
    );
  end if;

  return jsonb_build_object(
    'date', p_date,
    'number', greatest(1, (p_date - date '2026-01-01') + 1),
    'attempts', 6,
    'image', v_puzzle.image,
    'hints', public.anipes_hints(v_puzzle.anime),
    'state', jsonb_build_object(
      'solved', coalesce(v_row.solved, false),
      'finished', coalesce(v_row.finished, false),
      'attempts', coalesce(v_row.attempts, 0),
      'guesses', coalesce(v_row.guesses, '[]'::jsonb)
    ),
    'streak', public.anipes_streak(v_uid, p_date),
    'answer', v_answer
  );
end;
$$;

create or replace function public.game_guess(p_title text, p_slug text default null, p_attempt integer default 0, p_date date default current_date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_puzzle public.game_pool;
  v_row public.daily_game;
  v_typed record;
  v_previous jsonb := '[]'::jsonb;
  v_guesses jsonb;
  v_guess text := btrim(coalesce(p_title, ''));
  v_target_slug text;
  v_repeated boolean := false;
  v_correct boolean := false;
  v_attempt integer;
  v_finished boolean;
  v_feedback jsonb := null;
  v_answer jsonb := null;
begin
  if char_length(v_guess) < 2 then
    raise exception 'Введите название аниме' using errcode = 'P0001';
  end if;

  select * into v_puzzle from public.anipes_puzzle(p_date);
  if v_puzzle.id is null then
    raise exception 'Загадки пока недоступны' using errcode = 'P0001';
  end if;

  if v_uid is not null then
    select * into v_row from public.daily_game where user_id = v_uid and date = p_date;
  end if;
  v_previous := coalesce(v_row.guesses, '[]'::jsonb);

  if coalesce(v_row.finished, false) then
    return jsonb_build_object(
      'correct', coalesce(v_row.solved, false),
      'attempt', coalesce(v_row.attempts, 0),
      'attemptsLeft', 0,
      'finished', true,
      'guesses', v_previous,
      'feedback', null,
      'answer', jsonb_build_object(
        'character', jsonb_build_object('name', v_puzzle.character_name, 'native', v_puzzle.character_native, 'image', v_puzzle.image),
        'anime', v_puzzle.anime
      ),
      'streak', public.anipes_streak(v_uid, p_date),
      'solved', coalesce(v_row.solved, false)
    );
  end if;

  if p_slug is not null and p_slug <> '' then
    select * into v_typed from public.catalog_index where slug = p_slug;
  end if;
  if v_typed.slug is null then
    select * into v_typed
    from public.catalog_index
    where anipes_norm(ru) = anipes_norm(v_guess)
       or anipes_norm(orig) = anipes_norm(v_guess)
       or anipes_norm(english) = anipes_norm(v_guess)
    limit 1;
  end if;

  v_target_slug := coalesce(v_typed.slug, nullif(btrim(coalesce(p_slug, '')), ''));

  select exists (
    select 1
    from jsonb_array_elements(v_previous) entry
    where (v_target_slug is not null and entry ->> 'slug' = v_target_slug)
       or (v_target_slug is null and anipes_norm(entry ->> 'title') = anipes_norm(v_guess))
  ) into v_repeated;

  if v_repeated then
    return jsonb_build_object(
      'duplicate', true, 'correct', false,
      'attempt', jsonb_array_length(v_previous),
      'attemptsLeft', greatest(0, 6 - jsonb_array_length(v_previous)),
      'finished', false, 'guesses', v_previous, 'feedback', null, 'answer', null,
      'streak', public.anipes_streak(v_uid, p_date), 'solved', false
    );
  end if;

  select exists (
    select 1
    from unnest(array[
      v_puzzle.anime ->> 'ru',
      v_puzzle.anime ->> 'orig',
      v_puzzle.anime ->> 'english',
      replace(coalesce(v_puzzle.anime ->> 'slug', ''), '-', ' ')
    ]) name
    where anipes_norm(name) = anipes_norm(v_guess)
       or (char_length(anipes_norm(v_guess)) >= 10 and anipes_norm(name) like anipes_norm(v_guess) || ' %')
  ) into v_correct;

  v_attempt := (case when v_uid is not null then jsonb_array_length(v_previous)
                     else greatest(0, least(5, coalesce(p_attempt, 0))) end) + 1;
  v_finished := v_correct or v_attempt >= 6;

  if v_typed.slug is not null then
    v_feedback := jsonb_build_object(
      'year', v_typed.year,
      'targetYear', (v_puzzle.anime ->> 'year')::integer,
      'sharedGenres', coalesce((
        select jsonb_agg(genre)
        from unnest(v_typed.genres) genre
        where genre = any (array(
          select jsonb_array_elements_text(coalesce(v_puzzle.anime -> 'genres', '[]'::jsonb))
        ))
      ), '[]'::jsonb)
    );
  end if;

  v_guesses := v_previous || jsonb_build_array(jsonb_build_object(
    'title', coalesce(v_typed.ru, v_guess),
    'slug', v_typed.slug,
    'correct', v_correct,
    'feedback', v_feedback
  ));

  if v_uid is not null then
    insert into public.daily_game (user_id, date, solved, finished, attempts, guesses, updated_at)
    values (v_uid, p_date, v_correct, v_finished, jsonb_array_length(v_guesses), v_guesses, now())
    on conflict (user_id, date) do update
      set solved = excluded.solved,
          finished = excluded.finished,
          attempts = excluded.attempts,
          guesses = excluded.guesses,
          updated_at = now();
  end if;

  if v_finished then
    v_answer := jsonb_build_object(
      'character', jsonb_build_object('name', v_puzzle.character_name, 'native', v_puzzle.character_native, 'image', v_puzzle.image),
      'anime', v_puzzle.anime
    );
  end if;

  return jsonb_build_object(
    'correct', v_correct,
    'attempt', jsonb_array_length(v_guesses),
    'attemptsLeft', greatest(0, 6 - jsonb_array_length(v_guesses)),
    'finished', v_finished,
    'guesses', v_guesses,
    'feedback', v_feedback,
    'answer', v_answer,
    'streak', public.anipes_streak(v_uid, p_date),
    'solved', v_correct
  );
end;
$$;

create or replace function public.game_giveup(p_date date default current_date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_puzzle public.game_pool;
  v_row public.daily_game;
begin
  select * into v_puzzle from public.anipes_puzzle(p_date);
  if v_puzzle.id is null then
    raise exception 'Загадки пока недоступны' using errcode = 'P0001';
  end if;

  if v_uid is not null then
    select * into v_row from public.daily_game where user_id = v_uid and date = p_date;
    if v_row.user_id is not null and not coalesce(v_row.finished, false) then
      update public.daily_game
         set finished = true, updated_at = now()
       where user_id = v_uid and date = p_date;
    end if;
  end if;

  return jsonb_build_object(
    'answer', jsonb_build_object(
      'character', jsonb_build_object('name', v_puzzle.character_name, 'native', v_puzzle.character_native, 'image', v_puzzle.image),
      'anime', v_puzzle.anime
    ),
    'streak', public.anipes_streak(v_uid, p_date),
    'guesses', coalesce(v_row.guesses, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.anipes_puzzle(date) from public;
grant execute on function public.game_daily(date) to anon, authenticated;
grant execute on function public.game_guess(text, text, integer, date) to anon, authenticated;
grant execute on function public.game_giveup(date) to anon, authenticated;

/* ------------------------------------------------------------------ проверка */


select 'profiles' as table_name, count(*) from public.profiles
union all select 'lists', count(*) from public.lists
union all select 'comments', count(*) from public.comments
union all select 'daily_game', count(*) from public.daily_game;

