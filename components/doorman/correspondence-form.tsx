"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useActionState } from "react";
import { createCorrespondenceNoticeAction } from "@/lib/actions/correspondence";
import {
  matchCorrespondenceBarcode,
  matchCorrespondenceFromLabel,
  matchCorrespondenceUnit,
  recipientForPrintedName,
  type CorrespondenceBarcodeMatch,
  type CorrespondenceBarcodeUnit,
} from "@/lib/correspondence/barcode-match";
import { parseShippingLabel, type ParsedShippingLabel } from "@/lib/correspondence/label-parse";
import type { CorrespondenceLabelReading } from "@/components/doorman/correspondence-barcode-scanner";
import { formatCondominiumDisplayName } from "@/lib/condominiums/display";
import { formatUnitOptionLabel, formatUnitWithTower } from "@/lib/residents/labels";
import type { UnitWithTower } from "@/lib/services/units";
import { CORRESPONDENCE_RECIPIENT_OTHER } from "@/lib/validations/doorman.schema";
import { CorrespondenceBarcodeScanner } from "@/components/doorman/correspondence-barcode-scanner";
import { FormAlert } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type UnitResidentOption = {
  id: string;
  unit_id: string;
  full_name: string;
  profile_id: string | null;
  type: string;
};

interface CorrespondenceFormProps {
  condoSlug: string;
  isGranjaSource?: boolean;
  isBlockSource?: boolean;
  condominiums?: Array<{ id: string; name: string; slug: string }>;
  units: UnitWithTower[];
  unitResidents: UnitResidentOption[];
  condominiumNamesById?: Record<string, string>;
}

export function CorrespondenceForm({
  condoSlug,
  isGranjaSource = false,
  isBlockSource = false,
  condominiums = [],
  units,
  unitResidents,
  condominiumNamesById = {},
}: CorrespondenceFormProps) {
  const isMultiCondoSource = isGranjaSource || isBlockSource;
  const [state, formAction, pending] = useActionState(createCorrespondenceNoticeAction, {});
  const [selectedCondominiumId, setSelectedCondominiumId] = useState(
    isMultiCondoSource ? (condominiums[0]?.id ?? "") : "",
  );
  const [selectedUnitId, setSelectedUnitId] = useState("");
  const [recipientSelection, setRecipientSelection] = useState("");
  const [manualRecipientName, setManualRecipientName] = useState("");
  const [description, setDescription] = useState("");
  const [carrier, setCarrier] = useState("");
  const [notes, setNotes] = useState("");
  const [scanFeedback, setScanFeedback] = useState<Pick<
    CorrespondenceBarcodeMatch,
    "status" | "message"
  > | null>(null);
  const [ambiguousUnits, setAmbiguousUnits] = useState<CorrespondenceBarcodeUnit[]>([]);
  const lastCodeRef = useRef("");
  const pendingLabelRef = useRef<ParsedShippingLabel | null>(null);
  const pendingRecipientRef = useRef<string | null>(null);
  const autoDescriptionRef = useRef("");
  const autoCarrierRef = useRef("");
  const autoNotesRef = useRef("");
  const submitRef = useRef<HTMLDivElement>(null);

  const filteredUnits = useMemo(() => {
    if (!isMultiCondoSource) {
      return units;
    }

    if (!selectedCondominiumId) {
      return [];
    }

    return units.filter((unit) => unit.tower.condominium_id === selectedCondominiumId);
  }, [isMultiCondoSource, selectedCondominiumId, units]);

  const residentsForUnit = useMemo(
    () => unitResidents.filter((resident) => resident.profile_id && resident.unit_id === selectedUnitId),
    [selectedUnitId, unitResidents],
  );

  const isOtherRecipient = recipientSelection === CORRESPONDENCE_RECIPIENT_OTHER;

  const barcodeUnits = useMemo<CorrespondenceBarcodeUnit[]>(
    () =>
      units.map((unit) => ({
        id: unit.id,
        number: unit.number,
        block: unit.block,
        towerName: unit.tower.name,
        condominiumId: unit.tower.condominium_id,
        condominiumName: condominiumNamesById[unit.tower.condominium_id],
      })),
    [condominiumNamesById, units],
  );

  function feedbackMessage(match: CorrespondenceBarcodeMatch) {
    if (match.status !== "matched") {
      return match.message;
    }

    const unit = units.find((item) => item.id === match.unit.id);
    const unitLabel = unit
      ? isMultiCondoSource
        ? formatUnitOptionLabel(unit, condominiumNamesById)
        : formatUnitWithTower(unit)
      : match.unit.number;
    const recipient = match.recipient;
    const recipientName =
      recipient?.kind === "resident"
        ? unitResidents.find((resident) => resident.id === recipient.id)?.full_name
        : recipient?.kind === "manual"
          ? recipient.name
          : null;

    const detail = match.description ? ` ${match.description}.` : "";
    return recipientName
      ? `${recipientName} · ${unitLabel}.${detail} Confira e toque em avisar a chegada.`
      : `Unidade ${unitLabel} encontrada. Escolha o destinatário e toque em avisar a chegada.`;
  }

  function fillAutoField(
    current: string,
    previous: { current: string },
    next: string,
    replaceEmptyOnly: boolean,
  ) {
    if (!next && replaceEmptyOnly) {
      return current;
    }
    if (!current.trim() || current === previous.current) {
      previous.current = next;
      return next;
    }
    return current;
  }

  function applyPrintedRecipient(unitId: string, printedName: string) {
    const recipient = recipientForPrintedName(unitId, printedName, unitResidents);
    if (recipient.kind === "resident") {
      setRecipientSelection(recipient.id);
      setManualRecipientName("");
      return;
    }

    setRecipientSelection(CORRESPONDENCE_RECIPIENT_OTHER);
    setManualRecipientName(recipient.name);
  }

  function applyBarcodeMatch(match: CorrespondenceBarcodeMatch, source: "barcode" | "label" = "barcode") {
    pendingRecipientRef.current = source === "label" ? (match.printedRecipientName ?? null) : null;
    if (source === "barcode") {
      pendingLabelRef.current = null;
    }

    if (source === "label") {
      setDescription((current) =>
        fillAutoField(current, autoDescriptionRef, match.description, true),
      );
      setCarrier((current) => fillAutoField(current, autoCarrierRef, match.carrier ?? "", false));
      setNotes((current) => fillAutoField(current, autoNotesRef, match.notes ?? "", false));
    } else {
      if (match.description) {
        setDescription((current) => {
          if (
            match.status !== "unmatched" &&
            match.description === "Encomenda" &&
            current.trim() &&
            current !== "Encomenda" &&
            current !== autoDescriptionRef.current
          ) {
            return current;
          }

          autoDescriptionRef.current = match.description;
          return match.description;
        });
      }
      if (match.carrier) {
        autoCarrierRef.current = match.carrier;
        setCarrier(match.carrier);
      }
    }
    setScanFeedback({ status: match.status, message: feedbackMessage(match) });

    if (match.status === "unmatched") {
      setAmbiguousUnits([]);
      if (source === "label") {
        requestAnimationFrame(() => {
          submitRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        });
      }
      return;
    }

    if (match.status === "ambiguous") {
      setAmbiguousUnits(match.units);
      setSelectedUnitId("");
      setRecipientSelection("");
      setManualRecipientName("");
      return;
    }

    setAmbiguousUnits([]);
    setSelectedCondominiumId(match.unit.condominiumId);
    setSelectedUnitId(match.unit.id);
    if (match.recipient?.kind === "resident") {
      setRecipientSelection(match.recipient.id);
      setManualRecipientName("");
    } else if (match.recipient?.kind === "manual") {
      setRecipientSelection(CORRESPONDENCE_RECIPIENT_OTHER);
      setManualRecipientName(match.recipient.name);
    } else {
      setRecipientSelection("");
      setManualRecipientName("");
    }

    requestAnimationFrame(() => {
      submitRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }

  function handleBarcode(code: string) {
    lastCodeRef.current = code;
    applyBarcodeMatch(matchCorrespondenceBarcode(code, barcodeUnits, unitResidents));
  }

  function handleLabel(reading: CorrespondenceLabelReading) {
    const label = parseShippingLabel(reading.text, reading.codes);
    pendingLabelRef.current = label;
    applyBarcodeMatch(matchCorrespondenceFromLabel(label, barcodeUnits, unitResidents), "label");
  }

  function chooseAmbiguousUnit(unit: CorrespondenceBarcodeUnit) {
    const label = pendingLabelRef.current;
    if (label) {
      applyBarcodeMatch(matchCorrespondenceFromLabel(label, barcodeUnits, unitResidents, unit), "label");
      return;
    }

    applyBarcodeMatch(matchCorrespondenceUnit(unit, unitResidents, lastCodeRef.current));
  }

  const fieldClassName =
    "flex h-12 w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-sm";

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="condo_slug" value={condoSlug} />

      <FormAlert error={state.error} success={state.success} />

      <CorrespondenceBarcodeScanner onCode={handleBarcode} onLabel={handleLabel} />

      {scanFeedback && (
        <p
          className={
            scanFeedback.status === "matched"
              ? "rounded-md border border-emerald-200 bg-emerald-50 px-3 py-3 text-base text-emerald-950"
              : "rounded-md border border-amber-200 bg-amber-50 px-3 py-3 text-base text-amber-950"
          }
        >
          {scanFeedback.message}
        </p>
      )}

      {ambiguousUnits.length > 0 && (
        <div className="space-y-2">
          {ambiguousUnits.map((matchUnit) => {
            const unit = units.find((item) => item.id === matchUnit.id);
            if (!unit) {
              return null;
            }

            return (
              <button
                key={unit.id}
                type="button"
                className="min-h-12 w-full rounded-md border bg-white px-3 py-2 text-left text-base"
                onClick={() => chooseAmbiguousUnit(matchUnit)}
              >
                {isMultiCondoSource
                  ? formatUnitOptionLabel(unit, condominiumNamesById)
                  : formatUnitWithTower(unit)}
              </button>
            );
          })}
        </div>
      )}

      {isMultiCondoSource && (
        <div className="space-y-2">
          <Label htmlFor="target_condominium_id">Condomínio</Label>
          <select
            id="target_condominium_id"
            name="target_condominium_id"
            value={selectedCondominiumId}
            onChange={(event) => {
              setSelectedCondominiumId(event.target.value);
              setSelectedUnitId("");
              setRecipientSelection("");
              setManualRecipientName("");
            }}
            className={fieldClassName}
            required
          >
            <option value="">Selecione o condomínio</option>
            {condominiums
              .filter((condominium) => isBlockSource || condominium.slug !== condoSlug)
              .map((condominium) => (
                <option key={condominium.id} value={condominium.id}>
                  {formatCondominiumDisplayName(condominium.name, condominium.slug)}
                </option>
              ))}
          </select>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="unit_id">Unidade destino</Label>
        <select
          id="unit_id"
          name="unit_id"
          value={selectedUnitId}
          onChange={(event) => {
            const unitId = event.target.value;
            setSelectedUnitId(unitId);
            const printedName = pendingRecipientRef.current;
            if (unitId && printedName) {
              applyPrintedRecipient(unitId, printedName);
              return;
            }
            setRecipientSelection("");
            setManualRecipientName("");
          }}
          className={fieldClassName}
          required
          disabled={isMultiCondoSource && !selectedCondominiumId}
        >
          <option value="">Selecione a unidade</option>
          {filteredUnits.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {isMultiCondoSource
                ? formatUnitOptionLabel(unit, condominiumNamesById)
                : formatUnitWithTower(unit)}
            </option>
          ))}
        </select>
      </div>

      {selectedUnitId && (
        <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/50 p-4">
          <div className="space-y-2">
            <Label htmlFor="recipient_resident_id">Destinatário</Label>
            <select
              id="recipient_resident_id"
              name="recipient_resident_id"
              value={recipientSelection}
              onChange={(event) => {
                setRecipientSelection(event.target.value);
                if (event.target.value !== CORRESPONDENCE_RECIPIENT_OTHER) {
                  setManualRecipientName("");
                }
              }}
              className="flex h-12 w-full rounded-md border border-input bg-white px-3 py-2 text-base shadow-sm"
              required
            >
              <option value="">Selecione o destinatário</option>
              {residentsForUnit.map((resident) => (
                <option key={resident.id} value={resident.id}>
                  {resident.full_name}
                </option>
              ))}
              <option value={CORRESPONDENCE_RECIPIENT_OTHER}>Outros (informar nome manualmente)</option>
            </select>
          </div>

          {isOtherRecipient && (
            <div className="space-y-2">
              <Label htmlFor="recipient_name">Nome do destinatário</Label>
              <Input
                id="recipient_name"
                name="recipient_name"
                value={manualRecipientName}
                onChange={(event) => setManualRecipientName(event.target.value)}
                placeholder="Nome conforme consta na encomenda"
                required
                className="h-12 text-base"
              />
              <p className="text-xs text-muted-foreground">
                Se o nome não constar na unidade, o aviso será encaminhado ao morador responsável.
              </p>
            </div>
          )}

          {recipientSelection && !isOtherRecipient && (
            <p className="text-xs text-muted-foreground">
              O morador selecionado receberá o aviso por e-mail e no painel.
            </p>
          )}
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="description">Descrição da correspondência</Label>
        <Input
          id="description"
          name="description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Ex: Encomenda Amazon, carta registrada..."
          required
          className="h-12 text-base"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="carrier">Remetente / transportadora (opcional)</Label>
        <Input
          id="carrier"
          name="carrier"
          value={carrier}
          onChange={(event) => setCarrier(event.target.value)}
          placeholder="Ex: Correios, Mercado Livre"
          className="h-12 text-base"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="notes">Observações (opcional)</Label>
        <textarea
          id="notes"
          name="notes"
          rows={5}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-sm"
        />
      </div>

      <div ref={submitRef} className="flex flex-col gap-2 pt-2 sm:flex-row">
        <Button type="submit" disabled={pending} className="h-12 w-full text-base sm:w-auto">
          {pending ? "Registrando..." : "Avisar chegada da encomenda"}
        </Button>
        <Button variant="outline" asChild className="h-12 w-full text-base sm:w-auto">
          <Link href={`/app/${condoSlug}/correspondence`}>Cancelar</Link>
        </Button>
      </div>
    </form>
  );
}
