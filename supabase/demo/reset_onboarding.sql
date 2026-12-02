-- =====================================================================
-- GainStep — повторний онбординг демо-акаунта (для скріншотів).
--
-- Онбординг показується, коли profiles.onboarded_at = null. Скидаємо лише
-- це поле: програма, тренування, вага тіла та зал лишаються.
-- Після цього: npm run shots:onboarding — мобільний проходить кроки без
-- завершення, десктоп завершує з «Верх / Низ» (наявна копія програми
-- використовується повторно, нова не створюється).
--
-- УВАГА: поки onboarded_at = null, застосунок перенаправляє на /onboarding,
-- тож запускати лише ПІСЛЯ npm run shots:app.
-- =====================================================================
update public.profiles p
   set onboarded_at = null
  from auth.users u
 where u.id = p.id
   and lower(u.email) = lower('oleksandrprohozaj@gmail.com')   -- ← email демо-акаунта
returning p.id, p.display_name, p.onboarded_at;
