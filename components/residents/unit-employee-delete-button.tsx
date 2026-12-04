"use client";

import { useActionState } from "react";
import { deleteUnitEmployeeAction } from "@/lib/actions/unit-employees";
import { FormAlert } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";

interface UnitEmployeeDeleteButtonProps {
  condoSlug: string;
  employeeId: string;
  employeeName: string;
}

export function UnitEmployeeDeleteButton({
  condoSlug,
  employeeId,
  employeeName,
}: UnitEmployeeDeleteButtonProps) {
  const [state, formAction, pending] = useActionState(deleteUnitEmployeeAction, {});

  return (
    <form
      action={formAction}
      className="space-y-3 border-t pt-4"
      onSubmit={(event) => {
        if (!window.confirm(`Excluir o funcionário ${employeeName}?`)) {
          event.preventDefault();
        }
      }}
    >
      <input type="hidden" name="condo_slug" value={condoSlug} />
      <input type="hidden" name="employee_id" value={employeeId} />
      <FormAlert error={state.error} />
      <Button type="submit" variant="destructive" disabled={pending}>
        {pending ? "Excluindo..." : "Excluir funcionário"}
      </Button>
    </form>
  );
}
