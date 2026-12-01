"use client";

import { ErrorView } from "@/components/app-shell/error-view";

/** Помилка на сторінці застосунку — усередині каркаса (меню лишається). */
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView error={error} retry={retry} />;
}
