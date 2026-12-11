import { RESIDENT_TYPES, type ResidentType } from "@/lib/constants";

export const RESIDENT_TYPE_LABELS: Record<ResidentType, string> = {
  [RESIDENT_TYPES.OWNER]: "Proprietário",
  [RESIDENT_TYPES.TENANT]: "Inquilino",
  [RESIDENT_TYPES.DEPENDENT]: "Morador",
  [RESIDENT_TYPES.RESPONSIBLE]: "Responsável",
  [RESIDENT_TYPES.EMPLOYEE]: "Funcionário",
};

export const RESIDENT_TYPE_OPTIONS = (
  [
    RESIDENT_TYPES.OWNER,
    RESIDENT_TYPES.TENANT,
    RESIDENT_TYPES.DEPENDENT,
    RESIDENT_TYPES.RESPONSIBLE,
    RESIDENT_TYPES.EMPLOYEE,
  ] as const
).map((value) => ({
  value,
  label: RESIDENT_TYPE_LABELS[value],
}));

export const COMMERCIAL_RESIDENT_TYPE_OPTIONS = (
  [RESIDENT_TYPES.EMPLOYEE, RESIDENT_TYPES.OWNER, RESIDENT_TYPES.TENANT] as const
).map((value) => ({
  value,
  label: value === RESIDENT_TYPES.TENANT ? "Locatário" : RESIDENT_TYPE_LABELS[value],
}));

export function getResidentTypeLabel(
  type: string,
  options?: { commercial?: boolean },
): string {
  if (options?.commercial && type === RESIDENT_TYPES.TENANT) {
    return "Locatário";
  }

  return RESIDENT_TYPE_LABELS[type as ResidentType] ?? type;
}

export function isHouseTower(name: string): boolean {
  return name.trim().toLowerCase() === "casa";
}

export function formatUnitWithTower(unit: {
  number: string;
  block: string | null;
  tower: { name: string };
}): string {
  if (isHouseTower(unit.tower.name)) {
    return `Casa ${unit.number}`;
  }

  const blockSuffix = unit.block ? ` · Bloco ${unit.block}` : "";
  return `${unit.tower.name} · Apto ${unit.number}${blockSuffix}`;
}

const GENERIC_TOWER_NAMES = new Set(["unidade", "unidades", "torre", "torres"]);

export function isGenericTowerName(name: string): boolean {
  const normalized = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

  return GENERIC_TOWER_NAMES.has(normalized);
}

/** Em blocos com torre genérica, o nome do prédio é a torre (Manacás, Mangabeiras). */
export function towerNameInBlock(towerName: string, condominiumName: string): string {
  if (!condominiumName.trim() || condominiumName === "—") {
    return towerName;
  }

  return isGenericTowerName(towerName) ? condominiumName : towerName;
}

export function formatUnitOptionLabel(
  unit: {
    number: string;
    block: string | null;
    tower: { name: string; condominium_id: string };
  },
  condominiumNamesById?: Record<string, string>,
): string {
  const condominiumName = condominiumNamesById?.[unit.tower.condominium_id];
  const towerName = condominiumName
    ? towerNameInBlock(unit.tower.name, condominiumName)
    : unit.tower.name;
  const unitLabel = formatUnitWithTower({ ...unit, tower: { name: towerName } });

  if (condominiumName && towerName !== condominiumName) {
    return `${condominiumName} · ${unitLabel}`;
  }

  return unitLabel;
}
