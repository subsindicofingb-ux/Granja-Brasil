import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCondoAccess } from "@/lib/auth/access";
import { isGeneralCondominium } from "@/lib/condominiums/display";
import { getGranjaCondominiumId } from "@/lib/condominiums/granja-shared-areas";
import { getGranjaCondoSlug, ROLES } from "@/lib/constants";
import { toProtectedUploadSrc } from "@/lib/storage/condo-upload-path";
import {
  requiresPaymentReceipt,
} from "@/lib/reservations/area-rules";
import {
  canShowReservationHandoverCollection,
  RESERVATION_HANDOVER_ACCEPTANCE_TEXT,
} from "@/lib/reservations/handover";
import { canViewClassAttendance } from "@/lib/reservations/create-permission";
import { isClassArea } from "@/lib/reservations/class-booking";
import { isSlotBasedArea } from "@/lib/reservations/slot-booking";
import {
  canCancelReservation,
  canApproveReservation,
  canRejectReservation,
} from "@/lib/reservations/validate-booking";
import {
  getReservationByIdForContext,
  listClassAttendance,
  profileOwnsReservationForReceipt,
} from "@/lib/services/reservations";
import { listResidentsByCondominium } from "@/lib/services/residents";
import { formatUnitWithTower } from "@/lib/residents/labels";
import { ErrorAlert } from "@/components/shared/feedback";
import { PageHeader } from "@/components/shared/page-shell";
import { ReservationActions } from "@/components/reservations/reservation-actions";
import { ReservationHandoverSignature } from "@/components/reservations/reservation-handover-signature";
import { ReservationReceiptUpload } from "@/components/reservations/reservation-receipt-upload";
import { ReservationStatusBadge } from "@/components/reservations/reservation-status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ClassAttendanceToggle } from "@/components/reservations/class-attendance-toggle";
import { getLocalDateKey, getLocalTimeString } from "@/lib/reservations/timezone";
import { formatDateTime } from "@/lib/utils";
import { createAdminClient } from "@/lib/supabase/admin";

interface ReservationDetailPageProps {
  params: Promise<{ condoSlug: string; reservationId: string }>;
}

async function getProfileName(profileId: string | null): Promise<string | null> {
  if (!profileId) return null;

  const admin = createAdminClient();
  const { data } = await admin.from("profiles").select("full_name").eq("id", profileId).maybeSingle();
  return data?.full_name ?? null;
}

function canAuthorizeGranjaArea(input: {
  condoSlug: string;
  role: string;
}): boolean {
  if (isGeneralCondominium(input.condoSlug) || input.condoSlug === getGranjaCondoSlug()) {
    return true;
  }

  return input.role === ROLES.SUPER_ADMIN || input.role === ROLES.ADMIN;
}

export default async function ReservationDetailPage({ params }: ReservationDetailPageProps) {
  const { condoSlug, reservationId } = await params;
  const access = await requireCondoAccess(condoSlug);
  const result = await getReservationByIdForContext(reservationId, {
    condominiumId: access.condominium.id,
    condominiumSlug: access.condominium.slug,
  });

  if (!result.ok) {
    if (result.error.includes("não encontrada")) {
      notFound();
    }
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <ErrorAlert message={result.error} />
        <Button variant="outline" size="lg" asChild>
          <Link href={`/app/${condoSlug}/reservations`}>Voltar</Link>
        </Button>
      </div>
    );
  }

  const reservation = result.data;
  const isResidentRole = access.role === ROLES.RESIDENT;
  const isStaff = !isResidentRole && access.permissions.canApproveReservations;
  const canBookForCondo = access.permissions.canBookReservationsForCondo;
  const granjaCondominiumId = await getGranjaCondominiumId();
  const paymentReceiptRequired = requiresPaymentReceipt({
    requires_payment: reservation.common_area.requires_payment,
    name: reservation.common_area.name,
    areaCondominiumId: reservation.common_area.condominium_id,
    granjaCondominiumId,
  });
  const isGranjaArea =
    Boolean(granjaCondominiumId) &&
    reservation.common_area.condominium_id === granjaCondominiumId;

  if (
    isGranjaArea &&
    !isResidentRole &&
    !canAuthorizeGranjaArea({ condoSlug, role: access.role })
  ) {
    notFound();
  }

  let canCancel = isStaff || canBookForCondo;
  let canUploadReceipt = false;
  let ownsReservation = false;

  if (isStaff || canBookForCondo) {
    canUploadReceipt =
      reservation.status === "awaiting_receipt" && paymentReceiptRequired;
  } else if (access.permissions.canManageReservations) {
    const ownership = await profileOwnsReservationForReceipt({
      profileId: access.profile.id,
      unitId: reservation.unit_id,
      requestedBy: reservation.requested_by,
    });
    ownsReservation = ownership.ok && ownership.data;

    canCancel = ownsReservation && canCancelReservation(reservation.status);
    canUploadReceipt =
      ownsReservation &&
      reservation.status === "awaiting_receipt" &&
      paymentReceiptRequired;
  }

  const canApproveAsStaff =
    isStaff &&
    canApproveReservation(reservation.status) &&
    (!isGranjaArea || canAuthorizeGranjaArea({ condoSlug, role: access.role })) &&
    (!paymentReceiptRequired || Boolean(reservation.payment_receipt_url));

  const canRejectAsStaff =
    isStaff &&
    canRejectReservation(reservation.status) &&
    (!isGranjaArea || canAuthorizeGranjaArea({ condoSlug, role: access.role }));

  const canReschedule =
    canCancelReservation(reservation.status) &&
    (isStaff || canBookForCondo || ownsReservation);

  const isEventReservation =
    !isSlotBasedArea(reservation.common_area) && !isClassArea(reservation.common_area);
  const classReservation = isClassArea(reservation.common_area);
  const canCheckAttendance = canViewClassAttendance(access);
  const classDateKey = classReservation
    ? getLocalDateKey(new Date(reservation.start_at))
    : null;
  const attendanceResult = classReservation
    ? await listClassAttendance({
        commonAreaId: reservation.common_area_id,
        startAt: reservation.start_at,
      })
    : null;
  const attendance = attendanceResult?.ok ? attendanceResult.data : [];
  const classCapacity = reservation.common_area.capacity ?? 13;

  const canCollectHandover = canShowReservationHandoverCollection(
    reservation.status,
    access,
    reservation.common_area,
  );

  const residentsResult = await listResidentsByCondominium({
    condominiumId: access.condominium.id,
    unitId: reservation.unit_id,
  });

  const signerMap = new Map<string, string>();

  if (reservation.requester) {
    signerMap.set(reservation.requester.id, reservation.requester.full_name);
  }

  if (residentsResult.ok) {
    for (const resident of residentsResult.data) {
      if (resident.profile_id) {
        signerMap.set(resident.profile_id, resident.full_name);
      }
    }
  }

  const handoverSigners = [...signerMap.entries()].map(([id, full_name]) => ({
    id,
    full_name,
  }));

  const [signedByName, collectedByName] = await Promise.all([
    getProfileName(reservation.handover_signed_by),
    getProfileName(reservation.handover_collected_by),
  ]);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title="Detalhes da reserva"
        description={reservation.common_area.name}
        action={<ReservationStatusBadge status={reservation.status} />}
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Informações</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
            <span className="text-muted-foreground">Espaço</span>
            <span className="font-medium">{reservation.common_area.name}</span>
          </div>
          <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
            <span className="text-muted-foreground">Unidade</span>
            <span className="font-medium">{formatUnitWithTower(reservation.unit)}</span>
          </div>
          {classReservation && (
            <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
              <span className="text-muted-foreground">Nome da reserva</span>
              <span className="font-medium">{reservation.attendee_name ?? "—"}</span>
            </div>
          )}
          <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
            <span className="text-muted-foreground">Data</span>
            <span className="font-medium">{formatDateTime(reservation.start_at).split(",")[0]}</span>
          </div>
          <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
            <span className="text-muted-foreground">Horário</span>
            <span className="font-medium">
              {classReservation || isSlotBasedArea(reservation.common_area)
                ? `${getLocalTimeString(new Date(reservation.start_at))} – ${getLocalTimeString(new Date(reservation.end_at))}`
                : `${reservation.common_area.operating_hours.start} – ${reservation.common_area.operating_hours.end}`}
            </span>
          </div>
          {classReservation && (
            <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
              <span className="text-muted-foreground">Vagas da aula</span>
              <span className="font-medium">
                {attendance.length}/{classCapacity} confirmadas
              </span>
            </div>
          )}
          {reservation.guest_count != null && (
            <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
              <span className="text-muted-foreground">Convidados</span>
              <span className="font-medium">{reservation.guest_count}</span>
            </div>
          )}
          {reservation.requester && (
            <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
              <span className="text-muted-foreground">Solicitante</span>
              <span className="font-medium">{reservation.requester.full_name}</span>
            </div>
          )}
          {isEventReservation && (
            <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
              <span className="text-muted-foreground">Breve relato da festa</span>
              <span className="font-medium sm:text-right">{reservation.notes ?? "—"}</span>
            </div>
          )}
          {reservation.common_area.description && (
            <div className="space-y-1">
              <span className="text-muted-foreground">Regras do espaço</span>
              <p className="rounded-md border bg-muted/30 px-3 py-2 whitespace-pre-wrap">
                {reservation.common_area.description}
              </p>
            </div>
          )}
          {reservation.payment_receipt_url && (
            <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
              <span className="text-muted-foreground">Comprovante</span>
              <a
                href={toProtectedUploadSrc(reservation.payment_receipt_url)}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-primary hover:underline"
              >
                Ver comprovante
              </a>
            </div>
          )}
          {reservation.status === "awaiting_receipt" && paymentReceiptRequired && (
            <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-base text-blue-900">
              Pré-cadastro realizado. Envie o comprovante de pagamento para que o administrador da
              Granja possa autorizar o uso da churrasqueira.
            </p>
          )}
          {reservation.status === "pending" && paymentReceiptRequired && (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-base text-amber-800">
              Comprovante recebido. Aguardando autorização do administrador da Granja.
            </p>
          )}
          {reservation.common_area.requires_approval &&
            reservation.status === "pending" &&
            !paymentReceiptRequired && (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-base text-amber-800">
              Esta reserva aguarda aprovação do síndico ou administrador.
            </p>
          )}
        </CardContent>
      </Card>

      {classReservation && canCheckAttendance && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Lista de presença</CardTitle>
            <CardDescription>
              {attendance.length} de {classCapacity} vagas confirmadas nesta aula.
              {classDateKey ? (
                <>
                  {" "}
                  <Link
                    href={`/app/${condoSlug}/reservations?view=presenca&area=${reservation.common_area_id}&date=${classDateKey}`}
                    className="text-primary hover:underline"
                  >
                    Ver todas as aulas do dia
                  </Link>
                </>
              ) : null}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {attendance.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nenhuma reserva confirmada nesta aula.
              </p>
            ) : (
              <ul className="divide-y text-sm">
                {attendance.map((attendee) => (
                  <li
                    key={attendee.id}
                    className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="font-medium">{attendee.attendee_name ?? "Sem nome"}</p>
                      <p className="text-muted-foreground">
                        {formatUnitWithTower(attendee.unit)}
                      </p>
                    </div>
                    <ClassAttendanceToggle
                      condoSlug={condoSlug}
                      reservationId={attendee.id}
                      attended={Boolean(attendee.attended_at)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {isEventReservation && reservation.handover_signed_at && reservation.handover_signature_data && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Aceite do morador</CardTitle>
            <CardDescription>{RESERVATION_HANDOVER_ACCEPTANCE_TEXT}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
              <span className="text-muted-foreground">Assinado por</span>
              <span className="font-medium">{signedByName ?? "—"}</span>
            </div>
            <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
              <span className="text-muted-foreground">Coletado por</span>
              <span className="font-medium">{collectedByName ?? "—"}</span>
            </div>
            <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
              <span className="text-muted-foreground">Data do aceite</span>
              <span className="font-medium">{formatDateTime(reservation.handover_signed_at)}</span>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={reservation.handover_signature_data}
              alt="Assinatura do morador"
              className="max-h-40 rounded-md border bg-white"
            />
          </CardContent>
        </Card>
      )}

      {canCollectHandover && !reservation.handover_signed_at && handoverSigners.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Coletar aceite do morador</CardTitle>
            <CardDescription>
              Registre a assinatura do morador antes do início da festa.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ReservationHandoverSignature
              condoSlug={condoSlug}
              reservationId={reservation.id}
              signers={handoverSigners}
              defaultSignerId={reservation.requested_by}
            />
          </CardContent>
        </Card>
      )}

      {canCollectHandover && !reservation.handover_signed_at && handoverSigners.length === 0 && (
        <Card>
          <CardContent className="py-6 text-sm text-muted-foreground">
            Não há morador com login vinculado à unidade para registrar o aceite. Vincule o
            morador em Moradores antes do evento.
          </CardContent>
        </Card>
      )}

      {canUploadReceipt && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Enviar comprovante de pagamento</CardTitle>
            <CardDescription>
              Anexe a foto ou o PDF do PIX. Depois disso a Granja poderá autorizar a reserva.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ReservationReceiptUpload condoSlug={condoSlug} reservationId={reservation.id} />
          </CardContent>
        </Card>
      )}

      <ReservationActions
        condoSlug={condoSlug}
        reservation={reservation}
        canApprove={canApproveAsStaff}
        canReject={canRejectAsStaff}
        canCancel={canCancel}
        canReschedule={canReschedule}
      />
    </div>
  );
}
