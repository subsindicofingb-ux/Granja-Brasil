export const RESIDENT_RELATIONSHIPS = [
  "spouse",
  "child",
  "parent",
  "sibling",
  "grandchild",
  "other",
] as const;

export type ResidentRelationship = (typeof RESIDENT_RELATIONSHIPS)[number];

export const RESIDENT_RELATIONSHIP_LABELS: Record<ResidentRelationship, string> = {
  spouse: "Cônjuge",
  child: "Filho(a)",
  parent: "Pai/Mãe",
  sibling: "Irmão(ã)",
  grandchild: "Neto(a)",
  other: "Outro",
};

export const RESIDENT_CONDITIONS = [
  "child",
  "elderly",
  "wheelchair",
  "visual",
  "hearing",
  "intellectual",
  "other",
] as const;

export type ResidentCondition = (typeof RESIDENT_CONDITIONS)[number];

export const RESIDENT_CONDITION_LABELS: Record<ResidentCondition, string> = {
  child: "Criança",
  elderly: "Idoso",
  wheelchair: "Cadeirante",
  visual: "Deficiência visual",
  hearing: "Deficiência auditiva",
  intellectual: "Deficiência intelectual",
  other: "Outros",
};

const PCD_CONDITIONS = new Set<ResidentCondition>([
  "wheelchair",
  "visual",
  "hearing",
  "intellectual",
  "other",
]);

export type ResidentClassification = {
  birthDate: string | null;
  relationship: ResidentRelationship | null;
  livesInUnit: boolean;
  isResponsible: boolean;
  conditions: ResidentCondition[];
};

export type ResidentRoleFlags = {
  owner: boolean;
  tenant: boolean;
  resident: boolean;
  responsible: boolean;
  employee: boolean;
};

export function deriveResidentType(roles: ResidentRoleFlags): "owner" | "tenant" | "dependent" | "responsible" | "employee" {
  if (roles.employee && !roles.owner && !roles.tenant) {
    return "employee";
  }

  if (roles.owner) {
    return "owner";
  }

  if (roles.tenant) {
    return "tenant";
  }

  if (roles.responsible && !roles.resident) {
    return "responsible";
  }

  return "dependent";
}

export function rolesFromResident(input: {
  type?: string | null;
  livesInUnit?: boolean | null;
  isResponsible?: boolean | null;
}): ResidentRoleFlags {
  const type = input.type ?? "dependent";

  if (type === "employee") {
    return {
      owner: false,
      tenant: false,
      resident: false,
      responsible: false,
      employee: true,
    };
  }

  const livesKnown = input.livesInUnit === true || input.livesInUnit === false;

  return {
    owner: type === "owner",
    tenant: type === "tenant",
    resident: livesKnown ? input.livesInUnit === true : type === "dependent" || type === "tenant",
    responsible: input.isResponsible === true || type === "responsible",
    employee: false,
  };
}

export function isResidentRelationship(value: string): value is ResidentRelationship {
  return (RESIDENT_RELATIONSHIPS as readonly string[]).includes(value);
}

export function isResidentCondition(value: string): value is ResidentCondition {
  return (RESIDENT_CONDITIONS as readonly string[]).includes(value);
}

export function parseResidentConditions(values: unknown): ResidentCondition[] {
  const source = Array.isArray(values) ? values : [];
  const unique = new Set<ResidentCondition>();

  for (const value of source) {
    const normalized = String(value ?? "").trim();
    if (isResidentCondition(normalized)) {
      unique.add(normalized);
    }
  }

  return RESIDENT_CONDITIONS.filter((condition) => unique.has(condition));
}

export function classificationWasSet(input: ResidentClassification): boolean {
  return Boolean(
    input.birthDate ||
      input.relationship ||
      !input.livesInUnit ||
      input.isResponsible ||
      input.conditions.length > 0,
  );
}

export function conditionBadgeLabels(input: {
  relationship?: string | null;
  livesInUnit?: boolean | null;
  isResponsible?: boolean | null;
  type?: string | null;
  conditions?: readonly string[] | null;
}): string[] {
  const labels: string[] = [];
  const isOwnerOrTenant = input.type === "owner" || input.type === "tenant";

  if (input.livesInUnit && isOwnerOrTenant) {
    labels.push("Morador");
  }

  if (input.isResponsible || input.type === "responsible") {
    labels.push("Responsável");
  }

  if (input.livesInUnit === false && isOwnerOrTenant) {
    labels.push("Não mora");
  }

  const conditions = parseResidentConditions(input.conditions ?? []);

  for (const condition of conditions) {
    if (condition === "other" && conditions.some((item) => PCD_CONDITIONS.has(item) && item !== "other")) {
      labels.push("Outros");
      continue;
    }
    labels.push(RESIDENT_CONDITION_LABELS[condition]);
  }

  if (input.relationship && isResidentRelationship(input.relationship)) {
    labels.push(RESIDENT_RELATIONSHIP_LABELS[input.relationship]);
  }

  return labels;
}

export function toDateInputValue(value: string | null | undefined): string {
  if (!value) {
    return "";
  }

  return value.slice(0, 10);
}
