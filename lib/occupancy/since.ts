import { createClient } from "@/lib/supabase/server";
import { isMissingColumnError } from "@/lib/occupancy/occupant";

/** Data em que o morador ativo passou a ocupar cada unidade. */
export async function getOccupantSinceByUnit(
  profileId: string,
  condominiumId: string,
): Promise<Record<string, string>> {
  const supabase = await createClient();

  const load = (activeOnly: boolean) => {
    let query = supabase
      .from("residents")
      .select("unit_id, created_at, units!inner(towers!inner(condominium_id))")
      .eq("profile_id", profileId)
      .eq("units.towers.condominium_id", condominiumId);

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
    return {};
  }

  const sinceByUnit: Record<string, string> = {};
  for (const row of result.data) {
    const current = sinceByUnit[row.unit_id];
    if (!current || row.created_at < current) {
      sinceByUnit[row.unit_id] = row.created_at;
    }
  }

  return sinceByUnit;
}
