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
  conditions: ResidentCondition[];
};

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
    input.birthDate || input.relationship || !input.livesInUnit || input.conditions.length > 0,
  );
}

export function conditionBadgeLabels(input: {
  relationship?: string | null;
  livesInUnit?: boolean | null;
  conditions?: readonly string[] | null;
}): string[] {
  const labels: string[] = [];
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

  if (input.livesInUnit === false) {
    labels.push("Não mora");
  }

  return labels;
}

export function toDateInputValue(value: string | null | undefined): string {
  if (!value) {
    return "";
  }

  return value.slice(0, 10);
}
