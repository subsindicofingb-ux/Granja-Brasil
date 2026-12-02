"use client";

import { useTransition } from "react";
import { ChevronDown } from "lucide-react";
import { selectCondominiumAction } from "@/lib/auth/actions";
import type { MembershipWithCondo } from "@/lib/auth/types";
import { getRolePermissions } from "@/lib/auth/roles";
import { Button } from "@/components/ui/button";

interface CondoSwitcherProps {
  memberships: MembershipWithCondo[];
  activeSlug: string;
  currentName?: string;
}

export function CondoSwitcher({ memberships, activeSlug, currentName }: CondoSwitcherProps) {
  const [pending, startTransition] = useTransition();
  const active = memberships.find((membership) => membership.condominium.slug === activeSlug);
  const label = active?.condominium.name ?? currentName ?? "Condomínio";

  if (memberships.length <= 1) {
    return null;
  }

  return (
    <div className="relative">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg border border-sidebar-border bg-sidebar-accent/40 px-3 py-2 text-sidebar-foreground hover:bg-sidebar-accent/70">
          <span className="min-w-0">
            <span className="block text-[10px] uppercase tracking-wide text-sidebar-foreground/60">
              Condomínio atual
            </span>
            <span className="block truncate text-sm font-semibold">{label}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-sidebar-foreground/70">
            Trocar
            <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" />
          </span>
        </summary>
        <div className="absolute left-0 top-full z-20 mt-2 max-h-[min(24rem,calc(100vh-8rem))] w-60 overflow-y-auto overscroll-contain rounded-lg border bg-card p-1 shadow-lg">
          {memberships.map((membership) => {
            const isActive = membership.condominium.slug === activeSlug;

            return (
              <Button
                key={membership.id}
                type="button"
                variant="ghost"
                disabled={pending || isActive}
                className="h-auto w-full justify-start px-3 py-2 text-left text-sm font-normal"
                onClick={() => {
                  startTransition(async () => {
                    await selectCondominiumAction(membership.condominium.slug);
                  });
                }}
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{membership.condominium.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {isActive ? "Aberto agora" : getRolePermissions(membership.role).label}
                  </p>
                </div>
              </Button>
            );
          })}
        </div>
      </details>
    </div>
  );
}
