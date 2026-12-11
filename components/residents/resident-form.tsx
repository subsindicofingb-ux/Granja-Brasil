"use client";

import { useMemo, useState } from "react";
import { useActionState } from "react";
import Link from "next/link";
import { createResidentAction, updateResidentAction } from "@/lib/actions/residents";
import { occupancyRoleChanges } from "@/lib/occupancy/occupant";
import {
  RESIDENT_CONDITIONS,
  RESIDENT_CONDITION_LABELS,
  RESIDENT_RELATIONSHIPS,
  RESIDENT_RELATIONSHIP_LABELS,
  deriveResidentType,
  rolesFromResident,
  toDateInputValue,
  type ResidentRoleFlags,
} from "@/lib/residents/classification";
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
    birthDate?: string | null;
    relationship?: string | null;
    livesInUnit?: boolean | null;
    isResponsible?: boolean | null;
    conditions?: string[] | null;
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
  const [selectedType, setSelectedType] = useState(defaultValues?.type ?? "owner");
  const [roles, setRoles] = useState<ResidentRoleFlags>(() =>
    rolesFromResident({
      type: defaultValues?.type,
      livesInUnit: defaultValues?.livesInUnit,
      isResponsible: defaultValues?.isResponsible,
    }),
  );
  const roleType = deriveResidentType(roles);
  const [occupancyChoice, setOccupancyChoice] = useState<"archive" | "purge" | "">("");
  const occupancyEnding =
    mode === "edit" &&
    occupancyRoleChanges({
      currentType: defaultValues?.type ?? "",
      nextType: commercial ? selectedType : roleType,
      currentUnitId: defaultValues?.unitId ?? "",
      nextUnitId: selectedUnitId,
    });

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

  function toggleRole(key: keyof ResidentRoleFlags) {
    setRoles((current) => {
      const next = { ...current, [key]: !current[key] };

      if (key === "employee" && next.employee) {
        return {
          owner: false,
          tenant: false,
          resident: false,
          responsible: false,
          employee: true,
        };
      }

      if (key !== "employee" && next[key]) {
        next.employee = false;
      }

      if (key === "owner" && next.owner) {
        next.tenant = false;
      }

      if (key === "tenant" && next.tenant) {
        next.owner = false;
      }

      return next;
    });
  }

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

      {commercial ? (
        <div className="space-y-2">
          <Label htmlFor="type">Tipo</Label>
          <select
            id="type"
            name="type"
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
            value={selectedType}
            onChange={(event) => setSelectedType(event.target.value as ResidentType)}
            required
          >
            {typeOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <fieldset className="space-y-3 rounded-lg border p-4">
          <legend className="px-1 text-sm font-medium">Classificação</legend>
          <p className="text-xs text-muted-foreground">
            Pode marcar mais de uma. O proprietário pode morar e ser o responsável, pode morar sem
            ser o responsável, ou ser só o proprietário.
          </p>
          <input type="hidden" name="uses_role_flags" value="1" />
          {(
            [
              ["owner", "Proprietário"],
              ["tenant", "Inquilino"],
              ["resident", "Morador"],
              ["responsible", "Responsável"],
              ["employee", "Funcionário"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name={`role_${key}`}
                value="1"
                checked={roles[key]}
                onChange={() => toggleRole(key)}
                className="rounded border"
              />
              {label}
            </label>
          ))}
        </fieldset>
      )}

      <details className="rounded-lg border p-4">
        <summary className="cursor-pointer text-sm font-medium">Parentesco, idade e PCD (opcional)</summary>
        <div className="mt-3 space-y-3">
        <p className="text-xs text-muted-foreground">
          Use quando a idade ou a condição da pessoa mudar.
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="birth_date">Data de nascimento</Label>
            <Input
              id="birth_date"
              name="birth_date"
              type="date"
              defaultValue={toDateInputValue(defaultValues?.birthDate)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="relationship">Parentesco</Label>
            <select
              id="relationship"
              name="relationship"
              defaultValue={defaultValues?.relationship ?? ""}
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
            >
              <option value="">Não informado</option>
              {RESIDENT_RELATIONSHIPS.map((relationship) => (
                <option key={relationship} value={relationship}>
                  {RESIDENT_RELATIONSHIP_LABELS[relationship]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          {RESIDENT_CONDITIONS.map((condition) => (
            <label key={condition} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="conditions"
                value={condition}
                defaultChecked={defaultValues?.conditions?.includes(condition) ?? false}
                className="rounded border"
              />
              {RESIDENT_CONDITION_LABELS[condition]}
            </label>
          ))}
        </div>
        </div>
      </details>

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

      {occupancyEnding && (
        <fieldset className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3">
          <legend className="px-1 text-sm font-medium text-amber-950">
            Troca de proprietário ou {commercial ? "locatário" : "inquilino"}
          </legend>
          <p className="text-sm text-amber-950">
            Quem entrar depois não vê o histórico antigo. Escolha o que acontece com o cadastro,
            as reservas, as mensagens e os veículos desta pessoa.
          </p>
          <input type="hidden" name="occupancy_choice" value={occupancyChoice} />
          <label className="flex items-start gap-2 text-sm text-amber-950">
            <input
              type="radio"
              className="mt-1"
              checked={occupancyChoice === "purge"}
              onChange={() => setOccupancyChoice("purge")}
            />
            <span>Apagar cadastro e histórico de reservas, mensagens e veículos.</span>
          </label>
          <label className="flex items-start gap-2 text-sm text-amber-950">
            <input
              type="radio"
              className="mt-1"
              checked={occupancyChoice === "archive"}
              onChange={() => setOccupancyChoice("archive")}
            />
            <span>
              Guardar o histórico só para a administração. O próximo ocupante não vê.
            </span>
          </label>
        </fieldset>
      )}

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
        <Button type="submit" disabled={pending || (occupancyEnding && !occupancyChoice)}>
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
