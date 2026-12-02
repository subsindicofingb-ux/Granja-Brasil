"use client";

import { useActionState } from "react";
import { linkAccountToCondominiumsAction } from "@/lib/auth/actions";
import { ROLES } from "@/lib/constants";
import type { PublicCondominiumOption } from "@/lib/services/registration-requests";
import { isGeneralCondominium } from "@/lib/condominiums/display";
import { FormAlert } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface LinkSyndicCondominiumsFormProps {
  condoSlug: string;
  condominiums: PublicCondominiumOption[];
}

export function LinkSyndicCondominiumsForm({
  condoSlug,
  condominiums,
}: LinkSyndicCondominiumsFormProps) {
  const [state, formAction, pending] = useActionState(linkAccountToCondominiumsAction, {});
  const buildings = condominiums.filter((condo) => !isGeneralCondominium(condo.slug));

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="condo_slug" value={condoSlug} />

      <FormAlert error={state.error} success={state.success} />

      <div className="space-y-2">
        <Label htmlFor="syndic_email">E-mail da conta</Label>
        <Input
          id="syndic_email"
          name="email"
          type="email"
          placeholder="sindico@email.com"
          required
          disabled={pending}
        />
        <p className="text-xs text-muted-foreground">
          Uma conta só. A pessoa não cria outra senha para cada condomínio.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="syndic_role">Função</Label>
        <select
          id="syndic_role"
          name="role"
          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          defaultValue={ROLES.SYNDIC}
          disabled={pending}
        >
          <option value={ROLES.SYNDIC}>Síndico</option>
          <option value={ROLES.ADMIN}>Administrador</option>
        </select>
      </div>

      <fieldset className="space-y-2" disabled={pending}>
        <legend className="text-sm font-medium">Condomínios</legend>
        <div className="max-h-64 space-y-2 overflow-y-auto rounded-md border p-3">
          {buildings.map((condo) => (
            <label key={condo.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="condominium_id" value={condo.id} className="h-4 w-4" />
              {condo.name}
            </label>
          ))}
        </div>
      </fieldset>

      <Button type="submit" disabled={pending || buildings.length === 0}>
        {pending ? "Vinculando..." : "Vincular condomínios"}
      </Button>
    </form>
  );
}
