-- =====================================================================
-- GainStep — демо-акаунт для скріншотів пояснювальної записки.
--
-- Як користуватися:
--   1. Демо-користувач зареєстрований, онбординг пройдено (npm run shots:onboarding).
--   2. За потреби зміни demo_email нижче.
--   3. Supabase Dashboard → SQL Editor → встав увесь файл → Run.
--
-- Що робить (ідемпотентно — можна запускати повторно):
--   • профіль: «Олександр», intermediate, ціль «М’язова маса» (hypertrophy), kg, uk;
--   • зал «Мій зал» (активний);
--   • активна програма — копія шаблону «Верх / Низ» (через public.clone_program,
--     якщо копії ще немає);
--   • 10 тижнів історії: 3–4 тренування на тиждень за ротацією днів програми,
--     останнє — вчора (за Києвом), тривалість 55–75 хв, completed_at
--     підходів з інтервалами відпочинку;
--   • подвійна прогресія (як у src/lib/progression.ts): вага зростає, коли
--     всі підходи на верхній межі; 2 тренування з недобором; одне
--     розвантаження −10% (присідання: два невдалі тренування поспіль) і
--     повернення до росту;
--   • 20 записів ваги тіла за 10 тижнів: 74 → ~77 кг;
--   • 3 нотатки в тренуваннях.
--
-- Демо-тренування мають детерміновані id (md5 від email-користувача і
-- номера), тому повторний запуск спершу видаляє саме їх; тренування,
-- створені вручну в застосунку, не чіпаються.
-- Записи ваги тіла в межах демо-періоду (і сьогодні) перезаписуються.
-- =====================================================================

do $$
declare
  demo_email      text := 'oleksandrprohozaj@gmail.com';   -- ← email демо-акаунта
  -- true — також видалити тренування, початі сьогодні (за Києвом) у застосунку:
  -- це тестові тренування з попереднього запуску скріншотів (npm run shots:app).
  delete_today_workouts boolean := true;

  c_template      constant uuid := '10000000-0000-0000-0000-000000000002';  -- «Верх / Низ»
  c_tz            constant text := 'Europe/Kyiv';
  c_max_demo      constant int  := 200;                                     -- запас id для видалення
  -- проміжки між тренуваннями (дні), назад від учора: 3 + 4 тренування за 2 тижні
  c_gaps          constant int[] := array[2, 2, 3, 2, 1, 2, 2];

  v_user          uuid;
  v_program       uuid;
  v_gym           uuid;
  v_machine_inc   numeric := 5;
  v_days          uuid[];
  v_day_names     text[];
  v_ndays         int;
  v_today         date;
  v_last          date;
  v_first         date;
  v_dates         date[] := '{}';
  v_d             date;
  v_i             int;
  v_n             int;
  v_day_idx       int;
  v_day           uuid;
  v_workout       uuid;
  v_start         timestamptz;
  v_minutes       int;
  v_plan          jsonb;
  v_note          text;
  v_natural       numeric;
  v_scale         numeric;
  v_short_a       int;
  v_short_b       int;
  v_shortfall     boolean;

  ex              record;
  st              record;
  v_start_w       numeric;
  v_inc           numeric;
  v_k_need        int;
  v_range         int;
  v_reps          int;
  v_all_top       boolean;
  v_failed        boolean;
  v_gap           int;
  v_prev_rest     int;
  v_squat_fail    int := 0;
  v_bw            numeric;
begin
  -- 1. Користувач -----------------------------------------------------
  select id into v_user from auth.users where lower(email) = lower(demo_email);
  if v_user is null then
    raise exception 'Користувача % не знайдено — спершу зареєструйте його', demo_email;
  end if;
  perform set_config('gainstep.demo_user', v_user::text, false);

  v_today := (now() at time zone c_tz)::date;
  v_last  := v_today - 1;          -- останнє тренування — вчора
  v_first := v_last - 69;          -- 10 тижнів

  -- 2. Профіль --------------------------------------------------------
  update public.profiles
     set display_name = 'Олександр',
         experience   = 'intermediate',
         goal         = 'hypertrophy',
         unit         = 'kg',
         locale       = 'uk'
   where id = v_user;

  -- 3. Зал «Мій зал» (якщо зали є в схемі) ----------------------------
  if to_regclass('public.gyms') is not null then
    select g.id, g.machine_increment into v_gym, v_machine_inc
      from public.gyms g
     where g.owner_id = v_user
     order by (g.name = 'Мій зал') desc, g.created_at, g.id
     limit 1;
    if v_gym is null then
      insert into public.gyms (owner_id, name)
      values (v_user, 'Мій зал')
      returning id, machine_increment into v_gym, v_machine_inc;
    end if;
    update public.profiles set active_gym_id = v_gym where id = v_user;
  end if;

  -- 4. Програма «Верх / Низ» ------------------------------------------
  select p.id into v_program
    from public.programs p
   where p.owner_id = v_user and p.source_template_id = c_template
   order by p.created_at
   limit 1;
  if v_program is null then
    -- clone_program працює від імені auth.uid(): підставляємо користувача
    -- в claims лише на цю транзакцію.
    perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
    v_program := public.clone_program(c_template, 'uk');
  end if;

  update public.profiles
     set active_program_id = v_program,
         onboarded_at      = coalesce(onboarded_at, now())
   where id = v_user;

  select array_agg(d.id order by d.position), array_agg(d.name order by d.position)
    into v_days, v_day_names
    from public.program_days d
   where d.program_id = v_program;
  v_ndays := coalesce(array_length(v_days, 1), 0);
  if v_ndays = 0 then
    raise exception 'У програмі % немає днів', v_program;
  end if;

  -- 5. Видалення попередніх демо-тренувань (підходи — каскадом) --------
  delete from public.workouts w
   where w.user_id = v_user
     and w.id in (select md5('gainstep-demo/' || v_user || '/' || n)::uuid
                    from generate_series(0, c_max_demo) n);

  if delete_today_workouts then
    delete from public.workouts w
     where w.user_id = v_user
       and w.started_at >= (v_today::timestamp at time zone c_tz);
  end if;

  -- 6. Дати тренувань: назад від учора, 3–4 на тиждень ----------------
  v_d := v_last;
  v_i := 0;
  while v_d >= v_first loop
    v_dates := v_d || v_dates;
    v_d := v_d - c_gaps[(v_i % array_length(c_gaps, 1)) + 1];
    v_i := v_i + 1;
  end loop;
  v_n := array_length(v_dates, 1);

  -- Тренування з недобором (без провалу): ~5 і ~8 тижнів тому.
  v_short_a := v_n - 11;
  v_short_b := v_n - 24;

  perform setseed(0.42);  -- однакові «випадкові» коливання при кожному запуску

  -- Стан прогресії кожної вправи.
  drop table if exists pg_temp.demo_state;
  create temp table demo_state (
    exercise_id uuid primary key,
    weight      numeric not null,
    k           int     not null default 0,   -- котре тренування на цій вазі
    sessions    int     not null default 0,
    deloaded    boolean not null default false,
    recover_to  numeric                       -- після розвантаження: швидке повернення до цієї ваги
  ) on commit drop;

  drop table if exists pg_temp.demo_sets;
  create temp table demo_sets (
    seq         int primary key,
    position    int,
    exercise_id uuid,
    set_number  int,
    weight      numeric,
    reps        int,
    gap_seconds int
  ) on commit drop;

  -- 7. Тренування ------------------------------------------------------
  for v_i in 0 .. v_n - 1 loop
    -- Ротація днів так, щоб останнє (вчорашнє) було останнім днем програми,
    -- тоді «Сьогодні» в застосунку — перший день («Верх A», жим першим).
    v_day_idx := (((v_i - (v_n - 1) + (v_ndays - 1)) % v_ndays) + v_ndays) % v_ndays;
    v_day     := v_days[v_day_idx + 1];
    v_workout := md5('gainstep-demo/' || v_user || '/' || v_i)::uuid;
    v_shortfall := v_i in (v_short_a, v_short_b);
    v_note := null;

    -- Вихідні — зранку, будні — увечері.
    if extract(isodow from v_dates[v_i + 1]) >= 6 then
      v_start := ((v_dates[v_i + 1] + time '10:40') + make_interval(mins => floor(random() * 50)::int))::timestamp at time zone c_tz;
    else
      v_start := ((v_dates[v_i + 1] + time '18:05') + make_interval(mins => floor(random() * 45)::int))::timestamp at time zone c_tz;
    end if;
    v_minutes := 55 + floor(random() * 21)::int;

    select jsonb_agg(jsonb_build_object(
             'exercise_id', pe.exercise_id, 'target_sets', pe.target_sets,
             'rep_min', pe.rep_min, 'rep_max', pe.rep_max,
             'rest_seconds', pe.rest_seconds, 'source', 'program')
           order by pe.position)
      into v_plan
      from public.program_exercises pe
     where pe.program_day_id = v_day;

    truncate demo_sets;
    v_prev_rest := null;

    for ex in
      select pe.position, pe.exercise_id, pe.target_sets, pe.rep_min, pe.rep_max, pe.rest_seconds,
             e.name, e.equipment::text as equipment, e.is_compound, e.weight_increment,
             row_number() over (order by pe.position) - 1 as idx
        from public.program_exercises pe
        join public.exercises e on e.id = pe.exercise_id
       where pe.program_day_id = v_day
       order by pe.position
    loop
      v_inc := case when ex.equipment in ('machine', 'cable') then coalesce(v_machine_inc, ex.weight_increment)
                    else ex.weight_increment end;

      -- стартова вага: жим 60, присід 80, станова 100, решта — пропорційно
      v_start_w := case ex.name
          when 'Bench Press'                   then 60
          when 'Back Squat'                    then 80
          when 'Deadlift'                      then 100
          when 'Barbell Row'                   then 55
          when 'Overhead Press'                then 40
          when 'Romanian Deadlift'             then 70
          when 'Hip Thrust'                    then 80
          when 'Barbell Curl'                  then 25
          when 'Wide-Grip Lat Pulldown'        then 50
          when 'Lat Pulldown'                  then 50
          when 'Seated Cable Row'              then 50
          when 'Straight-Bar Triceps Pushdown' then 25
          when 'Triceps Pushdown'              then 25
          when 'Rope Triceps Pushdown'         then 20
          when 'Leg Press'                     then 120
          when 'Lying Leg Curl'                then 35
          when 'Leg Extension'                 then 40
          when 'Standing Calf Raise'           then 60
          when 'Seated Calf Raise'             then 30
          when 'Incline Dumbbell Press'        then 22
          when 'Dumbbell Shoulder Press'       then 18
          when 'Bulgarian Split Squat'         then 16
          when 'Lateral Raise'                 then 8
          when 'Hammer Curl'                   then 14
          else case ex.equipment
            when 'barbell'    then 40
            when 'dumbbell'   then 12
            when 'machine'    then 40
            when 'cable'      then 25
            when 'kettlebell' then 16
            else 0
          end
        end;
      if ex.equipment = 'bodyweight' then v_start_w := 0; end if;

      insert into demo_state (exercise_id, weight)
      values (ex.exercise_id, v_start_w)
      on conflict (exercise_id) do nothing;
      select * into st from demo_state where exercise_id = ex.exercise_id;

      v_range  := ex.rep_max - ex.rep_min;
      v_k_need := case when st.recover_to is not null then 1
                       when ex.is_compound then 3 else 2 end;
      v_failed := false;
      v_all_top := true;

      -- Присідання: два невдалі тренування поспіль після першого підвищення ваги.
      if ex.name = 'Back Squat' and not st.deloaded and st.sessions in (4, 5) then
        v_failed := true;
      end if;

      for s in 1 .. ex.target_sets loop
        if ex.equipment = 'bodyweight' then
          -- власна вага: прогресія лише в повтореннях (секундах для планки)
          v_reps := least(ex.rep_max,
                          ex.rep_min + st.sessions * greatest(1, ceil(v_range / 8.0)::int) - (s - 1));
          v_reps := greatest(1, v_reps);
        elsif v_failed then
          -- сильний недобір: ≥ 2 підходи з reps ≤ repMin − 2
          v_reps := greatest(1, ex.rep_min - 1 - least(s - 1, 1) - case when st.sessions = 5 and s >= 3 then 1 else 0 end);
        else
          v_reps := least(ex.rep_max,
                          ex.rep_min + ceil(v_range * (st.k + 1)::numeric / v_k_need)::int
                          - case when st.k < v_k_need - 1 then (s - 1) / 2 else 0 end);
          -- недобір на 1 повторення в останніх підходах першої вправи (не провал)
          if v_shortfall and ex.idx = 0 and s >= ex.target_sets - 1 then
            v_reps := greatest(ex.rep_min - 1, v_reps - 1);
            if v_reps = ex.rep_max then v_reps := ex.rep_max - 1; end if;
          end if;
        end if;
        if v_reps < ex.rep_max then v_all_top := false; end if;

        -- інтервал до завершення підходу: виконання ~40 с + відпочинок
        if s = 1 then
          v_gap := 40 + coalesce(v_prev_rest + 60, 0) + floor(random() * 30)::int;
        else
          v_gap := 40 + ex.rest_seconds + floor(random() * 40)::int - 10;
        end if;

        insert into demo_sets (seq, position, exercise_id, set_number, weight, reps, gap_seconds)
        values ((select count(*) from demo_sets), ex.idx, ex.exercise_id, s, st.weight, v_reps, v_gap);
      end loop;
      v_prev_rest := ex.rest_seconds;

      -- Оновлення стану (як suggestNextWeight).
      if ex.equipment = 'bodyweight' then
        update demo_state set sessions = sessions + 1 where exercise_id = ex.exercise_id;
      elsif v_failed then
        v_squat_fail := v_squat_fail + 1;
        if v_squat_fail = 1 then
          v_note := 'Присід важко пішов — мало спав';
          update demo_state set sessions = sessions + 1 where exercise_id = ex.exercise_id;
        else
          -- розвантаження −10% (округлення до кроку, щонайменше на крок легше)
          update demo_state
             set recover_to = weight,
                 weight     = least(round(weight * 0.9 / v_inc) * v_inc, weight - v_inc),
                 k          = 0,
                 deloaded   = true,
                 sessions   = sessions + 1
           where exercise_id = ex.exercise_id;
        end if;
      elsif v_all_top then
        update demo_state
           set weight     = weight + v_inc,
               k          = 0,
               sessions   = sessions + 1,
               recover_to = case when recover_to is not null and weight + v_inc < recover_to then recover_to end
         where exercise_id = ex.exercise_id;
      else
        update demo_state
           set k        = case when v_shortfall and ex.idx = 0 then k else k + 1 end,
               sessions = sessions + 1
         where exercise_id = ex.exercise_id;
      end if;
    end loop;

    -- Нотатки.
    if v_day_idx = 0 and v_i between v_n - v_ndays and v_n - 1 then
      v_note := 'Добре пішов жим';
    elsif v_day_idx = 2 and v_i between v_n / 2 - v_ndays and v_n / 2 - 1 then
      v_note := 'Плече трохи тягнуло на жимі гантелей';
    end if;

    -- Тривалість: розминка 5 хв + підходи (інтервали масштабуються) + 4 хв заминка.
    select sum(gap_seconds) into v_natural from demo_sets;
    v_scale := (v_minutes * 60 - 300 - 240)::numeric / greatest(v_natural, 1);

    insert into public.workouts
      (id, user_id, program_day_id, name, status, started_at, finished_at, notes, created_at, exercise_plan)
    values
      (v_workout, v_user, v_day, v_day_names[v_day_idx + 1], 'completed',
       v_start, v_start + make_interval(mins => v_minutes), v_note, v_start, v_plan);

    if v_gym is not null then
      update public.workouts set gym_id = v_gym where id = v_workout;
    end if;

    insert into public.workout_sets
      (workout_id, exercise_id, exercise_position, set_number, weight, reps, is_completed, completed_at)
    select v_workout, ds.exercise_id, ds.position, ds.set_number, ds.weight, ds.reps, true,
           v_start + make_interval(secs => 300 + round(v_scale * sum(ds.gap_seconds) over (order by ds.seq)))
      from demo_sets ds;
  end loop;

  -- 8. Вага тіла: 20 записів, 74 → ~77 кг -----------------------------
  delete from public.body_weight_entries
   where user_id = v_user
     and recorded_on between v_first - 1 and v_today;

  for j in 0 .. 19 loop
    v_bw := round(74 + 3.0 * j / 19
                  + case when j in (0, 19) then 0 else (random() * 0.6 - 0.3)::numeric end, 1);
    insert into public.body_weight_entries (user_id, weight, recorded_on, created_at)
    values (v_user, v_bw, v_last - round((19 - j) * 69 / 19.0)::int,
            ((v_last - round((19 - j) * 69 / 19.0)::int) + time '08:10')::timestamp at time zone c_tz)
    on conflict (user_id, recorded_on) do update set weight = excluded.weight;
  end loop;

  raise notice 'Демо-дані для %: % тренувань (% – %)', demo_email, v_n, v_dates[1], v_dates[v_n];
end;
$$;

-- =====================================================================
-- Підсумок: тренування, підходи, рекорди (вправи з рекордом у тренуванні —
-- так само рахує застосунок: вага або 1ПМ за Еплі більші за всю історію до нього).
-- =====================================================================
with u as (
  select current_setting('gainstep.demo_user')::uuid as id
),
per_ex as (
  select w.id as workout_id, w.started_at, ws.exercise_id,
         max(ws.weight) as max_w,
         max(case when ws.reps = 1 then ws.weight else ws.weight * (30 + ws.reps) / 30.0 end) as max_e1rm
    from public.workouts w
    join u on u.id = w.user_id
    join public.workout_sets ws on ws.workout_id = w.id
   where w.status = 'completed' and ws.is_completed and ws.weight > 0 and ws.reps >= 1
   group by w.id, w.started_at, ws.exercise_id
),
with_prev as (
  select *,
         max(max_w)    over (partition by exercise_id order by started_at rows between unbounded preceding and 1 preceding) as prev_w,
         max(max_e1rm) over (partition by exercise_id order by started_at rows between unbounded preceding and 1 preceding) as prev_e1rm
    from per_ex
)
select
  (select count(*) from public.workouts w join u on u.id = w.user_id where w.status = 'completed')            as workouts,
  (select count(*) from public.workout_sets ws join public.workouts w on w.id = ws.workout_id join u on u.id = w.user_id) as sets,
  (select count(*) from with_prev where prev_w is not null and (max_w > prev_w or max_e1rm > prev_e1rm))      as records,
  (select count(*) from with_prev where prev_w is not null and (max_w > prev_w or max_e1rm > prev_e1rm)
                                    and started_at >= now() - interval '14 days')                             as records_last_2_weeks,
  (select count(*) from public.body_weight_entries b join u on u.id = b.user_id)                                as body_weight_entries,
  (select min(started_at)::date || ' … ' || max(started_at)::date
     from public.workouts w join u on u.id = w.user_id)                                                       as period;
