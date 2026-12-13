"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { useTenancy } from "@/lib/tenancy";
import { activeViewsPill, viewsPills } from "@/lib/views-hub/routes";

/** Pills under "← Back to Views" so people can hop between views without the hub. */
export function ViewsPillBar({ className = "mb-4" }: { className?: string }) {
  const { basePath } = useTenancy();
  const active = activeViewsPill(usePathname() ?? "");
  return (
    <nav aria-label="Views" data-testid="views-pill-bar" className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {viewsPills(basePath).map((pill) => (
        <Link
          key={pill.id}
          href={pill.href}
          data-pill={pill.id}
          aria-current={active === pill.id ? "page" : undefined}
          className={cn(
            "rounded-full border px-3 py-1 text-[12.5px] transition-colors",
            active === pill.id
              ? "border-[#5b4ce6] bg-[#f4f3ff] font-semibold text-[#3f35b5]"
              : "border-[#e6e8ee] bg-white text-[#4b5163] hover:border-[#c9c4f5] hover:text-[#1c2230]",
          )}
        >
          {pill.label}
        </Link>
      ))}
    </nav>
  );
}
