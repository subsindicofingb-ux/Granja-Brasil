"use client";

import { useMemo, useState } from "react";
import { useActionState } from "react";
import Link from "next/link";
import { createResidentAction, updateResidentAction } from "@/lib/actions/residents";
import {
  COMMERCIAL_RESIDENT_TYPE_OPTIONS,
  RESIDENT_TYPE_OPTIONS,
  formatUnitOptionLabel,
} from "@/lib/residents/labels";
import type { ResidentType } from "@/types";
import type { UnitWithTower } from "@/lib/services/units";
import { FormAlert } from "@/components/shared/feedback";
import { PhotoField } from "@/components/shared/photo-field";
import { ResidentAccessDeviceFields } from "@/components/access-devices/resident-access-device-fields";
import type { AccessDeviceOption } from "@/lib/access-devices/grant-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface ResidentFormProps {
  condoSlug: string;
  units: UnitWithTower[];
  mode: "create" | "edit";
  commercial?: boolean;
  condominiumNamesById?: Record<string, string>;
  accessDevices?: AccessDeviceOption[];
  accessDevicesByCondominiumId?: Record<string, AccessDeviceOption[]>;
  defaultAccessDeviceIds?: string[];
  defaultValues?: {
    residentId?: string;
    unitId?: string;
    fullName?: string;
    email?: string | null;
    phone?: string | null;
    photoUrl?: string | null;
    type?: ResidentType;
  };
}

export function ResidentForm({
  condoSlug,
  units,
  mode,
  commercial = false,
  condominiumNamesById,
  accessDevices = [],
  accessDevicesByCondominiumId,
  defaultAccessDeviceIds = [],
  defaultValues,
}: ResidentFormProps) {
  const action = mode === "create" ? createResidentAction : updateResidentAction;
  const [state, formAction, pending] = useActionState(action, {});
  const [selectedUnitId, setSelectedUnitId] = useState(defaultValues?.unitId ?? "");

  const typeOptions = commercial ? COMMERCIAL_RESIDENT_TYPE_OPTIONS : RESIDENT_TYPE_OPTIONS;
  const selectedUnit = useMemo(
    () => units.find((unit) => unit.id === selectedUnitId),
    [units, selectedUnitId],
  );
  const devicesForSelectedUnit = useMemo(() => {
    if (!accessDevicesByCondominiumId) {
      return accessDevices;
    }

    const seen = new Set<string>();
    const merged: AccessDeviceOption[] = [];
    for (const list of Object.values(accessDevicesByCondominiumId)) {
      for (const device of list) {
        if (seen.has(device.id)) {
          continue;
        }
        seen.add(device.id);
        merged.push(device);
      }
    }

    return merged.sort((left, right) =>
      left.display_name.localeCompare(right.display_name, "pt-BR"),
    );
  }, [accessDevices, accessDevicesByCondominiumId]);

  if (units.length === 0) {
    return (
      <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
        Cadastre unidades antes de registrar {commercial ? "pessoas" : "moradores"}.{" "}
        <Link href={`/app/${condoSlug}/units/new`} className="font-medium underline">
          Nova unidade
        </Link>
      </div>
    );
  }

  return (
    <form action={formAction} encType="multipart/form-data" className="space-y-4">
      <input type="hidden" name="condo_slug" value={condoSlug} />
      {mode === "edit" && defaultValues?.residentId && (
        <>
          <input type="hidden" name="resident_id" value={defaultValues.residentId} />
          <input type="hidden" name="existing_photo_url" value={defaultValues.photoUrl ?? ""} />
        </>
      )}

      <FormAlert error={state.error} success={state.success} />

      <PhotoField label={commercial ? "Foto" : "Foto do morador"} currentPhotoUrl={defaultValues?.photoUrl} />

      <div className="space-y-2">
        <Label htmlFor="full_name">Nome completo</Label>
        <Input
          id="full_name"
          name="full_name"
          placeholder="Ex: Carlos Pereira"
          defaultValue={defaultValues?.fullName}
          required
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="unit_id">Unidade</Label>
        <select
          id="unit_id"
          name="unit_id"
          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          value={selectedUnitId}
          onChange={(event) => setSelectedUnitId(event.target.value)}
          required
        >
          <option value="" disabled>
            Selecione a unidade
          </option>
          {units.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {formatUnitOptionLabel(unit, condominiumNamesById)}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-2">
        <Label htmlFor="type">{commercial ? "Tipo" : "Tipo de morador"}</Label>
        <select
          id="type"
          name="type"
          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          defaultValue={defaultValues?.type ?? "owner"}
          required
        >
          {typeOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-2">
        <Label htmlFor="email">E-mail (opcional)</Label>
        <Input
          id="email"
          name="email"
          type="email"
          placeholder="morador@email.com"
          defaultValue={defaultValues?.email ?? ""}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="phone">Telefone (opcional)</Label>
        <Input
          id="phone"
          name="phone"
          placeholder="(11) 99999-0000"
          defaultValue={defaultValues?.phone ?? ""}
        />
      </div>

      <ResidentAccessDeviceFields
        key={selectedUnit?.tower.condominium_id ?? "no-unit"}
        devices={devicesForSelectedUnit}
        defaultSelectedIds={
          selectedUnitId && selectedUnitId === (defaultValues?.unitId ?? "")
            ? defaultAccessDeviceIds
            : accessDevicesByCondominiumId
              ? []
              : defaultAccessDeviceIds
        }
      />

      <div className="flex gap-2 pt-2">
        <Button type="submit" disabled={pending}>
          {pending
            ? "Salvando..."
            : mode === "create"
              ? commercial
                ? "Cadastrar"
                : "Criar morador"
              : "Salvar alterações"}
        </Button>
        <Button variant="outline" asChild>
          <Link href={`/app/${condoSlug}/residents`}>Cancelar</Link>
        </Button>
      </div>
    </form>
  );
}
