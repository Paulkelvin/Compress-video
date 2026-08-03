"use client";

import { useState } from "react";
import { useMediaQuery } from "@/hooks/useMediaQuery";

interface CollapsibleSectionProps {
  title: string;
  children: React.ReactNode;
}

/**
 * Folds a block of refinements behind a toggle on a phone, open by default on
 * a screen wide enough to spare the room. The essentials — the action card
 * above this — already work without ever opening it.
 *
 * `open` is only ever *seeded* from the viewport, once: after that, it is a
 * normal controlled value driven by `onToggle`, so a later re-render (typing
 * in an unrelated field, a resize) can never fight a toggle the user already
 * made by snapping it back to the media query's answer.
 */
export function CollapsibleSection({ title, children }: CollapsibleSectionProps) {
  const isWideEnoughToDefaultOpen = useMediaQuery("(min-width: 640px)");
  const [openOverride, setOpenOverride] = useState<boolean | null>(null);
  const open = openOverride ?? isWideEnoughToDefaultOpen;

  return (
    <details
      className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]"
      open={open}
      onToggle={(event) => setOpenOverride(event.currentTarget.open)}
    >
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold sm:px-5">{title}</summary>
      <div className="space-y-4 border-t border-[var(--border)] px-4 py-4 sm:px-5">{children}</div>
    </details>
  );
}
