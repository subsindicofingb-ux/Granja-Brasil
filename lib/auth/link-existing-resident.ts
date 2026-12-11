import type { SupabaseClient } from "@supabase/supabase-js";
import { ROLES } from "@/lib/constants";
import { isMissingColumnError } from "@/lib/occupancy/occupant";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSupabaseServiceRoleKey } from "@/lib/supabase/env";
import type { Database } from "@/types/database.types";

const LINKABLE_TYPES = new Set(["owner", "tenant", "dependent", "responsible"]);

type ResidentLinkRow = {
  id: string;
  profile_id: string | null;
  type: string;
  full_name: string;
  email: string | null;
  units:
    | { towers: { condominium_id: string } | { condominium_id: string }[] | null }
    | { towers: { condominium_id: string } | { condominium_id: string }[] | null }[]
    | null;
};

function condominiumIdOf(row: ResidentLinkRow): string | null {
  const units = Array.isArray(row.units) ? row.units[0] : row.units;
  const towers = units?.towers;
  const tower = Array.isArray(towers) ? towers[0] : towers;
  return tower?.condominium_id ?? null;
}

async function loadResidents(
  column: "email" | "full_name",
  value: string,
): Promise<ResidentLinkRow[]> {
  const admin = createAdminClient();

  const load = (activeOnly: boolean) => {
    let query = admin
      .from("residents")
      .select("id, profile_id, type, full_name, email, units!inner(towers!inner(condominium_id))");

    query =
      value.includes("%") || value.includes("_")
        ? query.eq(column, value)
        : query.ilike(column, value);

    if (activeOnly) {
      query = query.is("occupancy_ended_at", null);
    }

    return query;
  };

  let result = await load(true);
  if (result.error && isMissingColumnError(result.error, "occupancy_ended_at")) {
    result = await load(false);
  }

  if (result.error || !result.data) {
    return [];
  }

  return result.data as unknown as ResidentLinkRow[];
}

async function ensureResidentMembership(profileId: string, condominiumId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data: existing, error: existingError } = await admin
    .from("memberships")
    .select("id, role")
    .eq("profile_id", profileId)
    .eq("condominium_id", condominiumId)
    .maybeSingle();

  if (existingError) {
    return false;
  }

  if (existing) {
    return existing.role === ROLES.RESIDENT || existing.role === ROLES.ADMIN || existing.role === ROLES.SYNDIC;
  }

  const { error } = await admin.from("memberships").insert({
    profile_id: profileId,
    condominium_id: condominiumId,
    role: ROLES.RESIDENT,
  });

  return !error;
}

/**
 * Morador já lançado pelo síndico entra direto quando o e-mail ou o nome da conta
 * coincidem com a ficha. Não cria solicitação pendente.
 */
export async function linkExistingResidentAccess(
  supabase: SupabaseClient<Database>,
): Promise<boolean> {
  if (!getSupabaseServiceRoleKey()) {
    return false;
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return false;
  }

  const admin = createAdminClient();
  const { data: pending } = await admin
    .from("registration_requests")
    .select("id")
    .eq("profile_id", user.id)
    .eq("status", "pending")
    .limit(1);

  if (pending?.length) {
    return false;
  }

  const email = user.email?.trim().toLowerCase() ?? "";
  const fullName =
    (user.user_metadata?.full_name as string | undefined)?.trim() ||
    (user.user_metadata?.name as string | undefined)?.trim() ||
    "";

  let rows: ResidentLinkRow[] = [];
  if (email) {
    rows = await loadResidents("email", email);
  }

  if (rows.length === 0 && fullName) {
    const byName = await loadResidents("full_name", fullName);
    const condoIds = new Set(byName.map(condominiumIdOf).filter(Boolean));
    if (condoIds.size === 1) {
      rows = byName;
    }
  }

  const linkable = rows.filter(
    (row) => LINKABLE_TYPES.has(row.type) && (!row.profile_id || row.profile_id === user.id),
  );

  if (linkable.length === 0) {
    return false;
  }

  for (const row of linkable) {
    if (!row.profile_id) {
      await admin.from("residents").update({ profile_id: user.id }).eq("id", row.id).is("profile_id", null);
    }
  }

  const condominiumIds = [...new Set(linkable.map(condominiumIdOf).filter((id): id is string => Boolean(id)))];
  let granted = false;

  for (const condominiumId of condominiumIds) {
    if (await ensureResidentMembership(user.id, condominiumId)) {
      granted = true;
    }
  }

  return granted;
}
