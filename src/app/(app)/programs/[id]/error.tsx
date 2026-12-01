"use client";

import { ErrorView } from "@/components/app-shell/error-view";

/** Помилка редактора програми — усередині каркаса. */
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView error={error} retry={retry} />;
}
