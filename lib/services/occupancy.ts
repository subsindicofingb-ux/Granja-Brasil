import { ROLES } from "@/lib/constants";
import { revokeResidentMembershipIfOrphaned } from "@/lib/auth/membership-cleanup";
import {
  isMissingColumnError,
  isUnitOccupantType,
  OCCUPANCY_SQL_HINT,
} from "@/lib/occupancy/occupant";
import { removeResidentFromAccessDevicesForDelete } from "@/lib/services/access-sync";
import { deleteResident, type ResidentWithUnit } from "@/lib/services/residents";
import { mapSupabaseError, serviceError, serviceOk, type ServiceResult } from "@/lib/services/types";
import { createAdminClient } from "@/lib/supabase/admin";

const STAFF_MEMBERSHIP_ROLES = [
  ROLES.SUPER_ADMIN,
  ROLES.ADMIN,
  ROLES.SYNDIC,
  ROLES.SUB_SYNDIC,
  ROLES.STAFF,
] as const;

export type OccupancyChoice = "archive" | "purge";

async function columnReady(
  probe: PromiseLike<{ error: { message: string } | null }>,
  column: string,
): Promise<ServiceResult<true>> {
  const result = await probe;
  if (result.error && isMissingColumnError(result.error, column)) {
    return serviceError(OCCUPANCY_SQL_HINT);
  }

  if (result.error) {
    return serviceError(mapSupabaseError(result.error));
  }

  return serviceOk(true);
}

async function purgePersonalMessages(input: {
  profileId: string;
  unitId: string;
  condominiumId: string;
}): Promise<ServiceResult<true>> {
  const admin = createAdminClient();
  const { profileId, unitId, condominiumId } = input;

  const { error: notificationError } = await admin
    .from("unit_notifications")
    .delete()
    .eq("target_unit_id", unitId)
    .eq("target_profile_id", profileId);

  if (notificationError) {
    return serviceError(mapSupabaseError(notificationError));
  }

  const { data: staffMembership, error: staffError } = await admin
    .from("memberships")
    .select("id")
    .eq("profile_id", profileId)
    .eq("condominium_id", condominiumId)
    .in("role", [...STAFF_MEMBERSHIP_ROLES])
    .limit(1);

  if (staffError) {
    return serviceError(mapSupabaseError(staffError));
  }

  const keepsAuthoredNotices = (staffMembership?.length ?? 0) > 0;
  const ids = new Set<string>();

  const { data: directTargets, error: directError } = await admin
    .from("announcements")
    .select("id")
    .eq("target_profile_id", profileId)
    .or(`condominium_id.eq.${condominiumId},target_condominium_id.eq.${condominiumId}`);

  if (directError) {
    return serviceError(mapSupabaseError(directError));
  }

  for (const row of directTargets ?? []) {
    ids.add(row.id);
  }

  const { data: listedTargets, error: listedError } = await admin
    .from("announcement_target_profiles")
    .select("announcement_id, announcements!inner(id, condominium_id, target_condominium_id)")
    .eq("profile_id", profileId);

  if (listedError) {
    return serviceError(mapSupabaseError(listedError));
  }

  for (const row of listedTargets ?? []) {
    const announcement = row.announcements as {
      condominium_id: string;
      target_condominium_id: string | null;
    } | null;
    if (
      announcement &&
      (announcement.condominium_id === condominiumId ||
        announcement.target_condominium_id === condominiumId)
    ) {
      ids.add(row.announcement_id);
    }
  }

  if (!keepsAuthoredNotices) {
    const { data: authored, error: authoredError } = await admin
      .from("announcements")
      .select("id")
      .eq("created_by", profileId)
      .eq("staff_only", true)
      .or(`condominium_id.eq.${condominiumId},target_condominium_id.eq.${condominiumId}`);

    if (authoredError) {
      return serviceError(mapSupabaseError(authoredError));
    }

    for (const row of authored ?? []) {
      ids.add(row.id);
    }
  }

  if (ids.size === 0) {
    return serviceOk(true);
  }

  const idList = [...ids];
  const { error: replyError } = await admin.from("announcements").delete().in("parent_id", idList);
  if (replyError) {
    return serviceError(mapSupabaseError(replyError));
  }

  const { error: messageError } = await admin.from("announcements").delete().in("id", idList);
  if (messageError) {
    return serviceError(mapSupabaseError(messageError));
  }

  return serviceOk(true);
}

async function closeReservationsAndVehicles(input: {
  choice: OccupancyChoice;
  profileId: string | null;
  residentId: string;
  unitId: string;
}): Promise<ServiceResult<true>> {
  const admin = createAdminClient();
  const now = new Date().toISOString();

  if (input.choice === "purge") {
    if (input.profileId) {
      const { error } = await admin
        .from("reservations")
        .delete()
        .eq("unit_id", input.unitId)
        .eq("requested_by", input.profileId);

      if (error) {
        return serviceError(mapSupabaseError(error));
      }
    }

    const { error: vehicleError } = await admin
      .from("vehicles")
      .delete()
      .eq("resident_id", input.residentId);

    if (vehicleError) {
      return serviceError(mapSupabaseError(vehicleError));
    }

    return serviceOk(true);
  }

  if (input.profileId) {
    const { error: cancelError } = await admin
      .from("reservations")
      .update({ status: "cancelled", archived_at: now })
      .eq("unit_id", input.unitId)
      .eq("requested_by", input.profileId)
      .neq("status", "cancelled");

    if (cancelError) {
      return serviceError(
        isMissingColumnError(cancelError, "archived_at")
          ? OCCUPANCY_SQL_HINT
          : mapSupabaseError(cancelError),
      );
    }

    const { error: archiveError } = await admin
      .from("reservations")
      .update({ archived_at: now })
      .eq("unit_id", input.unitId)
      .eq("requested_by", input.profileId);

    if (archiveError) {
      return serviceError(
        isMissingColumnError(archiveError, "archived_at")
          ? OCCUPANCY_SQL_HINT
          : mapSupabaseError(archiveError),
      );
    }
  }

  const { error: vehicleError } = await admin
    .from("vehicles")
    .update({ archived_at: now })
    .eq("resident_id", input.residentId);

  if (vehicleError) {
    return serviceError(
      isMissingColumnError(vehicleError, "archived_at")
        ? OCCUPANCY_SQL_HINT
        : mapSupabaseError(vehicleError),
    );
  }

  return serviceOk(true);
}

export async function closeOccupantHistory(input: {
  resident: ResidentWithUnit;
  choice: OccupancyChoice;
  removeFromUnit: boolean;
}): Promise<ServiceResult<true>> {
  if (!isUnitOccupantType(input.resident.type)) {
    return serviceError("Só proprietário e inquilino encerram ocupação por aqui.");
  }

  const admin = createAdminClient();
  const condominiumId = input.resident.unit.tower.condominium_id;
  const profileId = input.resident.profile_id;

  if (input.choice === "archive") {
    const residentsReady = await columnReady(
      admin.from("residents").select("occupancy_ended_at").eq("id", input.resident.id).limit(1),
      "occupancy_ended_at",
    );
    if (!residentsReady.ok) {
      return residentsReady;
    }

    const reservationsReady = await columnReady(
      admin.from("reservations").select("archived_at").limit(1),
      "archived_at",
    );
    if (!reservationsReady.ok) {
      return reservationsReady;
    }

    const vehiclesReady = await columnReady(
      admin.from("vehicles").select("archived_at").limit(1),
      "archived_at",
    );
    if (!vehiclesReady.ok) {
      return vehiclesReady;
    }
  }

  const history = await closeReservationsAndVehicles({
    choice: input.choice,
    profileId,
    residentId: input.resident.id,
    unitId: input.resident.unit_id,
  });

  if (!history.ok) {
    return history;
  }

  if (input.choice === "purge" && profileId) {
    const messages = await purgePersonalMessages({
      profileId,
      unitId: input.resident.unit_id,
      condominiumId,
    });
    if (!messages.ok) {
      return messages;
    }
  }

  if (!input.removeFromUnit) {
    return serviceOk(true);
  }

  if (input.choice === "purge") {
    const removed = await deleteResident({
      residentId: input.resident.id,
      condominiumId,
    });
    if (!removed.ok) {
      return serviceError(removed.error);
    }

    return serviceOk(true);
  }

  const endedAt = new Date().toISOString();
  const { error: endError } = await admin
    .from("residents")
    .update({ occupancy_ended_at: endedAt })
    .eq("id", input.resident.id);

  if (endError) {
    return serviceError(
      isMissingColumnError(endError, "occupancy_ended_at")
        ? OCCUPANCY_SQL_HINT
        : mapSupabaseError(endError),
    );
  }

  const removal = await removeResidentFromAccessDevicesForDelete(input.resident.id);
  if (!removal.ok) {
    return serviceError(removal.error);
  }

  if (profileId) {
    await revokeResidentMembershipIfOrphaned({ profileId, condominiumId });
  }

  return serviceOk(true);
}
