"use client";

import { useId, useState } from "react";

type Tab = { id: string; label: string; content: React.ReactNode };

/** Pestañas del reporte: una sección a la vez en lugar de todo seguido. */
export function ReportTabs({ tabs }: { tabs: Tab[] }) {
  const [active, setActive] = useState(tabs[0]?.id);
  const base = useId();

  return (
    <div className="flex flex-col gap-5">
      <div
        role="tablist"
        aria-label="Secciones del reporte"
        className="sticky top-[4.25rem] z-10 -mx-1 flex gap-1 overflow-x-auto rounded-full border-2 border-ink bg-surface p-1 shadow-hard-sm [scrollbar-width:none]"
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            id={`${base}-${t.id}`}
            role="tab"
            aria-selected={active === t.id}
            aria-controls={`${base}-${t.id}-panel`}
            onClick={() => setActive(t.id)}
            className={`shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition ${
              active === t.id ? "bg-ink text-bg" : "text-muted hover:bg-surface-2 hover:text-ink"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div
          key={t.id}
          id={`${base}-${t.id}-panel`}
          role="tabpanel"
          aria-labelledby={`${base}-${t.id}`}
          hidden={active !== t.id}
          className="motion-safe:animate-[recap-in_0.35s_ease-out_both]"
        >
          {t.content}
        </div>
      ))}
    </div>
  );
}
