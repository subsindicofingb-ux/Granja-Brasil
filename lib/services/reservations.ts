import { isMissingColumnError, restrictQueryToOccupantSince } from "@/lib/occupancy/occupant";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSupabaseServiceRoleKey } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import type { ReservationStatus } from "@/lib/constants";
import {
  getBookableCommonAreaById,
  getCommonAreaById,
} from "@/lib/services/common-areas";
import {
  getGranjaCondominiumId,
  isEligibleForGranjaSharedCommonAreas,
  type CondominiumContext,
} from "@/lib/condominiums/granja-shared-areas";
import { mapSupabaseError, serviceError, type ServiceResult, serviceOk } from "@/lib/services/types";
import { notifyReservationEvent } from "@/lib/reservations/notifications";
import type {
  ReservationRecord,
  ReservationWithDetails,
} from "@/lib/reservations/types";
import {
  canApproveReservation,
  canCancelReservation,
  canRejectReservation,
  resolveInitialReservationStatus,
  validateBooking,
} from "@/lib/reservations/validate-booking";
import {
  requiresPaymentReceipt,
  requiresGuestCount,
} from "@/lib/reservations/area-rules";
import {
  isClassArea,
  isClassSlotStillBookable,
  normalizeAttendeeName,
} from "@/lib/reservations/class-booking";
import { isSlotBasedArea } from "@/lib/reservations/slot-booking";

type ReservationRow = ReservationRecord;

type ReservationDetailRow = ReservationRow & {
  common_areas: {
    id: string;
    name: string;
    requires_approval: boolean;
    requires_payment: boolean;
    condominium_id: string;
    max_duration_minutes: number | null;
    description: string | null;
    booking_mode?: "exclusive" | "class" | null;
    capacity?: number;
    operating_hours: { start: string; end: string } | string;
  };
  units: {
    id: string;
    number: string;
    block: string | null;
    towers: {
      id: string;
      name: string;
      condominium_id: string;
    };
  };
  profiles: {
    id: string;
    full_name: string;
  } | null;
};

const RESERVATION_SELECT = `
  id,
  common_area_id,
  unit_id,
  requested_by,
  start_at,
  end_at,
  status,
  notes,
  attendee_name,
  attended_at,
  attended_by,
  guest_count,
  payment_receipt_url,
  payment_receipt_submitted_at,
  handover_signature_data,
  handover_signed_at,
  handover_signed_by,
  handover_collected_by,
  created_at,
  updated_at
`;

const RESERVATION_DETAIL_SELECT = `
  ${RESERVATION_SELECT},
  common_areas!inner (
    id,
    name,
    requires_approval,
    requires_payment,
    condominium_id,
    description,
    max_duration_minutes,
    booking_mode,
    capacity,
    operating_hours
  ),
  units!inner (
    id,
    number,
    block,
    towers!inner (
      id,
      name,
      condominium_id
    )
  ),
  profiles!reservations_requested_by_fkey (
    id,
    full_name
  )
`;

function parseAreaOperatingHours(value: unknown): { start: string; end: string } {
  if (typeof value === "object" && value !== null && "start" in value && "end" in value) {
    return {
      start: String((value as { start: string }).start),
      end: String((value as { end: string }).end),
    };
  }

  return { start: "08:00", end: "22:00" };
}

function mapReservation(row: ReservationRow): ReservationRecord {
  return {
    id: row.id,
    common_area_id: row.common_area_id,
    unit_id: row.unit_id,
    requested_by: row.requested_by,
    start_at: row.start_at,
    end_at: row.end_at,
    status: row.status,
    notes: row.notes,
    attendee_name: row.attendee_name ?? null,
    attended_at: row.attended_at ?? null,
    attended_by: row.attended_by ?? null,
    guest_count: row.guest_count ?? null,
    payment_receipt_url: row.payment_receipt_url ?? null,
    payment_receipt_submitted_at: row.payment_receipt_submitted_at ?? null,
    handover_signature_data: row.handover_signature_data ?? null,
    handover_signed_at: row.handover_signed_at ?? null,
    handover_signed_by: row.handover_signed_by ?? null,
    handover_collected_by: row.handover_collected_by ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function mapReservationDetail(row: ReservationDetailRow): ReservationWithDetails {
  return {
    ...mapReservation(row),
    common_area: {
      id: row.common_areas.id,
      name: row.common_areas.name,
      requires_approval: row.common_areas.requires_approval,
      requires_payment: row.common_areas.requires_payment,
      condominium_id: row.common_areas.condominium_id,
      description: row.common_areas.description,
      max_duration_minutes: row.common_areas.max_duration_minutes ?? null,
      booking_mode: row.common_areas.booking_mode === "class" ? "class" : "exclusive",
      capacity: row.common_areas.capacity ?? undefined,
      operating_hours: parseAreaOperatingHours(row.common_areas.operating_hours),
    },
    unit: {
      id: row.units.id,
      number: row.units.number,
      block: row.units.block,
      tower: {
        id: row.units.towers.id,
        name: row.units.towers.name,
        condominium_id: row.units.towers.condominium_id,
      },
    },
    requester: row.profiles
      ? { id: row.profiles.id, full_name: row.profiles.full_name }
      : null,
  };
}

let lastClassHistoryPurgeAt = 0;
const CLASS_HISTORY_PURGE_INTERVAL_MS = 15_000;

export async function purgeEndedClassReservations(): Promise<void> {
  const now = Date.now();
  if (now - lastClassHistoryPurgeAt < CLASS_HISTORY_PURGE_INTERVAL_MS) {
    return;
  }
  lastClassHistoryPurgeAt = now;

  const supabase = getSupabaseServiceRoleKey()
    ? createAdminClient()
    : await createClient();

  const { error } = await supabase.rpc("purge_ended_class_reservations");
  if (error) {
    lastClassHistoryPurgeAt = 0;
  }
}

export type ReservationListOptions = {
  commonAreaId?: string;
  unitId?: string;
  unitIds?: string[];
  unitCondominiumId?: string;
  status?: ReservationStatus | "all";
  from?: string;
  to?: string;
  /** Morador só vê o que passou a existir depois que ele ocupou a unidade. */
  occupantSinceByUnit?: Record<string, string>;
  /** Oculta reservas da ocupação anterior. */
  hideArchived?: boolean;
};

async function runReservationQuery<T>(
  hideArchived: boolean,
  run: (hideArchived: boolean) => PromiseLike<{ data: T; error: { message: string } | null }>,
) {
  const first = await run(hideArchived);
  if (first.error && hideArchived && isMissingColumnError(first.error, "archived_at")) {
    return run(false);
  }

  return first;
}

export async function listReservationsByCondominium(
  condominiumId: string,
  options?: ReservationListOptions,
): Promise<ServiceResult<ReservationWithDetails[]>> {
  await purgeEndedClassReservations();
  const supabase = await createClient();

  let query = supabase
    .from("reservations")
    .select(RESERVATION_DETAIL_SELECT)
    .eq("common_areas.condominium_id", condominiumId)
    .order("start_at", { ascending: true });

  if (options?.commonAreaId) {
    query = query.eq("common_area_id", options.commonAreaId);
  }

  if (options?.unitId) {
    query = query.eq("unit_id", options.unitId);
  } else if (options?.unitIds) {
    query = query.in("unit_id", options.unitIds);
  }

  if (options?.unitCondominiumId) {
    query = query.eq("units.towers.condominium_id", options.unitCondominiumId);
  }

  if (options?.status && options.status !== "all") {
    query = query.eq("status", options.status);
  }

  if (options?.from) {
    query = query.gte("start_at", options.from);
  }

  if (options?.to) {
    query = query.lte("start_at", options.to);
  }

  query = restrictQueryToOccupantSince(query, options?.occupantSinceByUnit);
  const hideArchived = Boolean(options?.hideArchived);
  if (hideArchived) {
    query = query.is("archived_at", null);
  }

  const { data, error } = await runReservationQuery(hideArchived, (includeArchivedFilter) => {
    if (includeArchivedFilter || !hideArchived) {
      return query;
    }

    let retry = supabase
      .from("reservations")
      .select(RESERVATION_DETAIL_SELECT)
      .eq("common_areas.condominium_id", condominiumId)
      .order("start_at", { ascending: true });

    if (options?.commonAreaId) {
      retry = retry.eq("common_area_id", options.commonAreaId);
    }

    if (options?.unitId) {
      retry = retry.eq("unit_id", options.unitId);
    } else if (options?.unitIds) {
      retry = retry.in("unit_id", options.unitIds);
    }

    if (options?.unitCondominiumId) {
      retry = retry.eq("units.towers.condominium_id", options.unitCondominiumId);
    }

    if (options?.status && options.status !== "all") {
      retry = retry.eq("status", options.status);
    }

    if (options?.from) {
      retry = retry.gte("start_at", options.from);
    }

    if (options?.to) {
      retry = retry.lte("start_at", options.to);
    }

    return restrictQueryToOccupantSince(retry, options?.occupantSinceByUnit);
  });

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  return serviceOk(((data as ReservationDetailRow[] | null) ?? []).map(mapReservationDetail));
}

function mergeReservations(
  primary: ReservationWithDetails[],
  secondary: ReservationWithDetails[],
): ReservationWithDetails[] {
  const byId = new Map<string, ReservationWithDetails>();

  for (const reservation of primary) {
    byId.set(reservation.id, reservation);
  }

  for (const reservation of secondary) {
    byId.set(reservation.id, reservation);
  }

  return Array.from(byId.values()).sort((left, right) =>
    left.start_at.localeCompare(right.start_at),
  );
}

export async function listReservationsForContext(
  context: CondominiumContext,
  options?: ReservationListOptions,
): Promise<ServiceResult<ReservationWithDetails[]>> {
  const ownResult = await listReservationsByCondominium(context.condominiumId, options);

  if (!ownResult.ok) {
    return ownResult;
  }

  if (!(await isEligibleForGranjaSharedCommonAreas(context))) {
    return ownResult;
  }

  const granjaCondominiumId = await getGranjaCondominiumId();

  if (!granjaCondominiumId || granjaCondominiumId === context.condominiumId) {
    return ownResult;
  }

  const granjaResult = await listReservationsByCondominium(granjaCondominiumId, {
    ...options,
    unitCondominiumId: context.condominiumId,
  });

  if (!granjaResult.ok) {
    return ownResult;
  }

  return serviceOk(mergeReservations(ownResult.data, granjaResult.data));
}

export async function listUpcomingReservationsByCondominium(
  condominiumId: string,
  limit = 5,
  options?: Pick<ReservationListOptions, "unitId" | "unitIds" | "occupantSinceByUnit" | "hideArchived">,
): Promise<ServiceResult<ReservationWithDetails[]>> {
  await purgeEndedClassReservations();
  const supabase = await createClient();
  const now = new Date().toISOString();

  const load = (hideArchived: boolean) => {
    let query = supabase
      .from("reservations")
      .select(RESERVATION_DETAIL_SELECT)
      .eq("common_areas.condominium_id", condominiumId)
      .gte("start_at", now)
      .in("status", ["pending", "approved"])
      .order("start_at", { ascending: true })
      .limit(limit);

    if (options?.unitId) {
      query = query.eq("unit_id", options.unitId);
    } else if (options?.unitIds) {
      query = query.in("unit_id", options.unitIds);
    }

    query = restrictQueryToOccupantSince(query, options?.occupantSinceByUnit);
    if (hideArchived) {
      query = query.is("archived_at", null);
    }

    return query;
  };

  const { data, error } = await runReservationQuery(Boolean(options?.hideArchived), load);

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  return serviceOk(((data as ReservationDetailRow[] | null) ?? []).map(mapReservationDetail));
}

export async function listRecentReservationsByCondominium(
  condominiumId: string,
  limit = 5,
  options?: Pick<ReservationListOptions, "unitId" | "unitIds" | "occupantSinceByUnit" | "hideArchived">,
): Promise<ServiceResult<ReservationWithDetails[]>> {
  await purgeEndedClassReservations();
  const supabase = await createClient();

  const load = (hideArchived: boolean) => {
    let query = supabase
      .from("reservations")
      .select(RESERVATION_DETAIL_SELECT)
      .eq("common_areas.condominium_id", condominiumId)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (options?.unitId) {
      query = query.eq("unit_id", options.unitId);
    } else if (options?.unitIds) {
      query = query.in("unit_id", options.unitIds);
    }

    query = restrictQueryToOccupantSince(query, options?.occupantSinceByUnit);
    if (hideArchived) {
      query = query.is("archived_at", null);
    }

    return query;
  };

  const { data, error } = await runReservationQuery(Boolean(options?.hideArchived), load);

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  return serviceOk(((data as ReservationDetailRow[] | null) ?? []).map(mapReservationDetail));
}

export async function countReservationsByStatusForCondominium(
  condominiumId: string,
  options?: Pick<ReservationListOptions, "unitId" | "unitIds" | "occupantSinceByUnit" | "hideArchived">,
): Promise<ServiceResult<Record<ReservationStatus, number>>> {
  await purgeEndedClassReservations();
  const supabase = await createClient();
  const statuses: ReservationStatus[] = [
    "awaiting_receipt",
    "pending",
    "approved",
    "rejected",
    "cancelled",
  ];
  const counts = Object.fromEntries(
    statuses.map((status) => [status, 0]),
  ) as Record<ReservationStatus, number>;

  const results = await Promise.all(
    statuses.map(async (status) => {
      let query = supabase
        .from("reservations")
        .select("id, common_areas!inner(condominium_id)", { count: "exact", head: true })
        .eq("common_areas.condominium_id", condominiumId)
        .eq("status", status);

      if (options?.unitId) {
        query = query.eq("unit_id", options.unitId);
      } else if (options?.unitIds) {
        query = query.in("unit_id", options.unitIds);
      }

      query = restrictQueryToOccupantSince(query, options?.occupantSinceByUnit);
      if (options?.hideArchived) {
        query = query.is("archived_at", null);
      }

      let counted = await query;
      if (counted.error && options?.hideArchived && isMissingColumnError(counted.error, "archived_at")) {
        let retry = supabase
          .from("reservations")
          .select("id, common_areas!inner(condominium_id)", { count: "exact", head: true })
          .eq("common_areas.condominium_id", condominiumId)
          .eq("status", status);

        if (options?.unitId) {
          retry = retry.eq("unit_id", options.unitId);
        } else if (options?.unitIds) {
          retry = retry.in("unit_id", options.unitIds);
        }

        counted = await restrictQueryToOccupantSince(retry, options?.occupantSinceByUnit);
      }

      const { count, error } = counted;

      return { status, count, error };
    }),
  );

  for (const result of results) {
    if (result.error) {
      return serviceError(mapSupabaseError(result.error));
    }
    counts[result.status] = result.count ?? 0;
  }

  return serviceOk(counts);
}

export async function listReservationsForArea(
  commonAreaId: string,
  condominiumId: string,
  range: { from: string; to: string },
): Promise<ServiceResult<ReservationWithDetails[]>> {
  return listReservationsByCondominium(condominiumId, {
    commonAreaId,
    from: range.from,
    to: range.to,
    status: "all",
  });
}

export async function listBlockingReservationsForArea(
  commonAreaId: string,
): Promise<ServiceResult<ReservationRecord[]>> {
  await purgeEndedClassReservations();
  async function runQuery(
    supabase: SupabaseClient<Database>,
  ): Promise<ServiceResult<ReservationRecord[]>> {
    const { data, error } = await supabase
      .from("reservations")
      .select(RESERVATION_SELECT)
      .eq("common_area_id", commonAreaId)
      .in("status", ["pending", "approved", "awaiting_receipt"]);

    if (error) {
      return serviceError(mapSupabaseError(error));
    }

    return serviceOk(((data as ReservationRow[] | null) ?? []).map(mapReservation));
  }

  if (getSupabaseServiceRoleKey()) {
    return runQuery(createAdminClient());
  }

  return runQuery(await createClient());
}

export async function listClassAttendance(input: {
  commonAreaId: string;
  startAt: string;
}): Promise<ServiceResult<ReservationWithDetails[]>> {
  await purgeEndedClassReservations();
  const supabase = getSupabaseServiceRoleKey()
    ? createAdminClient()
    : await createClient();

  const { data, error } = await supabase
    .from("reservations")
    .select(RESERVATION_DETAIL_SELECT)
    .eq("common_area_id", input.commonAreaId)
    .eq("start_at", input.startAt)
    .in("status", ["pending", "approved", "awaiting_receipt"])
    .order("created_at", { ascending: true });

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  return serviceOk(((data as ReservationDetailRow[] | null) ?? []).map(mapReservationDetail));
}

export async function listClassReservationsForDate(input: {
  areaIds: string[];
  from: string;
  to: string;
}): Promise<ServiceResult<ReservationWithDetails[]>> {
  await purgeEndedClassReservations();
  if (input.areaIds.length === 0) {
    return serviceOk([]);
  }

  const supabase = getSupabaseServiceRoleKey()
    ? createAdminClient()
    : await createClient();

  const { data, error } = await supabase
    .from("reservations")
    .select(RESERVATION_DETAIL_SELECT)
    .in("common_area_id", input.areaIds)
    .gte("start_at", input.from)
    .lt("start_at", input.to)
    .in("status", ["pending", "approved", "awaiting_receipt"])
    .order("start_at", { ascending: true });

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  return serviceOk(((data as ReservationDetailRow[] | null) ?? []).map(mapReservationDetail));
}

export async function setClassAttendance(input: {
  reservationId: string;
  bookingContext: CondominiumContext;
  attended: boolean;
  markedBy: string;
}): Promise<ServiceResult<ReservationWithDetails>> {
  const current = await getReservationByIdForContext(input.reservationId, input.bookingContext);

  if (!current.ok) {
    if (!getSupabaseServiceRoleKey()) {
      return serviceError(current.error);
    }

    const adminLookup = createAdminClient();
    const { data: fallback, error: fallbackError } = await adminLookup
      .from("reservations")
      .select(RESERVATION_DETAIL_SELECT)
      .eq("id", input.reservationId)
      .maybeSingle();

    if (fallbackError) {
      return serviceError(mapSupabaseError(fallbackError));
    }

    if (!fallback) {
      return serviceError("Reserva não encontrada neste condomínio.");
    }

    const fallbackReservation = mapReservationDetail(fallback as ReservationDetailRow);

    if (fallbackReservation.common_area.condominium_id !== input.bookingContext.condominiumId) {
      return serviceError("A lista de presença deste espaço é administrada pela Granja Brasil.");
    }

    return setClassAttendanceForRow(fallbackReservation, input.attended, input.markedBy);
  }

  if (current.data.common_area.condominium_id !== input.bookingContext.condominiumId) {
    return serviceError("A lista de presença deste espaço é administrada pela Granja Brasil.");
  }

  if (!isClassArea(current.data.common_area)) {
    return serviceError("Somente aulas possuem lista de presença.");
  }

  return setClassAttendanceForRow(current.data, input.attended, input.markedBy);
}

async function setClassAttendanceForRow(
  reservation: ReservationWithDetails,
  attended: boolean,
  markedBy: string,
): Promise<ServiceResult<ReservationWithDetails>> {
  if (!isClassArea(reservation.common_area)) {
    return serviceError("Somente aulas possuem lista de presença.");
  }

  if (!getSupabaseServiceRoleKey()) {
    return serviceError("Não foi possível atualizar a lista de presença.");
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("reservations")
    .update({
      attended_at: attended ? new Date().toISOString() : null,
      attended_by: attended ? markedBy : null,
    })
    .eq("id", reservation.id)
    .select(RESERVATION_DETAIL_SELECT)
    .single();

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  return serviceOk(mapReservationDetail(data as ReservationDetailRow));
}

export async function getReservationById(
  reservationId: string,
  condominiumId: string,
): Promise<ServiceResult<ReservationWithDetails>> {
  return getReservationByIdForContext(reservationId, {
    condominiumId,
    condominiumSlug: "",
  });
}

export async function getReservationByIdForContext(
  reservationId: string,
  context: CondominiumContext,
): Promise<ServiceResult<ReservationWithDetails>> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("reservations")
    .select(RESERVATION_DETAIL_SELECT)
    .eq("id", reservationId)
    .eq("common_areas.condominium_id", context.condominiumId)
    .maybeSingle();

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  if (data) {
    return serviceOk(mapReservationDetail(data as ReservationDetailRow));
  }

  if (!(await isEligibleForGranjaSharedCommonAreas(context))) {
    return serviceError("Reserva não encontrada neste condomínio.");
  }

  const granjaCondominiumId = await getGranjaCondominiumId();

  if (!granjaCondominiumId || granjaCondominiumId === context.condominiumId) {
    return serviceError("Reserva não encontrada neste condomínio.");
  }

  const { data: granjaReservation, error: granjaError } = await supabase
    .from("reservations")
    .select(RESERVATION_DETAIL_SELECT)
    .eq("id", reservationId)
    .eq("common_areas.condominium_id", granjaCondominiumId)
    .eq("units.towers.condominium_id", context.condominiumId)
    .maybeSingle();

  if (granjaError) {
    return serviceError(mapSupabaseError(granjaError));
  }

  if (!granjaReservation) {
    return serviceError("Reserva não encontrada neste condomínio.");
  }

  return serviceOk(mapReservationDetail(granjaReservation as ReservationDetailRow));
}

export async function listUnitIdsForProfile(
  profileId: string,
  condominiumId?: string,
): Promise<ServiceResult<string[]>> {
  const supabase = await createClient();

  let query = supabase
    .from("residents")
    .select(
      `
      unit_id,
      units!inner (
        towers!inner (
          condominium_id
        )
      )
    `,
    )
    .eq("profile_id", profileId);

  if (condominiumId) {
    query = query.eq("units.towers.condominium_id", condominiumId);
  }

  const { data, error } = await query;

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  const unitIds = [...new Set((data ?? []).map((row) => row.unit_id as string))];
  return serviceOk(unitIds);
}

/** Resident can manage receipt when they requested it or own the unit (any condo). */
export async function profileOwnsReservationForReceipt(input: {
  profileId: string;
  unitId: string;
  requestedBy: string | null;
}): Promise<ServiceResult<boolean>> {
  if (input.requestedBy && input.requestedBy === input.profileId) {
    return serviceOk(true);
  }

  const unitsResult = await listUnitIdsForProfile(input.profileId);
  if (!unitsResult.ok) {
    return serviceError(unitsResult.error);
  }

  return serviceOk(unitsResult.data.includes(input.unitId));
}

export async function createReservation(input: {
  condominiumId: string;
  commonAreaId: string;
  unitId: string;
  startAt: string;
  endAt: string;
  notes: string | null;
  attendeeName?: string | null;
  guestCount?: number | null;
  enforceGuestCount?: boolean;
  requestedBy: string | null;
  bookingContext?: CondominiumContext;
  excludeReservationId?: string;
}): Promise<ServiceResult<ReservationWithDetails>> {
  await purgeEndedClassReservations();
  const areaResult = input.bookingContext
    ? await getBookableCommonAreaById(input.commonAreaId, input.bookingContext)
    : await getCommonAreaById(input.commonAreaId, input.condominiumId);

  if (!areaResult.ok) {
    return serviceError(areaResult.error);
  }

  const area = areaResult.data;
  const notificationCondominiumId = area.condominium_id;
  const granjaCondominiumId = await getGranjaCondominiumId();
  const paymentReceiptRequired = requiresPaymentReceipt({
    requires_payment: area.requires_payment,
    name: area.name,
    areaCondominiumId: area.condominium_id,
    granjaCondominiumId,
  });
  const guestCountRequired =
    requiresGuestCount(area.name) ||
    (input.enforceGuestCount === true && !isSlotBasedArea(area));

  if (guestCountRequired) {
    if (!input.guestCount || input.guestCount < 1) {
      return serviceError("Informe o número de convidados.");
    }

    if (input.guestCount > area.capacity) {
      return serviceError(
        `O número de convidados não pode exceder ${area.capacity} (capacidade do espaço).`,
      );
    }
  } else if (input.guestCount != null && input.guestCount > area.capacity) {
    return serviceError(
      `O número de convidados não pode exceder ${area.capacity} (capacidade do espaço).`,
    );
  }

  const attendeeName = isClassArea(area)
    ? normalizeAttendeeName(input.attendeeName)
    : null;

  if (isClassArea(area) && !attendeeName) {
    return serviceError("Informe o nome de quem vai à aula.");
  }

  const startAt = new Date(input.startAt);
  const endAt = new Date(input.endAt);

  const blockingResult = await listBlockingReservationsForArea(input.commonAreaId);

  if (!blockingResult.ok) {
    return serviceError(blockingResult.error);
  }

  const validation = validateBooking({
    area,
    unitId: input.unitId,
    startAt,
    endAt,
    existingReservations: blockingResult.data,
    attendeeName,
    excludeReservationId: input.excludeReservationId,
  });

  if (!validation.valid) {
    return serviceError(validation.error);
  }

  const status = resolveInitialReservationStatus(area, {
    requiresPaymentReceipt: paymentReceiptRequired,
  });
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("reservations")
    .insert({
      common_area_id: input.commonAreaId,
      unit_id: input.unitId,
      requested_by: input.requestedBy,
      start_at: input.startAt,
      end_at: input.endAt,
      notes: input.notes,
      attendee_name: attendeeName,
      guest_count: guestCountRequired ? input.guestCount : null,
      status,
    })
    .select(RESERVATION_DETAIL_SELECT)
    .single();

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  const reservation = mapReservationDetail(data as ReservationDetailRow);

  await notifyReservationEvent({
    type: "reservation_created",
    reservationId: reservation.id,
    condominiumId: notificationCondominiumId,
  });

  return serviceOk(reservation);
}

export async function rescheduleReservation(input: {
  reservationId: string;
  bookingContext: CondominiumContext;
  startAt: string;
  endAt: string;
  notes: string | null;
  attendeeName?: string | null;
  guestCount?: number | null;
  enforceGuestCount?: boolean;
}): Promise<ServiceResult<ReservationWithDetails>> {
  const current = await getReservationByIdForContext(input.reservationId, input.bookingContext);

  if (!current.ok) {
    return serviceError(current.error);
  }

  if (!canCancelReservation(current.data.status)) {
    return serviceError("Esta reserva não pode ser reagendada.");
  }

  const areaResult = await getBookableCommonAreaById(
    current.data.common_area_id,
    input.bookingContext,
  );

  if (!areaResult.ok) {
    return serviceError(areaResult.error);
  }

  const area = areaResult.data;
  const guestCountRequired =
    requiresGuestCount(area.name) ||
    (input.enforceGuestCount === true && !isSlotBasedArea(area));

  let guestCount = current.data.guest_count;

  if (guestCountRequired) {
    if (!input.guestCount || input.guestCount < 1) {
      return serviceError("Informe o número de convidados.");
    }

    if (input.guestCount > area.capacity) {
      return serviceError(
        `O número de convidados não pode exceder ${area.capacity} (capacidade do espaço).`,
      );
    }

    guestCount = input.guestCount;
  } else if (input.guestCount != null) {
    if (input.guestCount > area.capacity) {
      return serviceError(
        `O número de convidados não pode exceder ${area.capacity} (capacidade do espaço).`,
      );
    }
    guestCount = input.guestCount;
  }

  const attendeeName = isClassArea(area)
    ? normalizeAttendeeName(input.attendeeName ?? current.data.attendee_name)
    : null;

  if (isClassArea(area) && !attendeeName) {
    return serviceError("Informe o nome de quem vai à aula.");
  }

  const startAt = new Date(input.startAt);
  const endAt = new Date(input.endAt);

  const blockingResult = await listBlockingReservationsForArea(current.data.common_area_id);

  if (!blockingResult.ok) {
    return serviceError(blockingResult.error);
  }

  const validation = validateBooking({
    area,
    unitId: current.data.unit_id,
    startAt,
    endAt,
    existingReservations: blockingResult.data,
    attendeeName,
    excludeReservationId: input.reservationId,
  });

  if (!validation.valid) {
    return serviceError(validation.error);
  }

  // Mantém status, comprovante e autorização existentes (ex.: aprovada permanece aprovada).
  // Usa service role: o WITH CHECK do RLS do morador só permite pending/cancelled na linha nova,
  // o que impede reagendar uma reserva já autorizada sem elevar o status indevidamente via política.
  if (!getSupabaseServiceRoleKey()) {
    return serviceError(
      "Não foi possível reagendar a reserva. Configure a chave de serviço do Supabase.",
    );
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("reservations")
    .update({
      start_at: input.startAt,
      end_at: input.endAt,
      notes: input.notes,
      attendee_name: attendeeName,
      guest_count: guestCount,
    })
    .eq("id", input.reservationId)
    .select(RESERVATION_DETAIL_SELECT)
    .single();

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  const reservation = mapReservationDetail(data as ReservationDetailRow);

  await notifyReservationEvent({
    type: "reservation_rescheduled",
    reservationId: reservation.id,
    condominiumId: area.condominium_id,
  });

  return serviceOk(reservation);
}

export async function submitReservationReceipt(input: {
  reservationId: string;
  bookingContext: CondominiumContext;
  receiptUrl: string;
}): Promise<ServiceResult<ReservationWithDetails>> {
  const current = await getReservationByIdForContext(input.reservationId, input.bookingContext);

  if (!current.ok) {
    return serviceError(current.error);
  }

  if (current.data.status !== "awaiting_receipt") {
    return serviceError("Esta reserva não está aguardando recibo.");
  }

  const granjaCondominiumId = await getGranjaCondominiumId();
  const paymentReceiptRequired = requiresPaymentReceipt({
    requires_payment: current.data.common_area.requires_payment,
    name: current.data.common_area.name,
    areaCondominiumId: current.data.common_area.condominium_id,
    granjaCondominiumId,
  });

  if (!paymentReceiptRequired) {
    return serviceError("Este espaço não exige recibo de pagamento.");
  }

  const supabase = await createClient();
  const submittedAt = new Date().toISOString();

  const { data, error } = await supabase
    .from("reservations")
    .update({
      payment_receipt_url: input.receiptUrl,
      payment_receipt_submitted_at: submittedAt,
      status: "pending",
    })
    .eq("id", input.reservationId)
    .select(RESERVATION_DETAIL_SELECT)
    .single();

  if (error) {
    return serviceError(
      mapSupabaseError(error) ||
        "Não foi possível registrar o recibo. Verifique sua permissão e tente novamente.",
    );
  }

  const reservation = mapReservationDetail(data as ReservationDetailRow);

  await notifyReservationEvent({
    type: "reservation_receipt_submitted",
    reservationId: reservation.id,
    condominiumId: current.data.common_area.condominium_id,
  });

  return serviceOk(reservation);
}

async function updateReservationStatus(input: {
  reservationId: string;
  condominiumId: string;
  status: ReservationStatus;
  notificationType: "reservation_approved" | "reservation_rejected" | "reservation_cancelled";
  validate?: (reservation: ReservationWithDetails) => string | null;
  bookingContext?: CondominiumContext;
}): Promise<ServiceResult<ReservationWithDetails>> {
  const context = input.bookingContext ?? {
    condominiumId: input.condominiumId,
    condominiumSlug: "",
  };
  const current = await getReservationByIdForContext(input.reservationId, context);

  if (!current.ok) {
    return serviceError(current.error);
  }

  const areaResult = await getBookableCommonAreaById(current.data.common_area_id, context);
  const notificationCondominiumId = areaResult.ok
    ? areaResult.data.condominium_id
    : input.condominiumId;

  if (input.validate) {
    const validationError = input.validate(current.data);
    if (validationError) {
      return serviceError(validationError);
    }
  }

  const granjaCondominiumId = await getGranjaCondominiumId();
  const paymentReceiptRequired = requiresPaymentReceipt({
    requires_payment: current.data.common_area.requires_payment,
    name: current.data.common_area.name,
    areaCondominiumId: current.data.common_area.condominium_id,
    granjaCondominiumId,
  });

  if (input.status === "approved" && paymentReceiptRequired) {
    if (!current.data.payment_receipt_url) {
      return serviceError(
        "Envie o recibo de pagamento antes da autorização do administrador da Granja.",
      );
    }
  }

  if (input.status === "approved") {
    if (!areaResult.ok) {
      return serviceError(areaResult.error);
    }

    const blockingResult = await listBlockingReservationsForArea(current.data.common_area_id);

    if (!blockingResult.ok) {
      return serviceError(blockingResult.error);
    }

    const validation = validateBooking({
      area: areaResult.data,
      unitId: current.data.unit_id,
      startAt: new Date(current.data.start_at),
      endAt: new Date(current.data.end_at),
      existingReservations: blockingResult.data,
      excludeReservationId: input.reservationId,
    });

    if (!validation.valid) {
      return serviceError(validation.error);
    }
  }

  const supabase = await createClient();

  const { data, error } = await supabase
    .from("reservations")
    .update({ status: input.status })
    .eq("id", input.reservationId)
    .select(RESERVATION_DETAIL_SELECT)
    .single();

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  const reservation = mapReservationDetail(data as ReservationDetailRow);

  await notifyReservationEvent({
    type: input.notificationType,
    reservationId: reservation.id,
    condominiumId: notificationCondominiumId,
  });

  return serviceOk(reservation);
}

export async function approveReservation(
  reservationId: string,
  condominiumId: string,
  bookingContext?: CondominiumContext,
): Promise<ServiceResult<ReservationWithDetails>> {
  return updateReservationStatus({
    reservationId,
    condominiumId,
    bookingContext,
    status: "approved",
    notificationType: "reservation_approved",
    validate: (reservation) =>
      canApproveReservation(reservation.status)
        ? null
        : "Somente reservas pendentes podem ser aprovadas.",
  });
}

export async function rejectReservation(
  reservationId: string,
  condominiumId: string,
  bookingContext?: CondominiumContext,
): Promise<ServiceResult<ReservationWithDetails>> {
  return updateReservationStatus({
    reservationId,
    condominiumId,
    bookingContext,
    status: "rejected",
    notificationType: "reservation_rejected",
    validate: (reservation) =>
      canRejectReservation(reservation.status)
        ? null
        : "Somente reservas pendentes podem ser rejeitadas.",
  });
}

export async function cancelReservation(
  reservationId: string,
  condominiumId: string,
  bookingContext?: CondominiumContext,
  options?: { enforceClassAdvance?: boolean },
): Promise<ServiceResult<ReservationWithDetails>> {
  if (options?.enforceClassAdvance && bookingContext) {
    const current = await getReservationByIdForContext(reservationId, bookingContext);
    if (current.ok && isClassArea(current.data.common_area)) {
      const areaResult = await getBookableCommonAreaById(
        current.data.common_area_id,
        bookingContext,
      );
      if (areaResult.ok) {
        const stillOpen = isClassSlotStillBookable({
          startAt: new Date(current.data.start_at),
        });
        if (!stillOpen) {
          return serviceError("Não é possível cancelar depois que a aula começou.");
        }
      }
    }
  }

  return updateReservationStatus({
    reservationId,
    condominiumId,
    bookingContext,
    status: "cancelled",
    notificationType: "reservation_cancelled",
    validate: (reservation) =>
      canCancelReservation(reservation.status)
        ? null
        : "Esta reserva não pode ser cancelada.",
  });
}

export async function collectReservationHandover(input: {
  reservationId: string;
  bookingContext: CondominiumContext;
  residentProfileId: string;
  signatureData: string;
  collectedByProfileId: string;
}): Promise<ServiceResult<ReservationWithDetails>> {
  const current = await getReservationByIdForContext(input.reservationId, input.bookingContext);

  if (!current.ok) {
    return serviceError(current.error);
  }

  if (current.data.status !== "approved") {
    return serviceError("O aceite só pode ser coletado em reservas aprovadas.");
  }

  if (current.data.handover_signed_at) {
    return serviceError("Esta reserva já possui aceite registrado.");
  }

  const admin = createAdminClient();
  const { data: residents, error: residentsError } = await admin
    .from("residents")
    .select("profile_id")
    .eq("unit_id", current.data.unit_id)
    .eq("profile_id", input.residentProfileId)
    .limit(1);

  if (residentsError) {
    return serviceError(mapSupabaseError(residentsError));
  }

  const isRequester = current.data.requested_by === input.residentProfileId;
  const belongsToUnit = (residents?.length ?? 0) > 0;

  if (!isRequester && !belongsToUnit) {
    return serviceError("O morador selecionado não pertence à unidade desta reserva.");
  }

  const signedAt = new Date().toISOString();
  const { data, error } = await admin
    .from("reservations")
    .update({
      handover_signature_data: input.signatureData,
      handover_signed_at: signedAt,
      handover_signed_by: input.residentProfileId,
      handover_collected_by: input.collectedByProfileId,
    })
    .eq("id", input.reservationId)
    .select(RESERVATION_DETAIL_SELECT)
    .single();

  if (error) {
    return serviceError(mapSupabaseError(error));
  }

  return serviceOk(mapReservationDetail(data as ReservationDetailRow));
}
