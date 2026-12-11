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

export type NotificationRecipientOption = {
  id: string;
  unitId: string;
  fullName: string;
  roleLabel: string;
  delivery: "app" | "email" | "none";
};

const DELIVERY_LABEL = {
  app: "aplicativo",
  email: "e-mail do cadastro",
  none: "sem contato",
} as const;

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
  recipients: NotificationRecipientOption[];
}

export function UnitNotificationForm({
  condoSlug,
  condominiums,
  units,
  condominiumNamesById,
  recipients,
}: UnitNotificationFormProps) {
  const [state, formAction, pending] = useActionState(createUnitNotificationAction, {});
  const [selectedCondominiumId, setSelectedCondominiumId] = useState("");
  const [selectedUnitId, setSelectedUnitId] = useState("");
  const [selectedRecipientId, setSelectedRecipientId] = useState("");
  const [confirmed, setConfirmed] = useState(false);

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
  const unitRecipients = useMemo(
    () => recipients.filter((recipient) => recipient.unitId === selectedUnitId),
    [recipients, selectedUnitId],
  );
  const selectedRecipient = unitRecipients.find((recipient) => recipient.id === selectedRecipientId) ?? null;
  const canSend = Boolean(selectedRecipient && selectedRecipient.delivery !== "none" && confirmed);

  return (
    <form action={formAction} className="space-y-4" encType="multipart/form-data">
      <input type="hidden" name="condo_slug" value={condoSlug} />

      <FormAlert error={state.error} success={state.success} />

      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
        Correspondência sigilosa. Escolha uma pessoa do cadastro da unidade e confirme antes de
        enviar. A mensagem não é disparada para os demais.
      </div>

      {condominiums.length > 1 && (
        <div className="space-y-2">
          <Label htmlFor="tower_filter">Torre</Label>
          <select
            id="tower_filter"
            value={selectedCondominiumId}
            onChange={(event) => {
              setSelectedCondominiumId(event.target.value);
              setSelectedUnitId("");
              setSelectedRecipientId("");
              setConfirmed(false);
            }}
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
          value={selectedUnitId}
          onChange={(event) => {
            setSelectedUnitId(event.target.value);
            setSelectedRecipientId("");
            setConfirmed(false);
          }}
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
        <Label htmlFor="target_resident_id">Destinatário</Label>
        <select
          id="target_resident_id"
          name="target_resident_id"
          value={selectedRecipientId}
          onChange={(event) => {
            setSelectedRecipientId(event.target.value);
            setConfirmed(false);
          }}
          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          required
          disabled={!selectedUnitId}
        >
          <option value="">
            {selectedUnitId ? "Selecione a pessoa" : "Escolha a unidade primeiro"}
          </option>
          {unitRecipients.map((recipient) => (
            <option key={recipient.id} value={recipient.id} disabled={recipient.delivery === "none"}>
              {recipient.fullName} — {recipient.roleLabel} · {DELIVERY_LABEL[recipient.delivery]}
            </option>
          ))}
        </select>
        {selectedUnitId && unitRecipients.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nenhuma pessoa cadastrada nesta unidade.</p>
        ) : null}
        {selectedRecipient?.delivery === "email" ? (
          <p className="text-xs text-muted-foreground">
            Esta pessoa ainda não entra no aplicativo. A mensagem segue só para o e-mail do cadastro dela.
          </p>
        ) : null}
        {selectedRecipient?.delivery === "app" ? (
          <p className="text-xs text-muted-foreground">
            Somente {selectedRecipient.fullName} recebe esta mensagem no aplicativo.
          </p>
        ) : null}
      </div>

      {selectedRecipient && selectedRecipient.delivery !== "none" ? (
        <label className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <input
            type="checkbox"
            name="confirm_recipient"
            value="1"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
            className="mt-1 rounded border"
            required
          />
          <span>
            Confirmo o envio desta correspondência sigilosa somente para{" "}
            <strong>{selectedRecipient.fullName}</strong> ({selectedRecipient.roleLabel}).
          </span>
        </label>
      ) : null}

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
        <Button type="submit" disabled={pending || !canSend}>
          {pending
            ? "Enviando..."
            : selectedRecipient
              ? `Enviar somente para ${selectedRecipient.fullName}`
              : "Enviar notificação"}
        </Button>
        <Button variant="outline" asChild>
          <Link href={`/app/${condoSlug}/notifications`}>Cancelar</Link>
        </Button>
      </div>
    </form>
  );
}
