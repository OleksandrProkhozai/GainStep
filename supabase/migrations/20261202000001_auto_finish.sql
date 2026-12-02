-- =====================================================================
-- Автозавершення забутого тренування + виправлення часу завершення.
--
--   profiles.auto_finish_minutes — через скільки хвилин без активності
--     тренування завершується автоматично (30 / 60 / 90 / 120; null — вимкнено);
--   workouts.auto_finished       — тренування завершено автоматично
--     (бейдж і "Змінити час завершення" на підсумку та в історії);
--   workouts.last_activity_at    — остання активність, яку не видно з
--     підходів: зміна ваги / повторень, кнопка "Продовжити" (пише клієнт,
--     лише вперед у часі).
--
--   Остання активність = найпізніше з: started_at, last_activity_at,
--   completed_at виконаних підходів. Правило — src/lib/workout/auto-finish.ts.
--
--   save_workout_sets отримує p_finished_at: редагування задає час
--   завершення явно (раніше finished_at зсувався разом з початком).
--
--   finish_stale_workouts() — те саме автозавершення на боці бази (для
--   pg_cron, окрема міграція 20261202000002_auto_finish_cron.sql).
--
-- Ідемпотентна: можна запускати повторно.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Колонки
-- ---------------------------------------------------------------------
alter table public.profiles
  add column if not exists auto_finish_minutes integer default 60;

alter table public.profiles drop constraint if exists profiles_auto_finish_minutes_check;
alter table public.profiles
  add constraint profiles_auto_finish_minutes_check
  check (auto_finish_minutes in (30, 60, 90, 120));

alter table public.workouts
  add column if not exists auto_finished boolean not null default false;

alter table public.workouts
  add column if not exists last_activity_at timestamptz;

-- Пошук незавершених тренувань (автозавершення при кожному відкритті застосунку).
create index if not exists workouts_in_progress_idx
  on public.workouts (user_id)
  where status = 'in_progress';

-- ---------------------------------------------------------------------
-- 2. save_workout_sets з p_finished_at
--    Стара сигнатура (4 аргументи) видаляється: клієнт оновлено разом
--    з міграцією. p_finished_at = null — як раніше (тривалість зберігається).
-- ---------------------------------------------------------------------
drop function if exists public.save_workout_sets(uuid, jsonb, text, timestamptz);

create or replace function public.save_workout_sets(
  p_workout_id  uuid,
  p_sets        jsonb,
  p_notes       text,
  p_started_at  timestamptz,
  p_finished_at timestamptz default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid          uuid := auth.uid();
  v_started    timestamptz;
  v_finished   timestamptz;
  v_new_finish timestamptz;
  v_shift      interval;
  v_notes      text := nullif(btrim(coalesce(p_notes, '')), '');
begin
  if uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_sets is null or jsonb_typeof(p_sets) <> 'array' or jsonb_array_length(p_sets) = 0 then
    raise exception 'A workout needs at least one set' using errcode = '22023';
  end if;

  if p_started_at is null or p_started_at > now() then
    raise exception 'Start time cannot be in the future' using errcode = '22023';
  end if;

  if p_finished_at is not null and p_finished_at > now() then
    raise exception 'Finish time cannot be in the future' using errcode = '22023';
  end if;

  if p_finished_at is not null and p_finished_at <= p_started_at then
    raise exception 'Finish time must be after start time' using errcode = '22023';
  end if;

  if v_notes is not null and char_length(v_notes) > 2000 then
    raise exception 'Notes are too long' using errcode = '22023';
  end if;

  -- 1. Лише власне завершене тренування; рядок блокується до кінця транзакції.
  select w.started_at, w.finished_at
    into v_started, v_finished
    from public.workouts w
   where w.id = p_workout_id
     and w.user_id = uid
     and w.status = 'completed'
     for update;
  if not found then
    raise exception 'Workout not found' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_sets) s
     where not exists (select 1 from public.exercises x
                        where x.id = (s ->> 'exercise_id')::uuid)
  ) then
    raise exception 'Unknown exercise' using errcode = '22023';
  end if;

  v_shift := p_started_at - v_started;
  -- Явний час завершення або (як раніше) зсув разом з початком.
  v_new_finish := coalesce(p_finished_at, v_finished + v_shift);

  -- 2. Підходи: видалити всі й вставити заново.
  delete from public.workout_sets where workout_id = p_workout_id;

  with ordered as (
    select s.value as item, s.ordinality as ord
      from jsonb_array_elements(p_sets) with ordinality as s
  ),
  firsts as (
    select item ->> 'exercise_id' as exercise_id, min(ord) as first_ord
      from ordered
     group by 1
  )
  insert into public.workout_sets
    (workout_id, exercise_id, exercise_position, set_number, weight, reps, is_completed, completed_at)
  select
    p_workout_id,
    (o.item ->> 'exercise_id')::uuid,
    (dense_rank() over (order by f.first_ord) - 1)::smallint,
    (row_number() over (partition by o.item ->> 'exercise_id' order by o.ord))::smallint,
    (o.item ->> 'weight')::numeric(6, 2),
    (o.item ->> 'reps')::smallint,
    coalesce((o.item ->> 'is_completed')::boolean, false),
    case
      when coalesce((o.item ->> 'is_completed')::boolean, false)
        then coalesce((o.item ->> 'completed_at')::timestamptz + v_shift, v_new_finish)
      else null
    end
  from ordered o
  join firsts f on f.exercise_id = o.item ->> 'exercise_id';

  -- 3. Нотатка і час. Час завершення змінили вручну — це вже не "автоматично".
  update public.workouts
     set notes         = v_notes,
         started_at    = p_started_at,
         finished_at   = v_new_finish,
         auto_finished = auto_finished and v_new_finish = v_finished + v_shift
   where id = p_workout_id;
end;
$$;

revoke all on function public.save_workout_sets(uuid, jsonb, text, timestamptz, timestamptz) from public;
revoke all on function public.save_workout_sets(uuid, jsonb, text, timestamptz, timestamptz) from anon;
grant execute on function public.save_workout_sets(uuid, jsonb, text, timestamptz, timestamptz) to authenticated;

-- ---------------------------------------------------------------------
-- 3. finish_stale_workouts — автозавершення для всіх користувачів
--    (security definer: викликає pg_cron від імені postgres; клієнтам
--    недоступна). Правило те саме, що в застосунку:
--      остання активність = greatest(started_at, last_activity_at,
--                                    max(completed_at виконаних підходів));
--      now() − остання активність > auto_finish_minutes →
--        є виконані підходи → completed, finished_at = остання активність,
--                             auto_finished = true, невиконані підходи видаляються;
--        немає             → тренування видаляється (як "Скасувати").
--    Повертає кількість змінених тренувань.
-- ---------------------------------------------------------------------
create or replace function public.finish_stale_workouts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       record;
  v_count integer := 0;
begin
  for r in
    select w.id,
           greatest(
             w.started_at,
             coalesce(w.last_activity_at, w.started_at),
             coalesce(
               (select max(s.completed_at) from public.workout_sets s
                 where s.workout_id = w.id and s.is_completed and s.completed_at <= now()),
               w.started_at)
           ) as last_activity,
           exists (select 1 from public.workout_sets s
                    where s.workout_id = w.id and s.is_completed) as has_done,
           p.auto_finish_minutes
      from public.workouts w
      join public.profiles p on p.id = w.user_id
     where w.status = 'in_progress'
       and p.auto_finish_minutes is not null
       for update of w skip locked
  loop
    -- Активність "у майбутньому" (годинник пристрою) — не чіпаємо.
    continue when r.last_activity > now()
               or now() - r.last_activity <= make_interval(mins => r.auto_finish_minutes);

    if r.has_done then
      delete from public.workout_sets where workout_id = r.id and not is_completed;
      update public.workouts
         set status        = 'completed',
             finished_at   = r.last_activity,
             auto_finished = true
       where id = r.id and status = 'in_progress';
    else
      delete from public.workouts where id = r.id and status = 'in_progress';
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.finish_stale_workouts() from public;
revoke all on function public.finish_stale_workouts() from anon;
revoke all on function public.finish_stale_workouts() from authenticated;

notify pgrst, 'reload schema';
