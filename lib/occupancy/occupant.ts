import { RESIDENT_TYPES, type ResidentType } from "@/lib/constants";

export const OCCUPANCY_SQL_HINT =
  "Falta atualizar o banco. No Supabase, abra o SQL Editor e execute o script da troca de ocupação (00082). Depois tente de novo.";

export function isUnitOccupantType(type: string): type is typeof RESIDENT_TYPES.OWNER | typeof RESIDENT_TYPES.TENANT {
  return type === RESIDENT_TYPES.OWNER || type === RESIDENT_TYPES.TENANT;
}

export function occupancyRoleChanges(input: {
  currentType: ResidentType | string;
  nextType: ResidentType | string;
  currentUnitId: string;
  nextUnitId: string;
}): boolean {
  if (!isUnitOccupantType(input.currentType)) {
    return false;
  }

  return input.currentType !== input.nextType || input.currentUnitId !== input.nextUnitId;
}

export function isMissingColumnError(
  error: { message?: string } | null | undefined,
  column: string,
): boolean {
  const message = (error?.message ?? "").toLowerCase();
  const needle = column.toLowerCase();
  if (!message.includes(needle)) {
    return false;
  }

  return (
    message.includes("does not exist") ||
    message.includes("could not find") ||
    message.includes("schema cache")
  );
}

type SinceQuery = {
  gte: (column: string, value: string) => SinceQuery;
  or: (filters: string) => SinceQuery;
};

/** Esconde da pessoa atual o que foi criado antes dela ocupar cada unidade. */
export function restrictQueryToOccupantSince<T extends SinceQuery>(
  query: T,
  sinceByUnit?: Record<string, string>,
): T {
  if (!sinceByUnit) {
    return query;
  }

  const entries = Object.entries(sinceByUnit).filter(([, since]) => since);
  if (entries.length === 0) {
    return query;
  }

  if (entries.length === 1) {
    return query.gte("created_at", entries[0][1]) as T;
  }

  const filters = entries
    .map(([unitId, since]) => `and(unit_id.eq.${unitId},created_at.gte.${since})`)
    .join(",");

  return query.or(filters) as T;
}
