"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCondoAccess, requireCondoPermission } from "@/lib/auth/access";
import type { AuthActionState } from "@/lib/auth/types";
import type { CondominiumContext } from "@/lib/condominiums/granja-shared-areas";
import {
  approveReservation,
  cancelReservation,
  collectReservationHandover,
  createReservation,
  getReservationByIdForContext,
  listUnitIdsForProfile,
  profileOwnsReservationForReceipt,
  rejectReservation,
  rescheduleReservation,
  setClassAttendance,
  submitReservationReceipt,
} from "@/lib/services/reservations";
import { getBookableCommonAreaById } from "@/lib/services/common-areas";
import { canCollectReservationHandover } from "@/lib/reservations/handover";
import {
  canCreateReservations,
  canViewClassAttendance,
} from "@/lib/reservations/create-permission";
import { localDateTimeToIso, parseTimeToMinutes } from "@/lib/reservations/timezone";
import { isSlotBasedArea } from "@/lib/reservations/slot-booking";
import { canCancelReservation } from "@/lib/reservations/validate-booking";
import { uploadCondoImage } from "@/lib/storage/upload-image";
import { parseReservationFormData, reservationHandoverSchema } from "@/lib/validations/reservation.schema";
import { isCommercialCondominium } from "@/lib/condominiums/commercial";
import { getGranjaCondoSlug, ROLES } from "@/lib/constants";
import { isGeneralCondominium } from "@/lib/condominiums/display";
import { getGranjaCondominiumId } from "@/lib/condominiums/granja-shared-areas";
import { requiresPaymentReceipt } from "@/lib/reservations/area-rules";

function toBookingContext(input: { id: string; slug: string }): CondominiumContext {
  return {
    condominiumId: input.id,
    condominiumSlug: input.slug,
  };
}

function canAuthorizeGranjaArea(condoSlug: string, role: string): boolean {
  if (isGeneralCondominium(condoSlug) || condoSlug === getGranjaCondoSlug()) {
    return true;
  }
  return role === ROLES.SUPER_ADMIN || role === ROLES.ADMIN;
}

function revalidateReservationPaths(condoSlug: string, reservationId?: string) {
  revalidatePath(`/app/${condoSlug}/reservations`);
  if (reservationId) {
    revalidatePath(`/app/${condoSlug}/reservations/${reservationId}`);
  }
}

async function assertCanBookForUnit(
  condoSlug: string,
  unitId: string,
  isStaff: boolean,
  profileId: string,
  condominiumId: string,
): Promise<AuthActionState | null> {
  if (isStaff) {
    return null;
  }

  const unitsResult = await listUnitIdsForProfile(profileId, condominiumId);

  if (!unitsResult.ok) {
    return { error: unitsResult.error };
  }

  if (!unitsResult.data.includes(unitId)) {
    return { error: "Você só pode reservar para suas unidades." };
  }

  return null;
}

export async function createReservationAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const access = await requireCondoAccess(condoSlug);

  if (isCommercialCondominium(access.condominium)) {
    return { error: "Espaço comercial não reserva áreas comuns da Granja." };
  }

  if (!canCreateReservations(access)) {
    return { error: "Sem permissão para criar reservas." };
  }

  const parsed = parseReservationFormData(formData);

  if (!("success" in parsed) || !parsed.success) {
    if ("error" in parsed) {
      return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
    }

    return { error: "Dados inválidos." };
  }

  const isStaff =
    access.permissions.canApproveReservations ||
    access.permissions.canBookReservationsForCondo;
  const isResidentForm = String(formData.get("form_mode") ?? "staff") === "resident";
  const bookingContext = toBookingContext(access.condominium);

  let startAt: string;
  let endAt: string;
  let unitId: string;
  let commonAreaId: string;
  let notes: string | null;
  let attendeeName: string | null;
  let guestCount: number | null | undefined;

  if ("reservation_date" in parsed.data) {
    unitId = parsed.data.unit_id;
    commonAreaId = parsed.data.common_area_id;
    notes = parsed.data.notes;
    attendeeName = parsed.data.attendee_name;
    guestCount = parsed.data.guest_count;

    const areaResult = await getBookableCommonAreaById(commonAreaId, bookingContext);

    if (!areaResult.ok) {
      return { error: areaResult.error };
    }

    if (isSlotBasedArea(areaResult.data)) {
      if (!parsed.data.reservation_start_time || !parsed.data.reservation_duration_minutes) {
        return { error: "Selecione o horário e a duração da reserva." };
      }

      const startMinutes = parseTimeToMinutes(parsed.data.reservation_start_time);
      const endMinutes = startMinutes + parsed.data.reservation_duration_minutes;
      const endHours = Math.floor(endMinutes / 60);
      const endMins = endMinutes % 60;
      const endTime = `${String(endHours).padStart(2, "0")}:${String(endMins).padStart(2, "0")}`;

      startAt = localDateTimeToIso(
        parsed.data.reservation_date,
        parsed.data.reservation_start_time,
      );
      endAt = localDateTimeToIso(parsed.data.reservation_date, endTime);
    } else {
      startAt = localDateTimeToIso(
        parsed.data.reservation_date,
        areaResult.data.operating_hours.start,
      );
      endAt = localDateTimeToIso(parsed.data.reservation_date, areaResult.data.operating_hours.end);
    }
  } else {
    unitId = parsed.data.unit_id;
    commonAreaId = parsed.data.common_area_id;
    startAt = parsed.data.start_at;
    endAt = parsed.data.end_at;
    notes = parsed.data.notes;
    attendeeName = parsed.data.attendee_name;
    guestCount = parsed.data.guest_count;
  }

  const bookedArea = await getBookableCommonAreaById(commonAreaId, bookingContext);

  if (!bookedArea.ok) {
    return { error: bookedArea.error };
  }

  if (
    bookedArea.data.condominium_id !== access.condominium.id &&
    !(isResidentForm || access.role === ROLES.RESIDENT) &&
    !canAuthorizeGranjaArea(condoSlug, access.role)
  ) {
    return {
      error:
        "Espaços da Granja não são da torre. A torre não vê nem administra esses espaços; a reserva do morador é autorizada na Granja Brasil.",
    };
  }

  const unitCheck = await assertCanBookForUnit(
    condoSlug,
    unitId,
    isStaff && !isResidentForm,
    access.profile.id,
    access.condominium.id,
  );

  if (unitCheck?.error) {
    return unitCheck;
  }

  const rescheduleFromId = String(formData.get("reschedule_from") ?? "").trim();

  if (rescheduleFromId) {
    const current = await getReservationByIdForContext(rescheduleFromId, bookingContext);

    if (!current.ok) {
      return { error: current.error };
    }

    if (!canCancelReservation(current.data.status)) {
      return { error: "Esta reserva não pode ser reagendada." };
    }

    if (!(isStaff && !isResidentForm)) {
      const ownership = await profileOwnsReservationForReceipt({
        profileId: access.profile.id,
        unitId: current.data.unit_id,
        requestedBy: current.data.requested_by,
      });

      if (!ownership.ok || !ownership.data) {
        return { error: "Você só pode reagendar as suas reservas." };
      }
    }

    if (commonAreaId !== current.data.common_area_id || unitId !== current.data.unit_id) {
      return {
        error: "No reagendamento, mantenha o mesmo espaço e a mesma unidade.",
      };
    }

    const result = await rescheduleReservation({
      reservationId: rescheduleFromId,
      bookingContext,
      startAt,
      endAt,
      notes,
      attendeeName,
      guestCount,
      enforceGuestCount: isResidentForm,
    });

    if (!result.ok) {
      return { error: result.error };
    }

    revalidateReservationPaths(condoSlug, result.data.id);
    redirect(`/app/${condoSlug}/reservations/${result.data.id}`);
  }

  const result = await createReservation({
    condominiumId: access.condominium.id,
    commonAreaId,
    unitId,
    startAt,
    endAt,
    notes,
    attendeeName,
    guestCount,
    enforceGuestCount: isResidentForm,
    requestedBy: access.profile.id,
    bookingContext,
  });

  if (!result.ok) {
    return { error: result.error };
  }

  revalidateReservationPaths(condoSlug, result.data.id);
  redirect(`/app/${condoSlug}/reservations/${result.data.id}`);
}

export async function approveReservationAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const reservationId = String(formData.get("reservation_id") ?? "");

  const access = await requireCondoPermission(
    condoSlug,
    (ctx) => ctx.role !== ROLES.RESIDENT && ctx.permissions.canApproveReservations,
    { redirectTo: `/app/${condoSlug}/reservations/${reservationId}` },
  );

  const bookingContext = toBookingContext(access.condominium);
  const current = await getReservationByIdForContext(reservationId, bookingContext);
  if (!current.ok) {
    return { error: current.error };
  }

  const granjaCondominiumId = await getGranjaCondominiumId();
  const isGranjaArea =
    Boolean(granjaCondominiumId) &&
    current.data.common_area.condominium_id === granjaCondominiumId;

  if (isGranjaArea && !canAuthorizeGranjaArea(condoSlug, access.role)) {
    return {
      error:
        "Áreas da Granja só podem ser autorizadas no condomínio geral (Granja Brasil) ou por administrador.",
    };
  }

  const paymentReceiptRequired = requiresPaymentReceipt({
    requires_payment: current.data.common_area.requires_payment,
    name: current.data.common_area.name,
    areaCondominiumId: current.data.common_area.condominium_id,
    granjaCondominiumId,
  });

  if (paymentReceiptRequired && !current.data.payment_receipt_url) {
    return {
      error: "Aguarde o envio do comprovante de pagamento antes de autorizar.",
    };
  }

  const result = await approveReservation(
    reservationId,
    access.condominium.id,
    bookingContext,
  );

  if (!result.ok) {
    return { error: result.error };
  }

  revalidateReservationPaths(condoSlug, reservationId);
  return { success: "Reserva autorizada com sucesso." };
}

export async function rejectReservationAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const reservationId = String(formData.get("reservation_id") ?? "");

  const access = await requireCondoPermission(
    condoSlug,
    (ctx) => ctx.role !== ROLES.RESIDENT && ctx.permissions.canApproveReservations,
    { redirectTo: `/app/${condoSlug}/reservations/${reservationId}` },
  );

  const bookingContext = toBookingContext(access.condominium);
  const current = await getReservationByIdForContext(reservationId, bookingContext);
  if (!current.ok) {
    return { error: current.error };
  }

  const granjaCondominiumId = await getGranjaCondominiumId();
  const isGranjaArea =
    Boolean(granjaCondominiumId) &&
    current.data.common_area.condominium_id === granjaCondominiumId;

  if (isGranjaArea && !canAuthorizeGranjaArea(condoSlug, access.role)) {
    return {
      error:
        "Áreas da Granja só podem ser rejeitadas no condomínio geral (Granja Brasil) ou por administrador.",
    };
  }

  const result = await rejectReservation(
    reservationId,
    access.condominium.id,
    bookingContext,
  );

  if (!result.ok) {
    return { error: result.error };
  }

  revalidateReservationPaths(condoSlug, reservationId);
  return { success: "Reserva rejeitada." };
}

export async function cancelReservationAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const reservationId = String(formData.get("reservation_id") ?? "");

  const access = await requireCondoAccess(condoSlug);
  const isStaff =
    access.permissions.canApproveReservations ||
    access.permissions.canBookReservationsForCondo;

  if (!isStaff && !access.permissions.canManageReservations) {
    redirect(`/app/${condoSlug}/reservations/${reservationId}`);
  }

  const bookingContext = toBookingContext(access.condominium);
  const current = await getReservationByIdForContext(reservationId, bookingContext);
  if (!current.ok) {
    return { error: current.error };
  }

  if (!isStaff) {
    const ownership = await profileOwnsReservationForReceipt({
      profileId: access.profile.id,
      unitId: current.data.unit_id,
      requestedBy: current.data.requested_by,
    });

    if (!ownership.ok) {
      return { error: ownership.error };
    }

    if (!ownership.data) {
      return { error: "Você só pode cancelar reservas das suas unidades." };
    }
  }

  const result = await cancelReservation(
    reservationId,
    access.condominium.id,
    bookingContext,
    { enforceClassAdvance: !isStaff },
  );

  if (!result.ok) {
    return { error: result.error };
  }

  revalidateReservationPaths(condoSlug, reservationId);
  return { success: "Reserva cancelada." };
}

export async function submitReservationReceiptAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const reservationId = String(formData.get("reservation_id") ?? "");
  const receipt = formData.get("receipt");

  const access = await requireCondoAccess(condoSlug);

  if (!access.permissions.canManageReservations) {
    return { error: "Sem permissão para enviar recibo." };
  }

  const current = await getReservationByIdForContext(
    reservationId,
    toBookingContext(access.condominium),
  );

  if (!current.ok) {
    return { error: current.error };
  }

  if (current.data.status !== "awaiting_receipt") {
    return { error: "Esta reserva não está aguardando recibo." };
  }

  const isStaff =
    access.permissions.canApproveReservations ||
    access.permissions.canBookReservationsForCondo;

  if (!isStaff) {
    const ownership = await profileOwnsReservationForReceipt({
      profileId: access.profile.id,
      unitId: current.data.unit_id,
      requestedBy: current.data.requested_by,
    });

    if (!ownership.ok) {
      return { error: ownership.error };
    }

    if (!ownership.data) {
      return { error: "Você só pode enviar recibo das suas reservas." };
    }
  }

  const uploadResult = await uploadCondoImage({
    condominiumId: current.data.common_area.condominium_id,
    folder: "reservations",
    file: receipt instanceof File ? receipt : null,
  });

  if (!uploadResult.ok) {
    return { error: uploadResult.error };
  }

  if (!uploadResult.data) {
    return { error: "Selecione o arquivo do recibo." };
  }

  const result = await submitReservationReceipt({
    reservationId,
    bookingContext: toBookingContext(access.condominium),
    receiptUrl: uploadResult.data,
  });

  if (!result.ok) {
    return { error: result.error };
  }

  revalidateReservationPaths(condoSlug, reservationId);
  return {
    success:
      "Comprovante enviado com sucesso. Aguarde a autorização do administrador da Granja.",
  };
}

export async function collectReservationHandoverAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const access = await requireCondoAccess(condoSlug);

  if (!canCollectReservationHandover(access)) {
    return { error: "Sem permissão para coletar aceite do morador." };
  }

  const parsed = reservationHandoverSchema.safeParse({
    reservation_id: formData.get("reservation_id"),
    resident_profile_id: formData.get("resident_profile_id"),
    signature_data: formData.get("signature_data"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }

  const result = await collectReservationHandover({
    reservationId: parsed.data.reservation_id,
    bookingContext: toBookingContext(access.condominium),
    residentProfileId: parsed.data.resident_profile_id,
    signatureData: parsed.data.signature_data,
    collectedByProfileId: access.profile.id,
  });

  if (!result.ok) {
    return { error: result.error };
  }

  revalidateReservationPaths(condoSlug, parsed.data.reservation_id);
  return { success: "Aceite do morador registrado com sucesso." };
}

export async function setClassAttendanceAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const reservationId = String(formData.get("reservation_id") ?? "");
  const attended = String(formData.get("attended") ?? "") === "true";

  const access = await requireCondoAccess(condoSlug);

  if (isCommercialCondominium(access.condominium)) {
    return { error: "Espaço comercial não acompanha presença das aulas." };
  }

  if (!canViewClassAttendance(access)) {
    return { error: "Sem permissão para conferir a lista de presença." };
  }

  const result = await setClassAttendance({
    reservationId,
    bookingContext: toBookingContext(access.condominium),
    attended,
    markedBy: access.profile.id,
  });

  if (!result.ok) {
    return { error: result.error };
  }

  revalidateReservationPaths(condoSlug, reservationId);
  return {
    success: attended ? "Presença confirmada." : "Presença desmarcada.",
  };
}
