/**
 * Скріншоти всіх екранів GainStep для пояснювальної записки (Playwright, chromium).
 *
 *   npm run shots:onboarding   — фаза A (ДО supabase/demo/seed_demo_user.sql):
 *                                вхід, реєстрація, «Забули пароль», онбординг;
 *   npm run shots:app          — фаза B (ПІСЛЯ SQL): усі екрани застосунку.
 *
 * Логін і пароль — лише з .env.local (DEMO_EMAIL, DEMO_PASSWORD); у лог і
 * файли не потрапляють. BASE_URL — з env (за замовчуванням прод).
 * Результат: screenshots/*.png, screenshots/index.md, screenshots/gainstep-screenshots.zip.
 * Екран, який не вдалося зняти, записується в лог (screenshots/shots-log.txt), скрипт іде далі.
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  chromium,
  devices,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

// ───────────────────────────── Налаштування ─────────────────────────────

try {
  process.loadEnvFile(".env.local");
} catch {
  // .env.local немає — значення можуть прийти зі змінних середовища
}

const BASE_URL = (process.env.BASE_URL ?? "https://gain-step.vercel.app").replace(/\/$/, "");
const OUT_DIR = path.resolve("screenshots");
const MANIFEST = path.join(OUT_DIR, "manifest.json");
const LOG_FILE = path.join(OUT_DIR, "shots-log.txt");
const ZIP_FILE = path.join(OUT_DIR, "gainstep-screenshots.zip");
const TZ = "Europe/Kyiv";
const TEMPLATE_UPPER_LOWER = "10000000-0000-0000-0000-000000000002";
/** Вага тіла в онбордингу — як останній запис демо-даних. */
const ONBOARDING_WEIGHT = "77";

type Kind = "desktop" | "mobile";
type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

const COMMON: BrowserContextOptions = {
  locale: "uk-UA",
  timezoneId: TZ,
  colorScheme: "dark",
  reducedMotion: "reduce",
  // Service worker кешує сторінки — для знімків потрібні свіжі дані з мережі.
  serviceWorkers: "block",
  extraHTTPHeaders: { "Accept-Language": "uk-UA,uk;q=0.9" },
};

const IPHONE_UA = devices["iPhone 13"].userAgent;

const VIEWPORTS: Record<Kind, BrowserContextOptions> = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
  mobile: {
    userAgent: IPHONE_UA,
    viewport: { width: 390, height: 844 },
    screen: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  },
};

const KIND_LABEL: Record<Kind, string> = { desktop: "десктопна версія", mobile: "мобільна версія" };

// ───────────────────────────── Каталог екранів ─────────────────────────────
// Номер — порядок у записці; what — що на знімку; title — підпис рисунка.

const SCREENS = {
  "login-empty": { n: 1, what: "Форма входу без даних", title: "Екран входу" },
  "login-filled": { n: 2, what: "Форма входу із заповненими полями, пароль замаскований", title: "Екран входу із заповненими полями" },
  signup: { n: 3, what: "Форма реєстрації нового акаунта", title: "Екран реєстрації" },
  "forgot-password": { n: 4, what: "Запит посилання для скидання пароля", title: "Екран відновлення пароля" },
  "onboarding-weight": { n: 5, what: "Онбординг: введення ваги тіла", title: "Онбординг: вага тіла" },
  "onboarding-units": { n: 6, what: "Онбординг: вибір одиниць виміру (кг / lb)", title: "Онбординг: одиниці виміру" },
  "onboarding-experience": { n: 7, what: "Онбординг: рівень підготовки (обрано «Середній»)", title: "Онбординг: досвід тренувань" },
  "onboarding-goal": { n: 8, what: "Онбординг: мета тренувань (обрано «М’язова маса»)", title: "Онбординг: мета тренувань" },
  "onboarding-template": { n: 9, what: "Онбординг: вибір стартової програми (обрано «Верх / Низ»)", title: "Онбординг: вибір шаблону програми" },
  dashboard: { n: 10, what: "Головна: план на сьогодні, розумна прогресія, статистика тижня, графік 1ПМ", title: "Головний екран (дашборд)" },
  "workouts-today": { n: 11, what: "Тренування → Сьогодні: наступний день програми, дні, останні тренування", title: "Екран «Тренування — Сьогодні»" },
  "workout-active": { n: 12, what: "Активне тренування: 24-та хвилина, виконано 2 підходи першої вправи", title: "Екран активного тренування" },
  "workout-rest-timer": { n: 13, what: "Таймер відпочинку після виконаного підходу", title: "Таймер відпочинку" },
  "workout-why-weight": { n: 14, what: "Пояснення рекомендованої ваги (popover «Чому така вага?»)", title: "Пояснення рекомендації ваги" },
  "workout-exercise-sheet": { n: 15, what: "Нижня панель зі списком вправ тренування", title: "Список вправ тренування" },
  "workout-add-exercise": { n: 16, what: "Додавання вправи під час тренування (пошук і вибір)", title: "Додавання вправи під час тренування" },
  "workout-summary": { n: 17, what: "Підсумок тренування: тривалість, тоннаж, підходи, рекорди", title: "Підсумок тренування" },
  "workout-summary-next": { n: 18, what: "Підсумок: рекомендації ваг «Наступного разу» (подвійна прогресія)", title: "Рекомендації на наступне тренування" },
  history: { n: 19, what: "Історія: календар місяця і список тренувань за тижнями", title: "Історія тренувань" },
  "history-expanded": { n: 20, what: "Історія: розгорнута картка тренування з підходами", title: "Розгорнута картка тренування в історії" },
  "workout-detail": { n: 21, what: "Сторінка одного завершеного тренування", title: "Перегляд завершеного тренування" },
  "workout-edit": { n: 22, what: "Редагування завершеного тренування", title: "Редагування тренування" },
  progress: { n: 23, what: "Прогрес: вибір вправи (жим лежачи), період, ключові показники", title: "Екран прогресу" },
  "progress-weight": { n: 24, what: "Графік робочої ваги в жимі лежачи", title: "Графік робочої ваги" },
  "progress-e1rm": { n: 25, what: "Графік орієнтовного 1ПМ у жимі лежачи", title: "Графік орієнтовного 1ПМ" },
  "progress-volume": { n: 26, what: "Тоннаж за тижнями", title: "Тоннаж за тиждень" },
  "progress-records": { n: 27, what: "Особисті рекорди", title: "Особисті рекорди" },
  "progress-body-weight": { n: 28, what: "Динаміка ваги тіла", title: "Вага тіла" },
  programs: { n: 29, what: "Програми: активна програма, власні програми та шаблони", title: "Список програм" },
  "program-editor": { n: 30, what: "Редактор програми з розгорнутою карткою вправи", title: "Редактор програми" },
  "template-view": { n: 31, what: "Перегляд шаблону «Верх / Низ» (лише читання)", title: "Перегляд шаблону програми" },
  exercises: { n: 32, what: "Бібліотека вправ із фільтром «Груди»", title: "Бібліотека вправ" },
  "exercise-create": { n: 33, what: "Діалог створення власної вправи", title: "Створення власної вправи" },
  settings: { n: 34, what: "Налаштування профілю, тренувань і застосунку", title: "Налаштування" },
  "not-found": { n: 35, what: "Сторінка 404", title: "Сторінка «Не знайдено»" },
  privacy: { n: 36, what: "Політика конфіденційності", title: "Політика конфіденційності" },
  offline: { n: 37, what: "Екран тренування без мережі: індикатор «Офлайн»", title: "Робота тренування без мережі" },
} as const;

type ScreenId = keyof typeof SCREENS;

type ManifestEntry = { file: string; id: ScreenId; kind: Kind };

// ───────────────────────────── Лог і маніфест ─────────────────────────────

const failures: string[] = [];

function log(message: string) {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(line);
  fs.appendFileSync(LOG_FILE, line + "\n");
}

function fail(what: string, error: unknown) {
  const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
  failures.push(`${what}: ${reason}`);
  log(`НЕ ВДАЛОСЯ — ${what}: ${reason}`);
}

function readManifest(): ManifestEntry[] {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as ManifestEntry[];
  } catch {
    return [];
  }
}

function addToManifest(entry: ManifestEntry) {
  const list = readManifest().filter((e) => e.file !== entry.file);
  list.push(entry);
  fs.writeFileSync(MANIFEST, JSON.stringify(list, null, 2));
}

function fileName(id: ScreenId, kind: Kind) {
  return `${String(SCREENS[id].n).padStart(2, "0")}-${id}-${kind}.png`;
}

// ───────────────────────────── Час ─────────────────────────────

/** Зсув часового поясу (мс) у момент `ms`. */
function tzOffset(ms: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Локальний час у поясі → UTC (мс). */
function zonedTime(year: number, month: number, day: number, hour: number, minute: number, timeZone: string) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  return guess - tzOffset(guess - tzOffset(guess, timeZone), timeZone);
}

/** Дата (рік, місяць, день) моменту `ms` у поясі. */
function zonedDate(ms: number, timeZone: string) {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(ms))
    .split("-")
    .map(Number);
  return { y, m, d };
}

/**
 * «Зараз» для знімків: наступний день після останнього завершеного
 * тренування, 18:30 за Києвом. Дату останнього тренування читаємо через
 * Supabase від імені демо-користувача (лише читання, RLS).
 */
/** Клієнт Supabase від імені демо-користувача (лише читання, RLS). */
async function demoSupabase(email: string, password: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new Error("у .env.local немає NEXT_PUBLIC_SUPABASE_URL / ANON_KEY");
  const supabase = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error("вхід через Supabase не вдався");
  return supabase;
}

async function resolveShotTime(email: string, password: string): Promise<number> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  let last = Date.now() - 24 * 60 * 60 * 1000;
  if (url && anon) {
    try {
      const supabase = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
      const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
      if (authError) throw new Error("вхід через Supabase не вдався");
      const { data, error } = await supabase
        .from("workouts")
        .select("started_at")
        .eq("status", "completed")
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (data?.started_at) last = Date.parse(data.started_at);
      else log("Завершених тренувань немає — «зараз» = сьогодні 18:30");
    } catch (error) {
      fail("Визначення дати останнього тренування (беру вчора)", error);
    }
  }
  const { y, m, d } = zonedDate(last + 24 * 60 * 60 * 1000, TZ);
  return zonedTime(y, m, d, 18, 30, TZ);
}

// ───────────────────────────── Знімки ─────────────────────────────

const HIDE_CSS = `
  nextjs-portal, [data-nextjs-toast], [data-next-badge-root], #__next-build-watcher { display: none !important; }
  *, *::before, *::after { caret-color: transparent !important; }
`;
const HIDE_TOASTS_CSS = `[data-sonner-toaster] { display: none !important; }`;

/** Дочекатися мережі й зникнення skeleton-ів. */
async function settle(page: Page) {
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
  await page
    .waitForFunction(() => document.querySelectorAll('[data-slot="skeleton"]').length === 0, null, {
      timeout: 20_000,
      polling: 250,
    })
    .catch(() => log(`skeleton-и не зникли за 20 с: ${page.url()}`));
  await page.waitForTimeout(400);
}

type ShotOptions = {
  /** Знімок елемента замість вікна. */
  element?: Locator;
  fullPage?: boolean;
  keepToasts?: boolean;
  /** Не знімати фокус (відкриті popover / діалоги). */
  keepFocus?: boolean;
};

async function shot(page: Page, kind: Kind, id: ScreenId, options: ShotOptions = {}) {
  const file = fileName(id, kind);
  try {
    await settle(page);
    await page.addStyleTag({ content: HIDE_CSS + (options.keepToasts ? "" : HIDE_TOASTS_CSS) });
    if (!options.keepFocus) {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
      if (kind === "desktop") await page.mouse.move(0, 0);
    }
    await page.waitForTimeout(200);
    const target = path.join(OUT_DIR, file);
    if (options.element) {
      await options.element.scrollIntoViewIfNeeded();
      await options.element.screenshot({ path: target, animations: "disabled" });
    } else {
      await page.screenshot({ path: target, fullPage: options.fullPage, animations: "disabled" });
    }
    addToManifest({ file, id, kind });
    log(`✓ ${file}`);
  } catch (error) {
    fail(file, error);
  }
}

/** Крок сценарію: помилка не зупиняє скрипт. */
async function step(name: string, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (error) {
    fail(name, error);
  }
}

async function goto(page: Page, pathname: string) {
  await page.goto(BASE_URL + pathname, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await settle(page);
}

/** Перший видимий елемент локатора. */
function visible(locator: Locator) {
  return locator.locator("visible=true").first();
}

/** Картка (section), що містить заголовок із текстом. */
function cardWithHeading(page: Page, heading: string | RegExp) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: heading }) }).last();
}

// ───────────────────────────── Контексти ─────────────────────────────

let browser: Browser;
let sharedState: StorageState | undefined;

/**
 * Новий контекст потрібного вʼюпорту. Стан (cookies + localStorage +
 * IndexedDB) передається з попереднього контексту: так десктоп і мобільний
 * продовжують ту саму сесію і те саме активне тренування.
 */
async function withContext(kind: Kind, clockAt: number | "real", fn: (page: Page, ctx: BrowserContext) => Promise<void>) {
  const ctx = await browser.newContext({ ...COMMON, ...VIEWPORTS[kind], storageState: sharedState });
  await ctx.addCookies([{ name: "NEXT_LOCALE", value: "uk", url: BASE_URL }]);
  await ctx.clock.install({ time: clockAt === "real" ? Date.now() : clockAt });
  const page = await ctx.newPage();
  try {
    await fn(page, ctx);
  } catch (error) {
    fail(`${kind}: сценарій перервано`, error);
  } finally {
    try {
      sharedState = await ctx.storageState({ indexedDB: true });
    } catch {
      // контекст уже закрито
    }
    await ctx.close();
  }
}

async function login(page: Page, email: string, password: string) {
  await goto(page, "/login");
  if (!new URL(page.url()).pathname.startsWith("/login")) return; // уже увійшли
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await page.getByRole("button", { name: "Увійти", exact: true }).click();
  try {
    await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
  } catch {
    // Не показуємо текст помилки: він може містити введені значення.
    throw new Error("вхід демо-акаунтом не вдався (перевірте DEMO_EMAIL / DEMO_PASSWORD у .env.local)");
  }
  await settle(page);
}

// ───────────────────────────── Фаза A: вхід і онбординг ─────────────────────────────

async function authScreens(page: Page, kind: Kind, email: string, password: string) {
  await step(`${kind}: вхід (порожній)`, async () => {
    await goto(page, "/login");
    await shot(page, kind, "login-empty");
  });
  await step(`${kind}: вхід (заповнений)`, async () => {
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[autocomplete="current-password"]').fill(password);
    await shot(page, kind, "login-filled");
  });
  await step(`${kind}: реєстрація`, async () => {
    await goto(page, "/login?mode=signup");
    await shot(page, kind, "signup");
  });
  await step(`${kind}: забули пароль`, async () => {
    await goto(page, "/forgot-password");
    await shot(page, kind, "forgot-password");
  });
}

async function onboarding(page: Page, kind: Kind, complete: boolean) {
  if (!new URL(page.url()).pathname.startsWith("/onboarding")) {
    await goto(page, "/onboarding");
  }
  if (!new URL(page.url()).pathname.startsWith("/onboarding")) {
    throw new Error("онбординг уже пройдено (сторінка /onboarding перенаправляє)");
  }
  const goal = page.getByRole("radio", { name: /М.язова маса/ });
  const kg = page.getByRole("radio", { name: "кг", exact: true });

  if (kind === "mobile") {
    // Нижче lg: 3 кроки з «Далі».
    await step("mobile: онбординг — вага", async () => {
      await page.locator("#body-weight").fill(ONBOARDING_WEIGHT);
      await visible(kg).click();
      await shot(page, kind, "onboarding-weight");
    });
    await step("mobile: онбординг — одиниці", async () => {
      await shot(page, kind, "onboarding-units", {
        element: page.locator("#body-weight").locator("xpath=ancestor::div[contains(@class,'md:max-w-md')][1]"),
      });
    });
    await step("mobile: онбординг — досвід", async () => {
      await page.getByRole("button", { name: "Далі" }).click();
      await visible(page.getByRole("radio", { name: /Середній/ })).click();
      await shot(page, kind, "onboarding-experience");
    });
    await step("mobile: онбординг — мета", async () => {
      await visible(goal).click();
      await shot(page, kind, "onboarding-goal");
    });
    await step("mobile: онбординг — шаблон", async () => {
      await page.getByRole("button", { name: "Далі" }).click();
      await visible(page.getByRole("radio", { name: /Верх \/ Низ/ })).click();
      await shot(page, kind, "onboarding-template");
    });
  } else {
    // lg і ширше: усе на одному екрані, знімки по мірі заповнення.
    await step("desktop: онбординг — вага", async () => {
      await page.locator("#body-weight-lg").fill(ONBOARDING_WEIGHT);
      await visible(kg).click();
      await shot(page, kind, "onboarding-weight");
    });
    await step("desktop: онбординг — одиниці", async () => {
      await shot(page, kind, "onboarding-units", {
        element: page.locator("#unit-system-lg").locator(".."),
      });
    });
    await step("desktop: онбординг — досвід", async () => {
      await visible(page.getByRole("radio", { name: /Середній/ })).click();
      await shot(page, kind, "onboarding-experience");
    });
    await step("desktop: онбординг — мета", async () => {
      await visible(goal).click();
      await shot(page, kind, "onboarding-goal");
    });
    await step("desktop: онбординг — шаблон", async () => {
      await visible(page.getByRole("radio", { name: /Верх \/ Низ/ })).click();
      await shot(page, kind, "onboarding-template");
    });
  }

  if (complete) {
    await step(`${kind}: завершення онбордингу`, async () => {
      await visible(page.getByRole("button", { name: /^Почати/ })).click();
      await page.waitForURL((url) => !url.pathname.startsWith("/onboarding"), { timeout: 60_000 });
      log("Онбординг завершено: програма «Верх / Низ»");
    });
  }
}

async function phaseOnboarding(email: string, password: string) {
  // Мобільний — усі кроки без завершення (онбординг можна пройти лише раз),
  // десктоп — завершує, вибравши «Верх / Низ».
  for (const kind of ["mobile", "desktop"] as const) {
    sharedState = undefined; // кожен вʼюпорт входить сам — видно екран входу
    await withContext(kind, "real", async (page) => {
      await authScreens(page, kind, email, password);
      await login(page, email, password);
      await onboarding(page, kind, kind === "desktop");
    });
  }
}

// ───────────────────────────── Фаза B: застосунок ─────────────────────────────

async function staticScreensStart(page: Page, kind: Kind) {
  await step(`${kind}: головна`, async () => {
    await goto(page, "/");
    await shot(page, kind, "dashboard");
  });
  await step(`${kind}: тренування → сьогодні`, async () => {
    await goto(page, "/workouts");
    await shot(page, kind, "workouts-today");
  });
}

/** Виконати підхід n поточної вправи. */
async function completeSet(page: Page, kind: Kind, n: number) {
  if (kind === "desktop") {
    await page.getByRole("button", { name: `Виконати підхід ${n}`, exact: true }).click();
    return;
  }
  const button = page.getByRole("button", { name: "Виконати підхід", exact: true });
  if (!(await button.isVisible())) {
    await page.getByRole("button", { name: `Підхід ${n}, редагувати`, exact: true }).click();
  }
  await button.click();
}

async function skipRest(page: Page) {
  const skip = visible(page.getByRole("button", { name: "Пропустити", exact: true }));
  if (await skip.isEnabled().catch(() => false)) await skip.click();
}

async function offlineShot(page: Page, ctx: BrowserContext, kind: Kind) {
  await step(`${kind}: офлайн`, async () => {
    await ctx.setOffline(true);
    await visible(page.getByText(/Офлайн/)).waitFor({ timeout: 15_000 });
    await page.addStyleTag({ content: HIDE_CSS });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    const file = fileName("offline", kind);
    await page.screenshot({ path: path.join(OUT_DIR, file), animations: "disabled" });
    addToManifest({ file, id: "offline", kind });
    log(`✓ ${file}`);
  });
  await ctx.setOffline(false);
  await page.waitForTimeout(4_000); // черга синхронізації
}

/** Скільки реальних хвилин триває тренування від старту до завершення. */
const WORKOUT_MINUTES = 63;

/** Мобільний: виконати всі підходи всіх вправ (значення — підставлені рекомендації). */
async function completeAllSets(page: Page) {
  const complete = page.getByRole("button", { name: "Виконати підхід", exact: true });
  const next = visible(page.getByRole("button", { name: /^(Наступна вправа|Далі: )/ }));
  for (let guard = 0; guard < 120; guard++) {
    await skipRest(page);
    if (await complete.isVisible().catch(() => false)) {
      await complete.click();
      await page.waitForTimeout(400);
      continue;
    }
    if (await next.isVisible().catch(() => false)) {
      await next.click();
      await page.waitForTimeout(400);
      continue;
    }
    break;
  }
  await skipRest(page);
  await page.waitForTimeout(3_000); // черга синхронізації підходів
}

async function workoutFlow(shotTime: number): Promise<string | null> {
  // Обʼєкт, а не let: присвоєння всередині колбеків TypeScript не відстежує.
  const started: { url: string | null; at: number } = { url: null, at: 0 };

  // 1. Десктоп: старт наступного дня, 24 хв, 2 підходи першої вправи.
  //    Годинник — реальний: тривалість рахується від started_at із сервера.
  await withContext("desktop", "real", async (page, ctx) => {
    const kind = "desktop";
    await goto(page, "/");
    const start = visible(page.getByRole("button", { name: "Почати тренування" }));
    if (await start.isVisible().catch(() => false)) {
      await start.click();
    } else {
      await goto(page, "/workouts");
      await visible(page.getByRole("button", { name: "Почати", exact: true })).click();
    }
    await page.waitForURL(/\/workout\/[0-9a-f-]{36}/, { timeout: 60_000 });
    started.url = new URL(page.url()).pathname;
    started.at = Date.now();
    log(`Тренування почато: ${started.url}`);
    await page.getByRole("button", { name: "Виконати підхід 1", exact: true }).waitFor({ timeout: 30_000 });

    await ctx.clock.fastForward("24:00");
    await step("desktop: підходи 1–2", async () => {
      await completeSet(page, kind, 1);
      await page.waitForTimeout(500);
      await skipRest(page);
      await completeSet(page, kind, 2);
      await ctx.clock.fastForward("00:35");
    });
    await shot(page, kind, "workout-active");
    await step("desktop: таймер відпочинку", async () => {
      await shot(page, kind, "workout-rest-timer", { element: cardWithHeading(page, "Таймер відпочинку") });
    });
    await skipRest(page);

    await step("desktop: чому така вага", async () => {
      await visible(page.getByRole("button", { name: "Чому така вага?" })).click();
      await page.getByRole("dialog").first().waitFor();
      await shot(page, kind, "workout-why-weight", { keepFocus: true });
      await page.keyboard.press("Escape");
    });
    await step("desktop: додати вправу", async () => {
      await visible(page.getByRole("button", { name: "Додати вправу" })).click();
      await page.getByRole("dialog", { name: "Додати вправу" }).waitFor();
      await shot(page, kind, "workout-add-exercise", { keepFocus: true });
      await page.keyboard.press("Escape");
    });
    await offlineShot(page, ctx, kind);
  });
  const workoutUrl = started.url;
  if (!workoutUrl) return null;

  // 2. Мобільний: те саме тренування (стан переданий), 3-й підхід, панель вправ, завершення.
  await withContext("mobile", "real", async (page, ctx) => {
    const kind = "mobile";
    await goto(page, workoutUrl);
    await ctx.clock.fastForward("23:00");
    await shot(page, kind, "workout-active");
    await step("mobile: таймер відпочинку", async () => {
      await completeSet(page, kind, 3);
      await ctx.clock.fastForward("00:35");
      await shot(page, kind, "workout-rest-timer");
      await skipRest(page);
    });
    await step("mobile: чому така вага", async () => {
      await visible(page.getByRole("button", { name: "Чому така вага?" })).click();
      await page.getByRole("dialog").first().waitFor();
      await shot(page, kind, "workout-why-weight", { keepFocus: true });
      await page.keyboard.press("Escape");
    });
    await step("mobile: список вправ", async () => {
      await page.locator('header button[aria-haspopup="dialog"]').first().click();
      await page.getByRole("dialog", { name: "Вправи" }).waitFor();
      await shot(page, kind, "workout-exercise-sheet", { keepFocus: true });
      await page.keyboard.press("Escape");
      await page.getByRole("dialog", { name: "Вправи" }).waitFor({ state: "hidden" });
    });
    await step("mobile: додати вправу", async () => {
      await visible(page.getByRole("button", { name: "Додати вправу" })).click();
      await page.getByRole("dialog", { name: "Додати вправу" }).waitFor();
      await shot(page, kind, "workout-add-exercise", { keepFocus: true });
      await page.keyboard.press("Escape");
    });
    await offlineShot(page, ctx, kind);

    await step("mobile: решта підходів", async () => {
      await completeAllSets(page);
    });
  });

  // 3. Завершення через WORKOUT_MINUTES хв від старту + підсумок.
  const waitMs = started.at + WORKOUT_MINUTES * 60_000 - Date.now();
  if (waitMs > 0) {
    log(`Чекаю ${Math.ceil(waitMs / 60_000)} хв, щоб тривалість тренування була ~${WORKOUT_MINUTES} хв…`);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  await finishFlow(workoutUrl, started.at, shotTime);
  return workoutUrl;
}

/**
 * Завершення тренування і знімки підсумку. Годинник браузера — на
 * startedAt + WORKOUT_MINUTES: сервер приймає час завершення з клієнта,
 * якщо він не в майбутньому, тож тривалість буде саме такою (навіть якщо
 * комп'ютер засинав під час очікування).
 */
async function finishFlow(workoutUrl: string, startedAt: number, shotTime: number) {
  const finishAt = Math.min(startedAt + WORKOUT_MINUTES * 60_000, Date.now() - 5_000);
  await withContext("mobile", finishAt, async (page) => {
    const kind = "mobile";
    await goto(page, workoutUrl);
    if (new URL(page.url()).pathname.startsWith("/login")) throw new Error("сесія завершилась — запустіть знову");
    await step("mobile: решта підходів", async () => {
      await completeAllSets(page);
    });
    await step("mobile: завершення тренування", async () => {
      await page.locator('header button[aria-haspopup="dialog"]').first().click();
      const sheet = page.getByRole("dialog", { name: "Вправи" });
      await sheet.getByRole("button", { name: "Завершити тренування" }).click();
      const confirm = page
        .getByRole("alertdialog")
        .or(page.getByRole("dialog", { name: "Завершити тренування?" }))
        .getByRole("button", { name: "Завершити тренування" });
      // Діалог підтвердження — лише коли є невиконані підходи.
      if (await confirm.waitFor({ timeout: 5_000 }).then(() => true, () => false)) await confirm.click();
      await page.waitForURL(/\/summary/, { timeout: 60_000 });
      log("Тренування завершено");
      await shot(page, kind, "workout-summary");
      await shot(page, kind, "workout-summary-next", { element: cardWithHeading(page, "Наступного разу") });
    });
  });

  await withContext("desktop", shotTime, async (page) => {
    const kind = "desktop";
    await goto(page, `${workoutUrl}/summary`);
    await shot(page, kind, "workout-summary");
    await shot(page, kind, "workout-summary-next", { element: cardWithHeading(page, "Наступного разу") });
  });
}

/** Відновлення: завершити незакрите тренування і перезняти підсумок та історію. */
async function phaseFinish(email: string, password: string) {
  const supabase = await demoSupabase(email, password);
  const { data, error } = await supabase
    .from("workouts")
    .select("id, started_at")
    .eq("status", "in_progress")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const shotTime = await resolveShotTime(email, password);

  sharedState = undefined;
  await withContext("desktop", shotTime, async (page) => {
    await login(page, email, password);
  });
  if (data) {
    log(`Незавершене тренування: /workout/${data.id}`);
    await finishFlow(`/workout/${data.id}`, Date.parse(data.started_at), shotTime);
  } else {
    log("Незавершених тренувань немає — лише перезнімаю історію");
  }
  for (const kind of ["desktop", "mobile"] as const) {
    await withContext(kind, shotTime, async (page) => {
      await historyScreens(page, kind);
    });
  }
}

async function historyScreens(page: Page, kind: Kind) {
  const found: { detail: string | null } = { detail: null };
  const list = page.locator('section[aria-label="Історія тренувань"]');
  await step(`${kind}: історія`, async () => {
    await goto(page, "/workouts/history");
    await shot(page, kind, "history");
    const hrefs = await list
      .locator('a[href^="/workouts/"]')
      .evaluateAll((links) =>
        links
          .map((a) => a.getAttribute("href") ?? "")
          .filter((h) => /^\/workouts\/[0-9a-f-]{36}$/.test(h)),
      );
    const unique = [...new Set(hrefs)];
    // Перше в списку — щойно завершене повне тренування.
    found.detail = unique[0] ?? null;
  });
  if (kind === "desktop") {
    await step("desktop: розгорнута картка", async () => {
      const cards = list.locator('button[aria-expanded="false"][aria-controls]');
      await cards.first().click();
      await page.waitForTimeout(500);
      await shot(page, kind, "history-expanded");
    });
  }
  const detail = found.detail;
  if (detail) {
    await step(`${kind}: сторінка тренування`, async () => {
      await goto(page, detail);
      await shot(page, kind, "workout-detail");
    });
    await step(`${kind}: редагування тренування`, async () => {
      await goto(page, `${detail}/edit`);
      await shot(page, kind, "workout-edit");
    });
  } else {
    fail(`${kind}: сторінка тренування`, "у списку історії немає посилань на тренування");
  }
}

async function progressScreens(page: Page, kind: Kind) {
  await step(`${kind}: прогрес`, async () => {
    await goto(page, "/progress");
    await step(`${kind}: прогрес — період 3 міс`, async () => {
      await visible(page.getByRole("radiogroup", { name: "Період" }).getByRole("radio", { name: "3 міс" })).click();
    });
    await step(`${kind}: прогрес — жим лежачи`, async () => {
      await visible(page.getByRole("button", { name: /^Вправа:/ })).click();
      await page.getByRole("menuitemradio", { name: /Жим штанги лежачи/ }).first().click();
    });
    await shot(page, kind, "progress");
  });
  const metric = (name: string) =>
    visible(page.getByRole("radiogroup", { name: "Показник графіка" }).getByRole("radio", { name }));
  const chartCard = page.locator("section").filter({ has: page.getByRole("radiogroup", { name: "Показник графіка" }) }).last();
  await step(`${kind}: графік робочої ваги`, async () => {
    await metric("Вага").click();
    await shot(page, kind, "progress-weight", { element: chartCard });
  });
  await step(`${kind}: графік 1ПМ`, async () => {
    await metric("Орієнт. 1ПМ").click();
    await shot(page, kind, "progress-e1rm", { element: chartCard });
  });
  await step(`${kind}: тоннаж`, async () => {
    await shot(page, kind, "progress-volume", { element: cardWithHeading(page, "Тоннаж за тиждень") });
  });
  await step(`${kind}: рекорди`, async () => {
    await shot(page, kind, "progress-records", { element: cardWithHeading(page, "Особисті рекорди") });
  });
  await step(`${kind}: вага тіла`, async () => {
    await shot(page, kind, "progress-body-weight", { element: cardWithHeading(page, /^Вага тіла/) });
  });
}

async function programScreens(page: Page, kind: Kind) {
  const found: { editor: string | null } = { editor: null };
  await step(`${kind}: програми`, async () => {
    await goto(page, "/programs");
    await shot(page, kind, "programs");
    const hrefs = await page
      .locator('a[href^="/programs/"]')
      .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
    found.editor = hrefs.find((h) => /^\/programs\/[0-9a-f-]{36}$/.test(h) && !h.startsWith("/programs/10000000-")) ?? null;
  });
  await step(`${kind}: редактор програми`, async () => {
    if (!found.editor) throw new Error("не знайдено посилання на власну програму");
    await goto(page, found.editor);
    const row = page.locator('button[aria-expanded="false"][aria-controls]', { hasText: "Жим штанги лежачи" });
    await visible(row).click();
    await page.waitForTimeout(400);
    await shot(page, kind, "program-editor");
  });
  await step(`${kind}: перегляд шаблону`, async () => {
    await goto(page, `/programs/${TEMPLATE_UPPER_LOWER}`);
    await shot(page, kind, "template-view");
  });
}

async function otherScreens(page: Page, kind: Kind) {
  await step(`${kind}: бібліотека вправ`, async () => {
    await goto(page, "/exercises");
    await visible(page.getByRole("button", { name: "Груди", exact: true })).click();
    await page.waitForTimeout(500);
    await shot(page, kind, "exercises");
  });
  await step(`${kind}: створити вправу`, async () => {
    await visible(page.getByRole("button", { name: "Створити вправу" })).click();
    await page.getByRole("dialog").first().waitFor();
    await shot(page, kind, "exercise-create", { keepFocus: true });
    await page.keyboard.press("Escape");
  });
  await step(`${kind}: налаштування`, async () => {
    await goto(page, "/settings");
    await shot(page, kind, "settings", { fullPage: true });
  });
  await step(`${kind}: 404`, async () => {
    await goto(page, "/tsiieyi-storinky-nemaie");
    await shot(page, kind, "not-found");
  });
  await step(`${kind}: privacy`, async () => {
    await goto(page, "/privacy");
    await shot(page, kind, "privacy");
  });
}

async function phaseApp(email: string, password: string) {
  const shotTime = await resolveShotTime(email, password);
  log(`«Зараз» на знімках: ${new Date(shotTime).toLocaleString("uk-UA", { timeZone: TZ })} (Київ)`);

  sharedState = undefined;
  for (const kind of ["desktop", "mobile"] as const) {
    await withContext(kind, shotTime, async (page) => {
      if (kind === "desktop") await login(page, email, password);
      await staticScreensStart(page, kind);
    });
  }

  await workoutFlow(shotTime);

  for (const kind of ["desktop", "mobile"] as const) {
    await withContext(kind, shotTime, async (page) => {
      await historyScreens(page, kind);
      await progressScreens(page, kind);
      await programScreens(page, kind);
      await otherScreens(page, kind);
    });
  }
}

// ───────────────────────────── index.md і zip ─────────────────────────────

function writeIndex() {
  const present = readManifest()
    .filter((e) => fs.existsSync(path.join(OUT_DIR, e.file)))
    .sort((a, b) => a.file.localeCompare(b.file));
  const rows = present.map((e, i) => {
    const s = SCREENS[e.id];
    return `| ${e.file} | ${s.what} | Рисунок 3.${i + 1} – ${s.title} (${KIND_LABEL[e.kind]}) |`;
  });
  const md = [
    "# Скріншоти GainStep",
    "",
    `Знято: ${new Date().toLocaleString("uk-UA", { timeZone: TZ })} · ${BASE_URL}`,
    "",
    "Десктоп — 1440×900 (×2), мобільний — 390×844 (iPhone, ×3). Тема темна, мова українська, одиниці — кг.",
    "",
    "| Файл | Що на ньому | Пропонований підпис |",
    "| --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
  fs.writeFileSync(path.join(OUT_DIR, "index.md"), md);
  return present.map((e) => e.file);
}

/** Мінімальний ZIP (deflate) без зовнішніх залежностей. */
function writeZip(target: string, files: { name: string; data: Buffer }[]) {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const deflated = zlib.deflateRawSync(file.data, { level: 9 });
    const stored = deflated.length >= file.data.length;
    const body = stored ? file.data : deflated;
    const crc = zlib.crc32(file.data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6); // UTF-8 імена
    header.writeUInt16LE(stored ? 0 : 8, 8);
    header.writeUInt16LE(dosTime, 10);
    header.writeUInt16LE(dosDate, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(body.length, 18);
    header.writeUInt32LE(file.data.length, 22);
    header.writeUInt16LE(name.length, 26);
    header.writeUInt16LE(0, 28);
    local.push(header, name, body);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(stored ? 0 : 8, 10);
    entry.writeUInt16LE(dosTime, 12);
    entry.writeUInt16LE(dosDate, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(file.data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += header.length + name.length + body.length;
  }
  const centralSize = central.reduce((sum, b) => sum + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  fs.writeFileSync(target, Buffer.concat([...local, ...central, end]));
}

function packResults() {
  const pngs = writeIndex();
  const files = [...pngs, "index.md"].map((name) => ({ name, data: fs.readFileSync(path.join(OUT_DIR, name)) }));
  writeZip(ZIP_FILE, files);
  log(`Архів: ${path.relative(process.cwd(), ZIP_FILE)} (${pngs.length} PNG + index.md)`);
}

// ───────────────────────────── Запуск ─────────────────────────────

async function main() {
  const phase = process.argv[2];
  if (phase !== "onboarding" && phase !== "app" && phase !== "finish") {
    console.error("Використання: node scripts/screenshots.ts <onboarding|app|finish>");
    process.exit(1);
  }
  const email = process.env.DEMO_EMAIL;
  const password = process.env.DEMO_PASSWORD;
  if (!email || !password) {
    console.error("У .env.local немає DEMO_EMAIL або DEMO_PASSWORD");
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  log(`── Фаза ${{ onboarding: "A (онбординг)", app: "B (застосунок)", finish: "завершення тренування" }[phase]} · ${BASE_URL}`);

  browser = await chromium.launch();
  try {
    if (phase === "onboarding") await phaseOnboarding(email, password);
    else if (phase === "finish") await phaseFinish(email, password);
    else await phaseApp(email, password);
  } finally {
    await browser.close();
  }

  packResults();
  if (failures.length > 0) {
    log(`Не вдалося зняти (${failures.length}):`);
    for (const f of failures) log(`  • ${f}`);
  } else {
    log("Усі екрани фази знято.");
  }
}

main().catch((error) => {
  fail("Фатальна помилка", error);
  process.exit(1);
});
