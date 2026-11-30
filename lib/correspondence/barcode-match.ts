import type { ParsedShippingLabel } from "@/lib/correspondence/label-parse";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LABELED_UNIT_PATTERN =
  /(?:^|[^A-Z0-9])(?:APARTAMENTO|APTO|AP|UNIDADE|UN|CASA)\s*[:\-.]?\s*([A-Z0-9]{1,8})(?![A-Z0-9])/;

const CORREIOS_TRACKING_PATTERN = /^[A-Z]{2}\d{9}[A-Z]{2}$/;

export type CorrespondenceBarcodeUnit = {
  id: string;
  number: string;
  block: string | null;
  towerName: string;
  condominiumId: string;
  condominiumName?: string;
};

export type CorrespondenceBarcodeResident = {
  id: string;
  unit_id: string;
  full_name: string;
  type: string;
  profile_id: string | null;
};

export type CorrespondenceBarcodeRecipient =
  | { kind: "resident"; id: string }
  | { kind: "manual"; name: string };

type LabelFill = {
  notes?: string | null;
  printedRecipientName?: string | null;
};

export type CorrespondenceBarcodeMatch =
  | ({
      status: "matched";
      unit: CorrespondenceBarcodeUnit;
      recipient: CorrespondenceBarcodeRecipient | null;
      description: string;
      carrier: string | null;
      message: string;
    } & LabelFill)
  | ({
      status: "ambiguous";
      units: CorrespondenceBarcodeUnit[];
      description: string;
      carrier: string | null;
      message: string;
    } & LabelFill)
  | ({
      status: "unmatched";
      description: string;
      carrier: string | null;
      message: string;
    } & LabelFill);

const RECIPIENT_PRIORITY: Record<string, number> = {
  responsible: 0,
  owner: 1,
  tenant: 2,
  dependent: 3,
};

function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .trim();
}

function compact(value: string): string {
  return fold(value).replace(/[^A-Z0-9]/g, "");
}

function sameUnitNumber(unitNumber: string, candidate: string): boolean {
  const left = compact(unitNumber);
  const right = compact(candidate);
  if (!left || !right) {
    return false;
  }

  if (left === right) {
    return true;
  }

  if (/^\d+$/.test(left) && /^\d+$/.test(right)) {
    return String(Number(left)) === String(Number(right));
  }

  return false;
}

export function detectCorrespondenceCarrier(code: string): string | null {
  return CORREIOS_TRACKING_PATTERN.test(compact(code)) ? "Correios" : null;
}

function looksLikeTracking(code: string): boolean {
  return Boolean(detectCorrespondenceCarrier(code)) || compact(code).length >= 10;
}

function buildDescription(rawCode: string, unitIdentified: boolean): string {
  const code = rawCode.trim();
  if (!code) {
    return "";
  }

  if (unitIdentified && !detectCorrespondenceCarrier(code)) {
    return "Encomenda";
  }

  return `Encomenda ${code}`.slice(0, 500);
}

export function pickCorrespondenceRecipient(
  residents: CorrespondenceBarcodeResident[],
): CorrespondenceBarcodeResident | null {
  const eligible = residents.filter((resident) => resident.profile_id);
  eligible.sort((left, right) => {
    const priority =
      (RECIPIENT_PRIORITY[left.type] ?? 9) - (RECIPIENT_PRIORITY[right.type] ?? 9);
    if (priority !== 0) {
      return priority;
    }

    return left.full_name.localeCompare(right.full_name, "pt-BR");
  });

  return eligible[0] ?? null;
}

function recipientForUnit(
  unitId: string,
  residents: CorrespondenceBarcodeResident[],
  preferred?: CorrespondenceBarcodeResident | null,
): CorrespondenceBarcodeRecipient | null {
  if (preferred && preferred.unit_id === unitId) {
    if (preferred.profile_id) {
      return { kind: "resident", id: preferred.id };
    }

    return { kind: "manual", name: preferred.full_name };
  }

  const picked = pickCorrespondenceRecipient(
    residents.filter((resident) => resident.unit_id === unitId),
  );

  return picked ? { kind: "resident", id: picked.id } : null;
}

function placeHint(unit: CorrespondenceBarcodeUnit, foldedCode: string): boolean {
  const hints = [unit.towerName, unit.condominiumName ?? "", unit.block ?? ""]
    .map((value) => fold(value))
    .filter((value) => value.length >= 4);

  return hints.some((hint) => foldedCode.includes(hint));
}

function narrowUnits(units: CorrespondenceBarcodeUnit[], rawCode: string) {
  const foldedCode = fold(rawCode);
  const hinted = units.filter((unit) => placeHint(unit, foldedCode));
  return hinted.length > 0 ? hinted : units;
}

function unitsForNumber(
  units: CorrespondenceBarcodeUnit[],
  rawCode: string,
  unitNumber: string,
) {
  return narrowUnits(
    units.filter((unit) => sameUnitNumber(unit.number, unitNumber)),
    rawCode,
  );
}

function readUrlHints(rawCode: string) {
  try {
    const url = new URL(rawCode.trim());
    return {
      unitNumber:
        url.searchParams.get("unidade") ??
        url.searchParams.get("apto") ??
        url.searchParams.get("unit"),
      residentId: url.searchParams.get("morador") ?? url.searchParams.get("resident"),
      unitId: url.searchParams.get("unit_id"),
    };
  } catch {
    return { unitNumber: null, residentId: null, unitId: null };
  }
}

function labeledUnitNumber(rawCode: string): string | null {
  return fold(rawCode).match(LABELED_UNIT_PATTERN)?.[1] ?? null;
}

function tokenUnitNumber(rawCode: string, units: CorrespondenceBarcodeUnit[]): string | null {
  const rawTokens = fold(rawCode)
    .split(/[^A-Z0-9]+/)
    .filter((token) => token.length > 0);

  if (rawTokens.length < 2) {
    return null;
  }

  const tokens = rawTokens.filter((token) => token.length <= 8);

  const matches = tokens.filter((token) =>
    units.some((unit) => sameUnitNumber(unit.number, token)),
  );
  const unique = [...new Set(matches)];
  return unique.length === 1 ? unique[0] : null;
}

function matchedUnit(
  unit: CorrespondenceBarcodeUnit,
  rawCode: string,
  residents: CorrespondenceBarcodeResident[],
  preferred?: CorrespondenceBarcodeResident | null,
): CorrespondenceBarcodeMatch {
  const recipient = recipientForUnit(unit.id, residents, preferred);
  const residentName =
    recipient?.kind === "resident"
      ? residents.find((resident) => resident.id === recipient.id)?.full_name
      : recipient?.kind === "manual"
        ? recipient.name
        : null;

  return {
    status: "matched",
    unit,
    recipient,
    description: buildDescription(rawCode, true),
    carrier: detectCorrespondenceCarrier(rawCode),
    message: residentName
      ? `Destinatário: ${residentName}. Confira e toque em avisar a chegada.`
      : "Unidade encontrada. Escolha o destinatário e toque em avisar a chegada.",
  };
}

export function matchCorrespondenceUnit(
  unit: CorrespondenceBarcodeUnit,
  residents: CorrespondenceBarcodeResident[],
  rawCode = "",
): CorrespondenceBarcodeMatch {
  return matchedUnit(unit, rawCode || unit.number, residents);
}

export function matchCorrespondenceBarcode(
  rawCode: string,
  units: CorrespondenceBarcodeUnit[],
  residents: CorrespondenceBarcodeResident[],
): CorrespondenceBarcodeMatch {
  const code = rawCode.trim();
  const carrier = detectCorrespondenceCarrier(code);

  if (!code) {
    return {
      status: "unmatched",
      description: "",
      carrier: null,
      message: "Leia o código novamente.",
    };
  }

  const urlHints = readUrlHints(code);
  const residentId =
    urlHints.residentId && UUID_PATTERN.test(urlHints.residentId)
      ? urlHints.residentId
      : UUID_PATTERN.test(code)
        ? residents.some((resident) => resident.id === code)
          ? code
          : null
        : null;

  if (residentId) {
    const resident = residents.find((item) => item.id === residentId);
    const unit = resident ? units.find((item) => item.id === resident.unit_id) : undefined;
    if (resident && unit) {
      return matchedUnit(unit, code, residents, resident);
    }
  }

  const unitId =
    urlHints.unitId && UUID_PATTERN.test(urlHints.unitId)
      ? urlHints.unitId
      : UUID_PATTERN.test(code)
        ? code
        : null;

  if (unitId) {
    const unit = units.find((item) => item.id === unitId);
    if (unit) {
      return matchedUnit(unit, code, residents);
    }
  }

  const candidateNumber =
    labeledUnitNumber(code) ??
    urlHints.unitNumber ??
    (/^\d{1,6}$/.test(compact(code)) ? compact(code) : null) ??
    tokenUnitNumber(code, units);

  if (!candidateNumber) {
    return {
      status: "unmatched",
      description: buildDescription(code, false),
      carrier,
      message:
        carrier || looksLikeTracking(code)
          ? "Código de rastreio lido. Escolha a unidade e o destinatário. O código já entrou na descrição."
          : `Não encontrei a unidade ${code}. Escolha o destinatário na lista.`,
    };
  }

  const matches = unitsForNumber(units, code, candidateNumber);
  if (matches.length === 1) {
    return matchedUnit(matches[0], code, residents);
  }

  if (matches.length > 1) {
    return {
      status: "ambiguous",
      units: matches,
      description: buildDescription(code, true),
      carrier,
      message: `Há mais de uma unidade ${candidateNumber}. Toque na unidade certa.`,
    };
  }

  return {
    status: "unmatched",
    description: buildDescription(code, false),
    carrier,
    message: `Não encontrei a unidade ${candidateNumber}. Escolha o destinatário na lista.`,
  };
}

const NAME_STOP = new Set(["DA", "DE", "DO", "DAS", "DOS", "E"]);
const PLACE_STOP = new Set([
  "CONDOMINIO",
  "CONDOMINIOS",
  "EDIFICIO",
  "BLOCO",
  "APARTAMENTO",
  "TORRE",
  "UNIDADE",
  "CASA",
  "REFERENCIA",
]);

function nameTokens(value: string) {
  return fold(value)
    .split(/[^A-Z]+/)
    .filter((token) => token.length > 2 && !NAME_STOP.has(token));
}

function placeWords(value: string) {
  return fold(value)
    .split(/[^A-Z0-9]+/)
    .filter((word) => word.length >= 4 && !PLACE_STOP.has(word));
}

function sharedStem(left: string, right: string) {
  const size = Math.min(left.length, right.length);
  if (size >= 6 && left.slice(0, size) === right.slice(0, size)) {
    return true;
  }

  return editDistance(left, right) <= (Math.max(left.length, right.length) >= 8 ? 2 : 1);
}

function editDistance(left: string, right: string) {
  if (Math.abs(left.length - right.length) > 2) {
    return 3;
  }

  const previous = new Array<number>(right.length + 1);
  const current = new Array<number>(right.length + 1);
  for (let column = 0; column <= right.length; column += 1) {
    previous[column] = column;
  }

  for (let row = 1; row <= left.length; row += 1) {
    current[0] = row;
    for (let column = 1; column <= right.length; column += 1) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1;
      current[column] = Math.min(
        (current[column - 1] ?? 0) + 1,
        (previous[column] ?? 0) + 1,
        (previous[column - 1] ?? 0) + cost,
      );
    }
    for (let column = 0; column <= right.length; column += 1) {
      previous[column] = current[column] ?? 0;
    }
  }

  return previous[right.length] ?? 3;
}

function placesMatch(hint: string, candidate: string) {
  const hints = placeWords(hint);
  const candidates = placeWords(candidate);
  if (hints.length === 0 || candidates.length === 0) {
    return false;
  }

  return candidates.every((word) =>
    hints.some(
      (hintWord) => hintWord.includes(word) || word.includes(hintWord) || sharedStem(hintWord, word),
    ),
  );
}

function narrowByPlace(units: CorrespondenceBarcodeUnit[], hint: string | null) {
  if (!hint || units.length <= 1) {
    return units;
  }

  const next = units.filter(
    (unit) =>
      placesMatch(hint, unit.condominiumName ?? "") ||
      placesMatch(hint, unit.towerName) ||
      (unit.block ? placesMatch(hint, unit.block) : false),
  );
  return next.length > 0 ? next : units;
}

function narrowByBlock(units: CorrespondenceBarcodeUnit[], block: string | null) {
  if (!block || units.length <= 1) {
    return units;
  }

  const next = units.filter((unit) => unit.block && sameUnitNumber(unit.block, block));
  return next.length > 0 ? next : units;
}

export function recipientForPrintedName(
  unitId: string,
  printedName: string,
  residents: CorrespondenceBarcodeResident[],
): CorrespondenceBarcodeRecipient {
  const printedTokens = nameTokens(printedName);
  const printedSet = new Set(printedTokens);
  const ranked = residents
    .filter((resident) => resident.unit_id === unitId)
    .map((resident) => {
      const tokens = nameTokens(resident.full_name);
      const exact = tokens.filter((token) => printedSet.has(token)).length;
      const fuzzy = tokens.filter(
        (token) =>
          !printedSet.has(token) &&
          token.length >= 4 &&
          printedTokens.some(
            (printed) => printed.length >= 4 && editDistance(printed, token) <= 1,
          ),
      ).length;
      const hits = exact + fuzzy;
      return { resident, hits, coverage: tokens.length > 0 ? hits / tokens.length : 0 };
    })
    .filter((item) => item.hits >= 2 && item.coverage >= 0.75)
    .sort((left, right) => {
      if (right.hits !== left.hits) {
        return right.hits - left.hits;
      }
      return (
        (RECIPIENT_PRIORITY[left.resident.type] ?? 9) - (RECIPIENT_PRIORITY[right.resident.type] ?? 9)
      );
    });

  if (ranked.length === 0 || (ranked.length > 1 && ranked[0]?.hits === ranked[1]?.hits)) {
    return { kind: "manual", name: printedName };
  }

  const best = ranked[0]?.resident;
  if (best?.profile_id) {
    return { kind: "resident", id: best.id };
  }

  return { kind: "manual", name: printedName };
}

function unitMatchesPrintedName(
  unitId: string,
  printedName: string,
  residents: CorrespondenceBarcodeResident[],
) {
  const recipient = recipientForPrintedName(unitId, printedName, residents);
  return recipient.kind === "resident";
}

function labelFill(label: ParsedShippingLabel): LabelFill & {
  description: string;
  carrier: string | null;
} {
  return {
    description: label.description,
    carrier: label.carrier,
    notes: label.notes || null,
    printedRecipientName: label.recipientName,
  };
}

function matchedLabelUnit(
  unit: CorrespondenceBarcodeUnit,
  label: ParsedShippingLabel,
  residents: CorrespondenceBarcodeResident[],
): CorrespondenceBarcodeMatch {
  const recipient = label.recipientName
    ? recipientForPrintedName(unit.id, label.recipientName, residents)
    : null;
  const residentName =
    recipient?.kind === "resident"
      ? residents.find((resident) => resident.id === recipient.id)?.full_name
      : recipient?.kind === "manual"
        ? recipient.name
        : null;

  return {
    status: "matched",
    unit,
    recipient,
    ...labelFill(label),
    message: residentName
      ? `Destinatário: ${residentName}. Confira e toque em avisar a chegada.`
      : "Unidade encontrada. Escolha o destinatário e toque em avisar a chegada.",
  };
}

function candidatesForLabel(
  label: ParsedShippingLabel,
  units: CorrespondenceBarcodeUnit[],
  residents: CorrespondenceBarcodeResident[],
) {
  let pool = units;
  if (label.unitNumber) {
    pool = units.filter((unit) => sameUnitNumber(unit.number, label.unitNumber ?? ""));
  } else if (label.recipientName) {
    pool = units.filter((unit) =>
      unitMatchesPrintedName(unit.id, label.recipientName ?? "", residents),
    );
  } else {
    return [];
  }

  if (pool.length === 0) {
    return [];
  }

  pool = narrowByPlace(pool, label.buildingName);
  pool = narrowByBlock(pool, label.block);
  pool = narrowByPlace(pool, label.reference);

  if (pool.length > 1 && label.recipientName) {
    const named = pool.filter((unit) =>
      unitMatchesPrintedName(unit.id, label.recipientName ?? "", residents),
    );
    if (named.length === 1) {
      return named;
    }
  }

  return pool;
}

function labelHasSignal(label: ParsedShippingLabel) {
  return Boolean(
    label.recipientName ||
      label.unitNumber ||
      label.trackingCode ||
      label.invoiceNumber ||
      label.senderName ||
      label.carrierBrand,
  );
}

export function matchCorrespondenceFromLabel(
  label: ParsedShippingLabel,
  units: CorrespondenceBarcodeUnit[],
  residents: CorrespondenceBarcodeResident[],
  forcedUnit?: CorrespondenceBarcodeUnit,
): CorrespondenceBarcodeMatch {
  const fill = labelFill(label);

  if (!labelHasSignal(label)) {
    return {
      status: "unmatched",
      ...fill,
      message:
        "Não consegui ler a etiqueta. Tente uma foto mais próxima, com a etiqueta reta e com luz.",
    };
  }

  if (forcedUnit) {
    return matchedLabelUnit(forcedUnit, label, residents);
  }

  const candidates = candidatesForLabel(label, units, residents);
  if (candidates.length === 1 && candidates[0]) {
    return matchedLabelUnit(candidates[0], label, residents);
  }

  if (candidates.length > 1 && candidates.length <= 12) {
    return {
      status: "ambiguous",
      units: candidates,
      ...fill,
      message: label.unitNumber
        ? `A etiqueta indica a unidade ${label.unitNumber} em mais de um condomínio. Toque na unidade certa.`
        : "Encontrei mais de uma unidade possível. Toque na unidade certa.",
    };
  }

  const who = label.recipientName ? ` Destinatário: ${label.recipientName}.` : "";
  const where = label.unitNumber
    ? ` Não encontrei a unidade ${label.unitNumber}.`
    : " Não encontrei o apartamento na etiqueta.";
  return {
    status: "unmatched",
    ...fill,
    message: `Li a etiqueta.${where}${who} Escolha a unidade para avisar.`,
  };
}
