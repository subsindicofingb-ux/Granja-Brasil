"use client";

import { useState } from "react";
import { useActionState } from "react";
import { endUnitOccupancyAction } from "@/lib/actions/occupancy";
import { FormAlert } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";

interface EndOccupancyFormProps {
  condoSlug: string;
  residentId: string;
  residentName: string;
  roleLabel: string;
}

export function EndOccupancyForm({
  condoSlug,
  residentId,
  residentName,
  roleLabel,
}: EndOccupancyFormProps) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<"archive" | "purge" | "">("");
  const [state, formAction, pending] = useActionState(endUnitOccupancyAction, {});

  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        Encerrar ocupação
      </Button>
    );
  }

  return (
    <form action={formAction} className="mt-3 space-y-3 rounded-md border border-amber-200 bg-amber-50 p-3">
      <input type="hidden" name="condo_slug" value={condoSlug} />
      <input type="hidden" name="resident_id" value={residentId} />
      <input type="hidden" name="occupancy_choice" value={choice} />

      <p className="text-sm text-amber-950">
        {residentName} deixa de ser {roleLabel.toLowerCase()} desta unidade. Quem entrar depois não
        vê o histórico antigo. Cadastre a próxima pessoa só depois de confirmar.
      </p>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-amber-950">O que fazer com o histórico?</legend>
        <label className="flex items-start gap-2 text-sm text-amber-950">
          <input
            type="radio"
            name="occupancy_choice_ui"
            className="mt-1"
            checked={choice === "purge"}
            onChange={() => setChoice("purge")}
          />
          <span>
            Apagar cadastro e histórico. Some a pessoa, as reservas feitas por ela, as mensagens
            particulares e os veículos vinculados.
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-amber-950">
          <input
            type="radio"
            name="occupancy_choice_ui"
            className="mt-1"
            checked={choice === "archive"}
            onChange={() => setChoice("archive")}
          />
          <span>
            Guardar para a administração. A pessoa sai da unidade e o próximo ocupante não vê
            reservas, mensagens nem veículos. O síndico ainda consulta o que ficou.
          </span>
        </label>
      </fieldset>

      <FormAlert error={state.error} />

      <div className="flex gap-2">
        <Button type="submit" variant="destructive" size="sm" disabled={pending || !choice}>
          {pending ? "Confirmando..." : "Confirmar"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => setOpen(false)}
        >
          Cancelar
        </Button>
      </div>
    </form>
  );
}
