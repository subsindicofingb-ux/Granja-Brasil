"use client";

import { useActionState } from "react";
import { assignExistingResidentRoleAction } from "@/lib/actions/occupancy";
import { FormAlert } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";

interface AssignResidentRoleButtonProps {
  condoSlug: string;
  residentId: string;
  role: "owner" | "tenant";
  label: string;
}

export function AssignResidentRoleButton({
  condoSlug,
  residentId,
  role,
  label,
}: AssignResidentRoleButtonProps) {
  const [state, formAction, pending] = useActionState(assignExistingResidentRoleAction, {});

  return (
    <form action={formAction} className="inline-flex flex-col items-end gap-2">
      <input type="hidden" name="condo_slug" value={condoSlug} />
      <input type="hidden" name="resident_id" value={residentId} />
      <input type="hidden" name="occupant_role" value={role} />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Salvando..." : label}
      </Button>
      <FormAlert error={state.error} success={state.success} />
    </form>
  );
}
