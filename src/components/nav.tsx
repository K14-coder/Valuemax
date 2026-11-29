"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const items = [
  { href: "/", label: "Dashboard" },
  { href: "/inbox", label: "Mailbox" },
  { href: "/outbox", label: "Outbox" },
  { href: "/new-parts", label: "New parts" },
  { href: "/quotes", label: "Supplier quotes" },
  { href: "/runs", label: "Agent runs" },
  { href: "/recommendations", label: "Recommendations" },
  { href: "/products", label: "Products & BOMs" },
  { href: "/costs", label: "Cost tracking" },
  { href: "/mcp", label: "valuemize MCP" },
];

export function Nav({ counts }: { counts: Record<string, number> }) {
  const path = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto md:flex-col">
      {items.map((i) => {
        const active = i.href === "/" ? path === "/" : path.startsWith(i.href);
        const n = counts[i.href];
        return (
          <Link
            key={i.href}
            href={i.href}
            className={`flex items-center justify-between gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-sm ${active ? "bg-white/10 font-medium text-white" : "text-white/65 hover:bg-white/5 hover:text-white"}`}
          >
            {i.label}
            {n ? <span className="rounded-full bg-brand px-1.5 text-[11px] font-semibold text-white">{n}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}
