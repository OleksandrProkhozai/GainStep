"use client";

/**
 * Помилка в кореневому layout: замінює весь документ, тому — власні <html> і
 * <body>, без провайдерів (next-intl, тема) і без globals.css. Стиль —
 * мінімальний inline у кольорах застосунку. Мову беремо з cookie, яку ставить
 * застосунок (як LANG_SCRIPT у layout); без неї — англійська.
 */

import { useEffect, useSyncExternalStore } from "react";
import { LOCALE_COOKIE } from "@/i18n/config";

const TEXT = {
  en: {
    title: "Something went wrong",
    text: "GainStep couldn’t load. Your saved workouts are safe — try again in a moment.",
    retry: "Try again",
    home: "Go to home",
  },
  uk: {
    title: "Щось пішло не так",
    text: "Не вдалося завантажити GainStep. Збережені тренування в безпеці — спробуйте ще раз.",
    retry: "Спробувати ще раз",
    home: "На головну",
  },
} as const;

type Lang = keyof typeof TEXT;

function readLang(): Lang {
  return new RegExp(`(?:^|; )${LOCALE_COOKIE}=uk(?:;|$)`).test(document.cookie) ? "uk" : "en";
}

const noop = () => () => {};

const pill = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  height: 48,
  padding: "0 24px",
  borderRadius: 9999,
  fontSize: 15,
  fontWeight: 700,
  textDecoration: "none",
  cursor: "pointer",
  font: "inherit",
} as const;

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  // На сервері й під час гідратації — en, далі — мова з cookie.
  const lang = useSyncExternalStore(noop, readLang, () => "en" as Lang);
  const t = TEXT[lang];
  const message = process.env.NODE_ENV !== "production" && error instanceof Error ? error.message : null;

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang={lang}>
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          boxSizing: "border-box",
          background: "#0E0F11",
          color: "#F4F5F6",
          fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
          textAlign: "center",
        }}
      >
        <title>{`${t.title} · GainStep`}</title>
        <main role="alert" style={{ maxWidth: 420 }}>
          <p style={{ margin: 0, fontSize: 20, fontWeight: 800, letterSpacing: "-0.02em" }}>
            Gain<span style={{ color: "#C6F432" }}>Step</span>
          </p>
          <h1 style={{ margin: "28px 0 0", fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em" }}>{t.title}</h1>
          <p style={{ margin: "8px 0 0", fontSize: 15, lineHeight: 1.5, color: "#8B8F98" }}>{t.text}</p>
          {message && (
            <p
              style={{
                margin: "12px 0 0",
                padding: "8px 12px",
                borderRadius: 8,
                background: "rgb(244 245 246 / 5%)",
                fontFamily: "ui-monospace, monospace",
                fontSize: 12,
                color: "#8B8F98",
                wordBreak: "break-word",
              }}
            >
              {message}
            </p>
          )}
          <div style={{ marginTop: 32, display: "flex", flexWrap: "wrap", gap: 12, justifyContent: "center" }}>
            <button
              type="button"
              onClick={retry}
              style={{ ...pill, border: "none", background: "#C6F432", color: "#0E0F11" }}
            >
              {t.retry}
            </button>
            {/* Звичайне посилання (не next/link): роутер може бути зламаний разом з layout. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- повне перезавантаження навмисне */}
            <a href="/" style={{ ...pill, border: "1px solid #2A2C31", color: "#F4F5F6" }}>
              {t.home}
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
