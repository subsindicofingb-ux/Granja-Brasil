"use client";

import { useActionState } from "react";
import { createWaterMeterReadingAction } from "@/lib/actions/water-meters";
import { FormAlert } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface WaterMeterReadingFormProps {
  condoSlug: string;
  defaultDate: string;
  targetCondominiumId?: string;
  fieldKey?: string;
}

export function WaterMeterReadingForm({
  condoSlug,
  defaultDate,
  targetCondominiumId,
  fieldKey = "reading",
}: WaterMeterReadingFormProps) {
  const [state, formAction, pending] = useActionState(createWaterMeterReadingAction, {});
  const dateId = `reading_date-${fieldKey}`;
  const valueId = `reading_value-${fieldKey}`;

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="condo_slug" value={condoSlug} />
      {targetCondominiumId && (
        <input type="hidden" name="target_condominium_id" value={targetCondominiumId} />
      )}

      <FormAlert error={state.error} success={state.success} />

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={dateId}>Data da leitura</Label>
          <Input
            id={dateId}
            name="reading_date"
            type="date"
            defaultValue={defaultDate}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={valueId}>Leitura acumulada (m³)</Label>
          <Input
            id={valueId}
            name="reading_value"
            type="text"
            inputMode="decimal"
            placeholder="1234,567"
            autoComplete="off"
            required
          />
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Informe a leitura com vírgula para os decimais (ex.: 1234,567). O consumo diário é calculado
        pela diferença em relação à leitura anterior. Se registrar novamente na mesma data, a
        medição será atualizada.
      </p>

      <Button type="submit" disabled={pending}>
        {pending ? "Salvando..." : "Registrar leitura"}
      </Button>
    </form>
  );
}
