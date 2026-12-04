"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarDays,
  Car,
  DoorOpen,
  Home,
  Inbox,
  LayoutDashboard,
  Megaphone,
  MoreHorizontal,
  Package,
  UserCheck,
  Users,
} from "lucide-react";
import type { CondoAccess } from "@/lib/auth/types";
import { isCommercialCondominium } from "@/lib/condominiums/commercial";
import { ROLES, type NavIcon } from "@/lib/constants";
import { getVisibleNavItems } from "@/lib/navigation";
import { cn } from "@/lib/utils";

const iconMap = {
  LayoutDashboard,
  Home,
  CalendarDays,
  Megaphone,
  UserCheck,
  DoorOpen,
  Car,
  Inbox,
  Package,
  Users,
} as const;

function getPrimaryHrefs(access: Pick<CondoAccess, "role" | "condominium">): readonly string[] {
  if (isCommercialCondominium(access.condominium)) {
    return ["", "residents", "vehicles", "announcements"];
  }

  if (access.role === ROLES.RESIDENT) {
    return ["", "reservations", "announcements"];
  }

  if (access.role === ROLES.DOORMAN) {
    return ["", "visitors", "vehicles"];
  }

  return ["", "reservations", "announcements"];
}

function getMobileLabel(href: string, fallback: string): string {
  if (href === "") return "Início";
  if (href === "visitors") return "Visitas";
  if (href === "vehicles") return "Veículos";
  if (href === "reservations") return "Reservas";
  if (href === "announcements") return "Avisos";
  if (href === "residents") return "Pessoas";
  return fallback;
}

type MobileBottomNavProps = {
  condoSlug: string;
  access: CondoAccess;
  onOpenMore: () => void;
};

export function MobileBottomNav({ condoSlug, access, onOpenMore }: MobileBottomNavProps) {
  const pathname = usePathname();
  const basePath = `/app/${condoSlug}`;
  const visible = getVisibleNavItems(access);
  const primaryHrefs = getPrimaryHrefs(access);
  const primaryItems = primaryHrefs
    .map((href) => visible.find((item) => item.href === href))
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .slice(0, 4);

  if (primaryItems.length === 0) {
    return null;
  }

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 w-full overflow-hidden border-t border-sky-200/80 bg-sky-50/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
      aria-label="Menu principal"
    >
      <div
        className="grid w-full"
        style={{ gridTemplateColumns: `repeat(${primaryItems.length + 1}, minmax(0, 1fr))` }}
      >
        {primaryItems.map((item) => {
          const href = item.href ? `${basePath}/${item.href}` : basePath;
          const isActive =
            item.href === "" ? pathname === basePath : pathname.startsWith(href);
          const Icon = iconMap[item.icon as keyof typeof iconMap] ?? LayoutDashboard;
          const label = getMobileLabel(item.href, item.label);

          return (
            <Link
              key={item.href || "home"}
              href={href}
              className={cn(
                "flex min-h-[4.5rem] min-w-0 flex-col items-center justify-center gap-1 px-1 py-2 text-center",
                isActive ? "bg-sky-100 text-sky-900" : "text-slate-800",
              )}
            >
              <Icon className="h-7 w-7 shrink-0" aria-hidden />
              <span className="text-sm font-semibold leading-none">{label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={onOpenMore}
          className="flex min-h-[4.5rem] min-w-0 flex-col items-center justify-center gap-1 px-1 py-2 text-center text-slate-800"
        >
          <MoreHorizontal className="h-7 w-7 shrink-0" aria-hidden />
          <span className="text-sm font-semibold leading-none">Mais</span>
        </button>
      </div>
    </nav>
  );
}

export function isPrimaryMobileNavHref(
  href: string,
  access: Pick<CondoAccess, "role" | "condominium">,
): boolean {
  return getPrimaryHrefs(access).includes(href);
}

export type { NavIcon };
