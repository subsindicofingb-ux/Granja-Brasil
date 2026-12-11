import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildAnnouncementResidentUnitLabel } from "@/lib/announcements/resident-labels";
import {
  assertUniqueResidentContactInUnit,
  mapResidentContactUniqueError,
  normalizeResidentEmail,
  normalizeResidentPhone,
} from "@/lib/residents/contact-uniqueness";
import type { Resident, ResidentType } from "@/types";
import { removeResidentFromAccessDevicesForDelete } from "@/lib/services/access-sync";
import { revokeResidentMembershipIfOrphaned } from "@/lib/auth/membership-cleanup";
import { mapSupabaseError, serviceError, type ServiceResult, serviceOk } from "@/lib/services/types";
import { isMissingColumnError } from "@/lib/occupancy/occupant";
import { type ResidentClassification } from "@/lib/residents/classification";
import { resolveUnitContext } from "@/lib/services/unit-access";

export type ResidentWithUnit = Resident & {
  unit: {
    id: string;
    number: string;
    block: string | null;
    tower_id: string;
    tower: {
      id: string;
      name: string;
      condominium_id: string;
    };
  };
};

type ResidentRow = {
  id: string;
  unit_id: string;
  profile_id: string | null;
  full_name: string;
  email: string | null;
  phone: string | null;
  photo_url: string | null;
  type: ResidentType;
  occupancy_ended_at?: string | null;
  birth_date?: string | null;
  relationship?: string | null;
  lives_in_unit?: boolean | null;
  is_responsible?: boolean | null;
  conditions?: string[] | null;
  created_at: string;
  updated_at: string;
  units: {
    id: string;
    number: string;
    block: string | null;
    tower_id: string;
    towers: {
      id: string;
      name: string;
      condominium_id: string;
    };
  };
};

function mapResidentRow(row: ResidentRow): ResidentWithUnit {
  return {
    id: row.id,
    unit_id: row.unit_id,
    profile_id: row.profile_id,
    full_name: row.full_name,
    email: row.email,
    phone: row.phone,
    photo_url: row.photo_url,
    type: row.type,
    occupancy_ended_at: row.occupancy_ended_at ?? null,
    birth_date: row.birth_date ?? null,
    relationship: row.relationship ?? null,
    lives_in_unit: row.lives_in_unit ?? true,
    is_responsible: row.is_responsible ?? row.type === "responsible",
    conditions: row.conditions ?? [],
    created_at: row.created_at,
    updated_at: row.updated_at,
    unit: {
      id: row.units.id,
      number: row.units.number,
      block: row.units.block,
      tower_id: row.units.tower_id,
      tower: row.units.towers,
    },
  };
}

const RESIDENT_SELECT_BASE = `
  id,
  unit_id,
  profile_id,
  full_name,
  email,
  phone,
  photo_url,
  type,
  created_at,
  updated_at,
  units!inner (
    id,
    number,
    block,
    tower_id,
    towers!inner (
      id,
      name,
      condominium_id
    )
  )
`;

const RESIDENT_SELECT = `
  id,
  unit_id,
  profile_id,
  full_name,
  email,
  phone,
  photo_url,
  type,
  birth_date,
  relationship,
  lives_in_unit,
  conditions,
  is_responsible,
  created_at,
  updated_at,
  units!inner (
    id,
    number,
    block,
    tower_id,
    towers!inner (
      id,
      name,
      condominium_id
    )
  )
`;

const RESIDENT_SELECT_LIFE = RESIDENT_SELECT.replace("\n  is_responsible,", "");

function isResidentClassificationMissing(error: { message?: string } | null | undefined): boolean {
  return (
    isMissingColumnError(error, "birth_date") ||
    isMissingColumnError(error, "relationship") ||
    isMissingColumnError(error, "lives_in_unit") ||
    isMissingColumnError(error, "conditions") ||
    isMissingColumnError(error, "is_responsible")
  );
}

const CLASSIFICATION_SQL_HINT =
  "Para gravar a classificação, execute no Supabase os SQL 00083 e 00084.";

export async function listResidentsByCondominium(
  options?: {
    condominiumId?: string;
    condominiumIds?: string[];
    unitId?: string;
    search?: string;
    /** Consulta operacional (ex.: funcionário) — evita RLS incompleto. */
    useAdmin?: boolean;
    /** active = ocupação atual. ended = só quem já saiu. all = os dois. */
    occupancy?: "active" | "ended" | "all";
  },
): Promise<ServiceResult<ResidentWithUnit[]>> {
  const supabase = options?.useAdmin ? createAdminClient() : await createClient();
  const occupancy = options?.occupancy ?? "active";

  const load = (applyOccupancy: boolean, withClassification: boolean) => {
    let query = supabase
      .from("residents")
      .select(withClassification ? RESIDENT_SELECT : RESIDENT_SELECT_BASE)
      .order("full_name", {
        ascending: true,
      });

    if (options?.condominiumId) {
      query = query.eq("units.towers.condominium_id", options.condominiumId);
    } else if (options?.condominiumIds && options.condominiumIds.length > 0) {
      query = query.in("units.towers.condominium_id", options.condominiumIds);
    }

    if (options?.unitId) {
      query = query.eq("unit_id", options.unitId);
    }

    const search = options?.search?.trim();
    if (search) {
      query = query.ilike("full_name", `%${search}%`);
    }

    if (applyOccupancy && occupancy === "active") {
      query = query.is("occupancy_ended_at", null);
    }

    if (applyOccupancy && occupancy === "ended") {
      query = query.not("occupancy_ended_at", "is", null);
    }

    return query;
  };

  let result = await load(occupancy !== "all", true);
  if (result.error && isResidentClassificationMissing(result.error)) {
    result = await load(occupancy !== "all", false);
  }
  if (result.error && isMissingColumnError(result.error, "occupancy_ended_at")) {
    if (occupancy === "ended") {
      return serviceOk([]);
    }

    result = await load(false, false);
  }

  if (result.error) {
    return serviceError(mapSupabaseError(result.error));
  }

  return serviceOk(((result.data as unknown as ResidentRow[] | null) ?? []).map(mapResidentRow));
}

export async function getResidentById(
  residentId: string,
  options?: { condominiumId?: string; useAdmin?: boolean },
): Promise<ServiceResult<ResidentWithUnit>> {
  const supabase = options?.useAdmin ? createAdminClient() : await createClient();

  const loadById = (withClassification: boolean) => {
    let query = supabase
      .from("residents")
      .select(withClassification ? RESIDENT_SELECT : RESIDENT_SELECT_BASE)
      .eq("id", residentId);

    if (options?.condominiumId) {
      query = query.eq("units.towers.condominium_id", options.condominiumId);
    }

    return query.maybeSingle();
  };

  let byId = await loadById(true);
  if (byId.error && isResidentClassificationMissing(byId.error)) {
    byId = await loadById(false);
  }

  const { data, error } = byId;

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  if (!data) {
    return serviceError("Morador não encontrado neste condomínio.");
  }

  return serviceOk(mapResidentRow(data as unknown as ResidentRow));
}

async function assertUnitInCondominium(
  unitId: string,
  condominiumId?: string,
): Promise<ServiceResult<true>> {
  const unitContext = await resolveUnitContext(unitId, condominiumId);
  if (!unitContext.ok) {
    return serviceError(unitContext.error);
  }

  return serviceOk(true);
}

function classificationColumns(input: ResidentClassification) {
  return {
    birth_date: input.birthDate,
    relationship: input.relationship,
    lives_in_unit: input.livesInUnit,
    is_responsible: input.isResponsible,
    conditions: input.conditions,
  };
}

function classificationNeedsLifeColumns(input: ResidentClassification): boolean {
  return Boolean(
    input.birthDate || input.relationship || !input.livesInUnit || input.conditions.length > 0,
  );
}

export async function createResident(input: {
  condominiumId?: string;
  unitId: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  photoUrl: string | null;
  type: ResidentType;
  classification?: ResidentClassification;
  useAdmin?: boolean;
}): Promise<ServiceResult<ResidentWithUnit>> {
  const unitCheck = await assertUnitInCondominium(input.unitId, input.condominiumId);
  if (!unitCheck.ok) {
    return serviceError(unitCheck.error ?? "Unidade inválida.");
  }

  const email = normalizeResidentEmail(input.email);
  const phone = normalizeResidentPhone(input.phone);

  const uniqueCheck = await assertUniqueResidentContactInUnit({
    unitId: input.unitId,
    email,
    phone,
  });

  if (!uniqueCheck.ok) {
    return serviceError(uniqueCheck.error ?? "E-mail ou telefone já cadastrado nesta unidade.");
  }

  const supabase = input.useAdmin ? createAdminClient() : await createClient();

  const baseRow = {
    unit_id: input.unitId,
    full_name: input.fullName,
    email,
    phone: input.phone?.trim() || null,
    photo_url: input.photoUrl,
    type: input.type,
  };
  const classification = input.classification;

  let inserted = await supabase
    .from("residents")
    .insert(classification ? { ...baseRow, ...classificationColumns(classification) } : baseRow)
    .select(classification ? RESIDENT_SELECT : RESIDENT_SELECT_BASE)
    .single();

  if (
    inserted.error &&
    classification &&
    isMissingColumnError(inserted.error, "is_responsible")
  ) {
    const { is_responsible: _ignored, ...lifeColumns } = classificationColumns(classification);
    inserted = await supabase
      .from("residents")
      .insert({ ...baseRow, ...lifeColumns })
      .select(RESIDENT_SELECT_LIFE)
      .single();
  }

  if (inserted.error && classification && isResidentClassificationMissing(inserted.error)) {
    if (classificationNeedsLifeColumns(classification)) {
      return serviceError(CLASSIFICATION_SQL_HINT);
    }

    inserted = await supabase
      .from("residents")
      .insert(baseRow)
      .select(RESIDENT_SELECT_BASE)
      .single();
  }

  const { data, error } = inserted;

  if (error) {
    const uniqueMessage = mapResidentContactUniqueError(error.message);
    return serviceError(uniqueMessage ?? mapSupabaseError(error));
  }

  return serviceOk(mapResidentRow(data as unknown as ResidentRow));
}

export async function updateResident(input: {
  residentId: string;
  condominiumId?: string;
  unitId: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  photoUrl: string | null;
  type: ResidentType;
  classification?: ResidentClassification;
  useAdmin?: boolean;
}): Promise<ServiceResult<ResidentWithUnit>> {
  const unitCheck = await assertUnitInCondominium(input.unitId, input.condominiumId);
  if (!unitCheck.ok) {
    return serviceError(unitCheck.error ?? "Unidade inválida.");
  }

  const email = normalizeResidentEmail(input.email);
  const phone = normalizeResidentPhone(input.phone);

  const uniqueCheck = await assertUniqueResidentContactInUnit({
    unitId: input.unitId,
    email,
    phone,
    excludeResidentId: input.residentId,
  });

  if (!uniqueCheck.ok) {
    return serviceError(uniqueCheck.error ?? "E-mail ou telefone já cadastrado nesta unidade.");
  }

  const supabase = input.useAdmin ? createAdminClient() : await createClient();

  const baseRow = {
    unit_id: input.unitId,
    full_name: input.fullName,
    email,
    phone: input.phone?.trim() || null,
    photo_url: input.photoUrl,
    type: input.type,
  };
  const classification = input.classification;

  let updated = await supabase
    .from("residents")
    .update(classification ? { ...baseRow, ...classificationColumns(classification) } : baseRow)
    .eq("id", input.residentId)
    .select(classification ? RESIDENT_SELECT : RESIDENT_SELECT_BASE)
    .single();

  if (updated.error && classification && isMissingColumnError(updated.error, "is_responsible")) {
    const { is_responsible: _ignored, ...lifeColumns } = classificationColumns(classification);
    updated = await supabase
      .from("residents")
      .update({ ...baseRow, ...lifeColumns })
      .eq("id", input.residentId)
      .select(RESIDENT_SELECT_LIFE)
      .single();
  }

  if (updated.error && classification && isResidentClassificationMissing(updated.error)) {
    if (classificationNeedsLifeColumns(classification)) {
      return serviceError(CLASSIFICATION_SQL_HINT);
    }

    updated = await supabase
      .from("residents")
      .update(baseRow)
      .eq("id", input.residentId)
      .select(RESIDENT_SELECT_BASE)
      .single();
  }

  const { data, error } = updated;

  if (error) {
    const uniqueMessage = mapResidentContactUniqueError(error.message);
    return serviceError(uniqueMessage ?? mapSupabaseError(error));
  }

  const resident = data as unknown as ResidentRow;
  if (
    input.condominiumId &&
    resident.units.towers.condominium_id !== input.condominiumId
  ) {
    return serviceError("Morador não pertence a este condomínio.");
  }

  return serviceOk(mapResidentRow(resident));
}

export async function updateResidentPhoto(input: {
  residentId: string;
  condominiumId?: string;
  photoUrl: string | null;
}): Promise<ServiceResult<ResidentWithUnit>> {
  const current = await getResidentById(input.residentId, {
    condominiumId: input.condominiumId,
  });

  if (!current.ok) {
    return serviceError(current.error);
  }

  const supabase = await createClient();

  const { data, error } = await supabase
    .from("residents")
    .update({ photo_url: input.photoUrl })
    .eq("id", input.residentId)
    .select(RESIDENT_SELECT)
    .single();

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  return serviceOk(mapResidentRow(data as unknown as ResidentRow));
}

export async function deleteResident(input: {
  residentId: string;
  condominiumId?: string;
  useAdmin?: boolean;
}): Promise<ServiceResult<{ removed: number; controlIdErrors: string[] }>> {
  const supabase = input.useAdmin ? createAdminClient() : await createClient();

  const residentResult = await getResidentById(input.residentId, {
    condominiumId: input.condominiumId,
    useAdmin: input.useAdmin,
  });

  if (!residentResult.ok) {
    return serviceError(residentResult.error);
  }

  const resident = residentResult.data;
  const profileId = resident.profile_id;
  const condominiumId = resident.unit.tower.condominium_id;

  const removalResult = await removeResidentFromAccessDevicesForDelete(input.residentId);
  if (!removalResult.ok) {
    return serviceError(removalResult.error);
  }

  const { error } = await supabase.from("residents").delete().eq("id", input.residentId);

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  if (profileId) {
    await revokeResidentMembershipIfOrphaned({ profileId, condominiumId });
  }

  return serviceOk({
    removed: removalResult.data.removed,
    controlIdErrors: removalResult.data.errors,
  });
}

export async function getLinkedResidentForProfile(input: {
  profileId: string;
  condominiumId: string;
  unitId?: string;
}): Promise<ServiceResult<{ id: string; unit_id: string } | null>> {
  const supabase = await createClient();

  const load = (activeOnly: boolean) => {
    let query = supabase
      .from("residents")
      .select("id, unit_id, units!inner(towers!inner(condominium_id))")
      .eq("profile_id", input.profileId)
      .eq("units.towers.condominium_id", input.condominiumId);

    if (input.unitId) {
      query = query.eq("unit_id", input.unitId);
    }

    if (activeOnly) {
      query = query.is("occupancy_ended_at", null);
    }

    return query.limit(1).maybeSingle();
  };

  let result = await load(true);
  if (result.error && isMissingColumnError(result.error, "occupancy_ended_at")) {
    result = await load(false);
  }

  const { data, error } = result;

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  if (!data) {
    return serviceOk(null);
  }

  return serviceOk({ id: data.id, unit_id: data.unit_id });
}

export type AnnouncementResidentTarget = {
  profile_id: string;
  full_name: string;
  unit_label: string;
  condominium_name?: string;
};

export async function listResidentsWithProfileForAnnouncement(input: {
  condominiumId?: string;
  excludeCondominiumId?: string;
  includeAllSubCondominiums?: boolean;
}): Promise<ServiceResult<AnnouncementResidentTarget[]>> {
  const residentsResult = await listResidentsByCondominium(
    input.includeAllSubCondominiums ? undefined : { condominiumId: input.condominiumId },
  );

  if (!residentsResult.ok) {
    return serviceError(residentsResult.error);
  }

  const condoNameById = new Map<string, string>();

  if (input.includeAllSubCondominiums) {
    const supabase = await createClient();
    const { data: condos } = await supabase.from("condominiums").select("id, name");

    for (const condo of condos ?? []) {
      if (input.excludeCondominiumId && condo.id === input.excludeCondominiumId) {
        continue;
      }

      condoNameById.set(condo.id, condo.name);
    }
  }

  const seen = new Set<string>();
  const targets: AnnouncementResidentTarget[] = [];

  for (const resident of residentsResult.data ?? []) {
    if (!resident.profile_id || seen.has(resident.profile_id)) {
      continue;
    }

    const condoId = resident.unit.tower.condominium_id;

    if (input.excludeCondominiumId && condoId === input.excludeCondominiumId) {
      continue;
    }

    if (input.condominiumId && condoId !== input.condominiumId) {
      continue;
    }

    if (input.includeAllSubCondominiums && !condoNameById.has(condoId)) {
      continue;
    }

    seen.add(resident.profile_id);
    targets.push({
      profile_id: resident.profile_id,
      full_name: resident.full_name,
      unit_label: buildAnnouncementResidentUnitLabel(resident),
      condominium_name: condoNameById.get(condoId),
    });
  }

  return serviceOk(
    targets.sort((a, b) => {
      const condoCompare = (a.condominium_name ?? "").localeCompare(
        b.condominium_name ?? "",
        "pt-BR",
      );

      if (condoCompare !== 0) {
        return condoCompare;
      }

      const unitCompare = a.unit_label.localeCompare(b.unit_label, "pt-BR", { numeric: true });

      if (unitCompare !== 0) {
        return unitCompare;
      }

      return a.full_name.localeCompare(b.full_name, "pt-BR");
    }),
  );
}
