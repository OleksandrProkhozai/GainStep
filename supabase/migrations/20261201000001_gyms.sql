-- =====================================================================
-- Зали (gyms).
--   Вправи й програми однакові для всіх залів. Окремий прогрес — лише
--   для тренажерів і блоків (equipment machine / cable): у різних залах
--   різні фірми і стеки ваг. Вільні ваги — спільна історія.
--
--   gyms                 — зали користувача (≥ 1; "Мій зал" за замовчуванням);
--   gyms.machine_increment — крок ваги тренажерів і блоків у цьому залі, кг;
--   profiles.active_gym_id — активний зал (null → перший створений);
--   workouts.gym_id        — зал тренування (null → перший створений зал).
--
--   Для кожного наявного користувача створюється "Мій зал", усі його
--   тренування прив'язуються до нього, зал стає активним. Новим
--   користувачам зал створює handle_new_user.
--
--   Останній зал видалити не можна (тригер; дія теж перевіряє).
--   Видалення акаунта (каскад з auth.users) — дозволено.
--
-- Ідемпотентна: повторний запуск нічого не дублює і даних не втрачає.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Таблиця gyms
-- ---------------------------------------------------------------------
create table if not exists public.gyms (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name              text not null,
  machine_increment numeric(4, 2) not null default 5,
  created_at        timestamptz not null default now()
);

alter table public.gyms drop constraint if exists gyms_name_check;
alter table public.gyms
  add constraint gyms_name_check
  check (char_length(name) between 1 and 40 and btrim(name) <> '');

alter table public.gyms drop constraint if exists gyms_machine_increment_check;
alter table public.gyms
  add constraint gyms_machine_increment_check
  check (machine_increment > 0);

-- Назва унікальна в межах користувача (без урахування регістру).
-- Індекс також покриває пошук залів за owner_id.
create unique index if not exists gyms_owner_name_uniq
  on public.gyms (owner_id, lower(name));

-- ---------------------------------------------------------------------
-- 2. RLS: лише власник
-- ---------------------------------------------------------------------
alter table public.gyms enable row level security;

drop policy if exists "gyms_select_own" on public.gyms;
create policy "gyms_select_own" on public.gyms
  for select to authenticated using (owner_id = (select auth.uid()));

drop policy if exists "gyms_insert_own" on public.gyms;
create policy "gyms_insert_own" on public.gyms
  for insert to authenticated with check (owner_id = (select auth.uid()));

drop policy if exists "gyms_update_own" on public.gyms;
create policy "gyms_update_own" on public.gyms
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

drop policy if exists "gyms_delete_own" on public.gyms;
create policy "gyms_delete_own" on public.gyms
  for delete to authenticated using (owner_id = (select auth.uid()));

-- ---------------------------------------------------------------------
-- 3. Колонки profiles.active_gym_id і workouts.gym_id
-- ---------------------------------------------------------------------
alter table public.profiles
  add column if not exists active_gym_id uuid references public.gyms (id) on delete set null;

alter table public.workouts
  add column if not exists gym_id uuid references public.gyms (id) on delete set null;

create index if not exists workouts_gym_idx on public.workouts (gym_id);

-- ---------------------------------------------------------------------
-- 4. Зал має належати тому самому користувачу (FK цього не перевіряє,
--    а RLS на FK-перевірки не діє). security definer — читаємо gyms
--    без RLS (тригер працює і для сервісних вставок).
-- ---------------------------------------------------------------------
create or replace function public.workouts_check_gym()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.gym_id is not null and not exists (
    select 1 from public.gyms g where g.id = new.gym_id and g.owner_id = new.user_id
  ) then
    raise exception 'Gym not found' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists workouts_check_gym on public.workouts;
create trigger workouts_check_gym
  before insert or update of gym_id, user_id on public.workouts
  for each row execute function public.workouts_check_gym();

create or replace function public.profiles_check_gym()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.active_gym_id is not null and not exists (
    select 1 from public.gyms g where g.id = new.active_gym_id and g.owner_id = new.id
  ) then
    raise exception 'Gym not found' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_check_gym on public.profiles;
create trigger profiles_check_gym
  before insert or update of active_gym_id on public.profiles
  for each row execute function public.profiles_check_gym();

-- ---------------------------------------------------------------------
-- 5. Останній зал видалити не можна.
--    Виняток — власника вже видалено (видалення акаунта: каскад
--    auth.users → gyms виконується після видалення рядка користувача).
-- ---------------------------------------------------------------------
create or replace function public.gyms_keep_last()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from auth.users u where u.id = old.owner_id) then
    return old;
  end if;
  if not exists (
    select 1 from public.gyms g where g.owner_id = old.owner_id and g.id <> old.id
  ) then
    raise exception 'Cannot delete the last gym' using errcode = '23514', hint = 'last_gym';
  end if;
  return old;
end;
$$;

drop trigger if exists gyms_keep_last on public.gyms;
create trigger gyms_keep_last
  before delete on public.gyms
  for each row execute function public.gyms_keep_last();

-- ---------------------------------------------------------------------
-- 6. Наявні користувачі: "Мій зал", тренування → до нього, зал активний.
--    Ідемпотентно: зал створюється лише тим, у кого залів ще немає;
--    прив'язуються лише тренування без залу; активним стає перший
--    створений зал лише там, де активного немає.
-- ---------------------------------------------------------------------
insert into public.gyms (owner_id, name)
select u.id, 'Мій зал'
  from auth.users u
 where not exists (select 1 from public.gyms g where g.owner_id = u.id);

update public.workouts w
   set gym_id = first_gym.id
  from (
    select distinct on (g.owner_id) g.owner_id, g.id
      from public.gyms g
     order by g.owner_id, g.created_at, g.id
  ) as first_gym
 where w.user_id = first_gym.owner_id
   and w.gym_id is null;

update public.profiles p
   set active_gym_id = first_gym.id
  from (
    select distinct on (g.owner_id) g.owner_id, g.id
      from public.gyms g
     order by g.owner_id, g.created_at, g.id
  ) as first_gym
 where p.id = first_gym.owner_id
   and p.active_gym_id is null;

-- ---------------------------------------------------------------------
-- 7. handle_new_user: профіль + "Мій зал" (активний).
--    owner_id задаємо явно: у тригері auth.uid() — null.
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_gym_id uuid;
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name')
  );

  insert into public.gyms (owner_id, name)
  values (new.id, 'Мій зал')
  returning id into v_gym_id;

  update public.profiles set active_gym_id = v_gym_id where id = new.id;
  return new;
end;
$$;

notify pgrst, 'reload schema';
