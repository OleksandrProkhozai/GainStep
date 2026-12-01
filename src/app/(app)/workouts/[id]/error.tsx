"use client";

import { ErrorView } from "@/components/app-shell/error-view";

/** Помилка сторінки тренування з історії — усередині каркаса. */
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView error={error} retry={retry} />;
}
