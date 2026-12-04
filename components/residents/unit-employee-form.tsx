"use client";

import { useActionState } from "react";
import Link from "next/link";
import {
  createUnitEmployeeAction,
  updateUnitEmployeeAction,
} from "@/lib/actions/unit-employees";
import { formatUnitWithTower } from "@/lib/residents/labels";
import type { UnitWithTower } from "@/lib/services/units";
import { FormAlert } from "@/components/shared/feedback";
import { PhotoField } from "@/components/shared/photo-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface UnitEmployeeFormProps {
  condoSlug: string;
  units: UnitWithTower[];
  mode: "create" | "edit";
  employeeId?: string;
  defaultValues?: {
    unitId?: string;
    fullName?: string;
    email?: string | null;
    phone?: string | null;
    photoUrl?: string | null;
  };
}

export function UnitEmployeeForm({
  condoSlug,
  units,
  mode,
  employeeId,
  defaultValues,
}: UnitEmployeeFormProps) {
  const action = mode === "create" ? createUnitEmployeeAction : updateUnitEmployeeAction;
  const [state, formAction, pending] = useActionState(action, {});

  return (
    <form action={formAction} encType="multipart/form-data" className="space-y-4">
      <input type="hidden" name="condo_slug" value={condoSlug} />
      {employeeId ? <input type="hidden" name="employee_id" value={employeeId} /> : null}
      {mode === "edit" ? (
        <input type="hidden" name="existing_photo_url" value={defaultValues?.photoUrl ?? ""} />
      ) : null}
      {units.length === 1 ? <input type="hidden" name="unit_id" value={units[0]?.id ?? ""} /> : null}

      <FormAlert error={state.error} success={state.success} />

      <PhotoField
        label="Foto do funcionário"
        currentPhotoUrl={defaultValues?.photoUrl}
        enableCamera
      />
      <p className="text-xs text-muted-foreground">
        A foto do rosto é usada pelo síndico ou pela portaria para sincronizar os aparelhos faciais
        da torre.
      </p>

      <div className="space-y-2">
        <Label htmlFor="full_name">Nome</Label>
        <Input
          id="full_name"
          name="full_name"
          defaultValue={defaultValues?.fullName}
          required
        />
      </div>

      {units.length > 1 ? (
        <div className="space-y-2">
          <Label htmlFor="unit_id">Unidade</Label>
          <select
            id="unit_id"
            name="unit_id"
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
            defaultValue={defaultValues?.unitId ?? units[0]?.id}
            required
          >
            {units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {formatUnitWithTower(unit)}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div className="space-y-2">
        <Label htmlFor="phone">Telefone (opcional)</Label>
        <Input id="phone" name="phone" defaultValue={defaultValues?.phone ?? ""} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="email">E-mail (opcional)</Label>
        <Input id="email" name="email" type="email" defaultValue={defaultValues?.email ?? ""} />
      </div>

      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Salvando..." : mode === "create" ? "Cadastrar funcionário" : "Salvar"}
        </Button>
        <Button variant="outline" asChild>
          <Link href={`/app/${condoSlug}/employees`}>Voltar</Link>
        </Button>
      </div>
    </form>
  );
}
