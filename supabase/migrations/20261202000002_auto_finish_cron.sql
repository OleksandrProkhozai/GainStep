-- =====================================================================
-- Розклад автозавершення забутих тренувань (pg_cron) — опційно.
--
-- Застосунок і сам завершує забуті тренування (при відкритті будь-якої
-- сторінки та на екрані тренування), тож без цієї міграції все працює.
-- pg_cron лише прибирає їх і тоді, коли користувач довго не відкриває
-- застосунок (історія, статистика, експорт одразу з правильним часом).
--
-- Потрібна міграція 20261202000001_auto_finish.sql (функція finish_stale_workouts).
-- Якщо pg_cron у проєкті недоступний — блок нічого не робить (NOTICE).
-- У Supabase розширення вмикається: Database → Extensions → pg_cron.
--
-- Ідемпотентна: повторний запуск оновлює той самий розклад.
-- =====================================================================
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available — skipping the auto-finish schedule';
    return;
  end if;

  create extension if not exists pg_cron;

  -- cron.schedule з тим самим ім'ям оновлює наявне завдання.
  perform cron.schedule(
    'finish-stale-workouts',
    '*/15 * * * *',
    'select public.finish_stale_workouts();'
  );
end;
$$;
