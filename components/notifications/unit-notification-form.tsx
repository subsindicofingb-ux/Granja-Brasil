"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useActionState } from "react";
import { createUnitNotificationAction } from "@/lib/actions/notifications";
import { formatCondominiumDisplayName } from "@/lib/condominiums/display";
import { formatUnitWithTower, isHouseTower, towerNameInBlock } from "@/lib/residents/labels";
import type { UnitWithTower } from "@/lib/services/units";
import { FormAlert } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

function unitOptionLabel(unit: UnitWithTower): string {
  if (isHouseTower(unit.tower.name)) {
    return `Casa ${unit.number}`;
  }

  return unit.block ? `Apto ${unit.number} · Bloco ${unit.block}` : `Apto ${unit.number}`;
}

interface UnitNotificationFormProps {
  condoSlug: string;
  condominiums: Array<{ id: string; name: string; slug: string }>;
  units: UnitWithTower[];
  condominiumNamesById: Record<string, string>;
}

export function UnitNotificationForm({
  condoSlug,
  condominiums,
  units,
  condominiumNamesById,
}: UnitNotificationFormProps) {
  const [state, formAction, pending] = useActionState(createUnitNotificationAction, {});
  const [selectedCondominiumId, setSelectedCondominiumId] = useState("");

  const filteredUnits = useMemo(() => {
    if (!selectedCondominiumId) {
      return units;
    }

    return units.filter((unit) => unit.tower.condominium_id === selectedCondominiumId);
  }, [selectedCondominiumId, units]);

  const unitGroups = useMemo(() => {
    const groups = new Map<string, { id: string; label: string; units: UnitWithTower[] }>();

    for (const unit of filteredUnits) {
      const condominiumName = condominiumNamesById[unit.tower.condominium_id];
      const towerLabel = condominiumName
        ? towerNameInBlock(unit.tower.name, condominiumName)
        : unit.tower.name;
      const label =
        condominiumName && towerLabel !== condominiumName
          ? `${condominiumName} · ${towerLabel}`
          : towerLabel;
      const current = groups.get(unit.tower.id) ?? { id: unit.tower.id, label, units: [] };
      current.units.push(unit);
      groups.set(unit.tower.id, current);
    }

    return [...groups.values()]
      .map((group) => ({
        ...group,
        units: [...group.units].sort((left, right) =>
          left.number.localeCompare(right.number, "pt-BR", { numeric: true }),
        ),
      }))
      .sort((left, right) => left.label.localeCompare(right.label, "pt-BR"));
  }, [condominiumNamesById, filteredUnits]);

  const showTowerGroups = unitGroups.length > 1;

  return (
    <form action={formAction} className="space-y-4" encType="multipart/form-data">
      <input type="hidden" name="condo_slug" value={condoSlug} />

      <FormAlert error={state.error} success={state.success} />

      <div className="rounded-lg border border-sky-200 bg-sky-50/80 px-3 py-2 text-sm text-sky-950">
        A notificação vai para quem estiver marcado como Responsável. Se ninguém estiver
        marcado, vai para o inquilino ou para o proprietário da unidade. Anexe um comprovante
        quando necessário.
      </div>

      {condominiums.length > 1 && (
        <div className="space-y-2">
          <Label htmlFor="tower_filter">Torre</Label>
          <select
            id="tower_filter"
            value={selectedCondominiumId}
            onChange={(event) => setSelectedCondominiumId(event.target.value)}
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          >
            <option value="">Todas as torres</option>
            {condominiums.map((condominium) => (
              <option key={condominium.id} value={condominium.id}>
                {formatCondominiumDisplayName(condominium.name, condominium.slug)}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="target_unit_id">Unidade</Label>
        <select
          id="target_unit_id"
          name="target_unit_id"
          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          required
        >
          <option value="">Selecione a unidade</option>
          {showTowerGroups
            ? unitGroups.map((group) => (
                <optgroup key={group.id} label={group.label}>
                  {group.units.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unitOptionLabel(unit)}
                    </option>
                  ))}
                </optgroup>
              ))
            : filteredUnits.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {formatUnitWithTower(unit)}
                </option>
              ))}
        </select>
      </div>

      <div className="space-y-2">
        <Label htmlFor="title">Assunto</Label>
        <Input id="title" name="title" placeholder="Ex.: Multa por barulho" required />
      </div>

      <div className="space-y-2">
        <Label htmlFor="body">Mensagem</Label>
        <textarea
          id="body"
          name="body"
          rows={6}
          placeholder="Descreva a notificação formal..."
          className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm"
          required
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="attachment">Anexo comprobatório (opcional)</Label>
        <Input
          id="attachment"
          name="attachment"
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
        />
        <p className="text-xs text-muted-foreground">JPG, PNG, WebP ou PDF (máx. 5 MB).</p>
      </div>

      <div className="flex gap-2 pt-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Enviando..." : "Enviar notificação"}
        </Button>
        <Button variant="outline" asChild>
          <Link href={`/app/${condoSlug}/notifications`}>Cancelar</Link>
        </Button>
      </div>
    </form>
  );
}
