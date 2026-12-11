import { RESIDENT_TYPES } from "@/lib/constants";

export type UnitContactRow = {
  id: string;
  full_name: string;
  email?: string | null;
  unit_id: string;
  profile_id: string | null;
  type: string;
  is_responsible?: boolean | null;
  lives_in_unit?: boolean | null;
  occupancy_ended_at?: string | null;
};

function contactRank(row: UnitContactRow): number {
  if (row.is_responsible === true) {
    return 0;
  }

  if (row.type === RESIDENT_TYPES.RESPONSIBLE) {
    return 1;
  }

  const lives = row.lives_in_unit !== false;

  if (row.type === RESIDENT_TYPES.TENANT && lives) {
    return 2;
  }

  if (row.type === RESIDENT_TYPES.OWNER && lives) {
    return 3;
  }

  if (row.type === RESIDENT_TYPES.DEPENDENT && lives) {
    return 4;
  }

  if (row.type === RESIDENT_TYPES.TENANT) {
    return 5;
  }

  if (row.type === RESIDENT_TYPES.OWNER) {
    return 6;
  }

  if (row.type === RESIDENT_TYPES.DEPENDENT) {
    return 7;
  }

  return 9;
}

export function activeUnitContacts(rows: UnitContactRow[]): UnitContactRow[] {
  return rows.filter(
    (row) => row.type !== RESIDENT_TYPES.EMPLOYEE && !row.occupancy_ended_at,
  );
}

export function rankUnitContacts(rows: UnitContactRow[]): UnitContactRow[] {
  return [...activeUnitContacts(rows)].sort(
    (left, right) => contactRank(left) - contactRank(right),
  );
}

/** Quem recebe a notificação da unidade. Responsável marcado vem primeiro. */
export function pickUnitContact(rows: UnitContactRow[]): UnitContactRow | null {
  const ranked = rankUnitContacts(rows);
  return ranked.find((row) => row.profile_id) ?? ranked[0] ?? null;
}
