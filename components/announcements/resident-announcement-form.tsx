"use client";

import { useActionState } from "react";
import Link from "next/link";
import { createResidentAnnouncementAction } from "@/lib/actions/announcements";
import { FormAlert } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface ResidentAnnouncementFormProps {
  condoSlug: string;
}

export function ResidentAnnouncementForm({ condoSlug }: ResidentAnnouncementFormProps) {
  const [state, formAction, pending] = useActionState(createResidentAnnouncementAction, {});

  return (
    <form action={formAction} className="space-y-4" encType="multipart/form-data">
      <input type="hidden" name="condo_slug" value={condoSlug} />

      <FormAlert error={state.error} success={state.success} />

      <fieldset className="space-y-3 rounded-lg border p-4">
        <legend className="px-1 text-base font-medium">Destinatário</legend>
        <div className="space-y-3">
          <label className="flex min-h-11 items-center gap-3 text-base">
            <input type="radio" name="destination" value="condominium" className="h-5 w-5" defaultChecked />
            Meu condomínio (falar com o síndico)
          </label>
          <label className="flex min-h-11 items-center gap-3 text-base">
            <input type="radio" name="destination" value="granja" className="h-5 w-5" />
            Granja Brasil Administração
          </label>
        </div>
      </fieldset>

      <div className="space-y-2">
        <Label htmlFor="title" className="text-base">Assunto</Label>
        <Input
          id="title"
          name="title"
          placeholder="Ex: Dúvida sobre taxa condominial"
          className="h-12 text-base"
          required
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="body" className="text-base">Mensagem</Label>
        <textarea
          id="body"
          name="body"
          rows={6}
          placeholder="Descreva sua solicitação ou dúvida..."
          className="flex w-full rounded-md border border-input bg-transparent px-3 py-3 text-base shadow-sm"
          required
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="attachment" className="text-base">Anexo (opcional)</Label>
        <Input
          id="attachment"
          name="attachment"
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          className="h-12 text-base file:text-base"
        />
        <p className="text-sm text-muted-foreground">JPG, PNG, WebP ou PDF (máx. 5 MB).</p>
      </div>

      <div className="flex flex-wrap gap-2 pt-2">
        <Button type="submit" className="min-h-12 text-base" disabled={pending}>
          {pending ? "Enviando..." : "Enviar mensagem"}
        </Button>
        <Button variant="outline" className="min-h-12 text-base" asChild>
          <Link href={`/app/${condoSlug}/announcements`}>Cancelar</Link>
        </Button>
      </div>
    </form>
  );
}
