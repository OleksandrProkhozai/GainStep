"use client";

import { ErrorView } from "@/components/app-shell/error-view";

/** Помилка онбордингу — на весь екран. */
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView error={error} retry={retry} fullPage />;
}
