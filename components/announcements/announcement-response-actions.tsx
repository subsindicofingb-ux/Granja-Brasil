"use client";

import { useActionState } from "react";
import { dismissAnnouncementResponseAction } from "@/lib/actions/announcements";
import { FormAlert } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";

interface AnnouncementResponseActionsProps {
  condoSlug: string;
  announcementId: string;
}

export function AnnouncementResponseActions({
  condoSlug,
  announcementId,
}: AnnouncementResponseActionsProps) {
  const [state, formAction, pending] = useActionState(dismissAnnouncementResponseAction, {});

  return (
    <form action={formAction} className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
      <input type="hidden" name="condo_slug" value={condoSlug} />
      <input type="hidden" name="announcement_id" value={announcementId} />
      <p className="text-base font-semibold text-amber-950">Aguardando resposta</p>
      <p className="text-base leading-relaxed text-amber-950">
        Responda a mensagem abaixo. Se não for preciso responder, encerre a pendência para ela sair do alerta.
      </p>
      <FormAlert error={state.error} success={state.success} />
      <Button type="submit" variant="outline" className="min-h-12 bg-white text-base" disabled={pending}>
        {pending ? "Salvando..." : "Não precisa de resposta"}
      </Button>
    </form>
  );
}
