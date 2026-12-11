import { Suspense } from "react";
import { requireCondoAccess } from "@/lib/auth/access";
import { isSuperAdmin } from "@/lib/auth/session";
import {
  getAssignableMemberRoles,
  getMemberRoleLabel,
  isGranjaOnlyMemberRole,
} from "@/lib/auth/member-roles";
import { canCreateInCategory, canManageInCategory, canViewInCategory } from "@/lib/auth/permission-matrix";
import { getUnitListFilterForAccess, unitFilterToQueryOptions } from "@/lib/auth/unit-scope";
import { getOccupantSinceByUnit } from "@/lib/occupancy/since";
import { isCommercialCondominium } from "@/lib/condominiums/commercial";
import { formatCondominiumDisplayName, isGeneralCondominium } from "@/lib/condominiums/display";
import { buildAnnouncementViewContext } from "@/lib/announcements/context-visibility";
import { getDashboardData, getGeneralCondominiumOverviewMetrics } from "@/lib/services/dashboard";
import { getGranjaChildCondominiumIds } from "@/lib/condominiums/granja-scope";
import { loadNotificationAudience } from "@/lib/notifications/audience";
import { countNotificationDashboardAlerts } from "@/lib/services/notifications";
import { countVehicles, listVehiclesByCondominium } from "@/lib/services/vehicles";
import { ROLES, VEHICLE_STATUS } from "@/lib/constants";
import {
  listAllPendingRegistrationRequests,
  listPublicCondominiums,
  listRecentSignupsWithoutRequest,
  listRegistrationRequestsForCondominiums,
  type OrphanSignupAccount,
  type PublicCondominiumOption,
} from "@/lib/services/registration-requests";
import { getRegistrationScopeCondominiumIds } from "@/lib/registrations/scope";
import {
  ResidentDashboard,
  type ResidentVehicleRequest,
} from "@/components/dashboard/resident-dashboard";
import { DoormanDashboard } from "@/components/dashboard/doorman-dashboard";
import { StaffDashboard } from "@/components/dashboard/staff-dashboard";
import type { CorrespondenceNotice } from "@/lib/correspondence/types";
import { countPendingCorrespondenceNotices, listPendingCorrespondenceForProfile } from "@/lib/services/correspondence";
import { countPendingVisitorAuthorizations } from "@/lib/services/visitor-authorizations";
import { resolveDoormanOperationalPanel, getOperationalCondominiumIds } from "@/lib/condominiums/doorman-panel";
import { listWaterMeterCondominiumPanels } from "@/lib/services/water-meters";
import {
  EMPTY_WATER_METER_SUMMARY,
  type WaterMeterCondominiumPanel,
} from "@/lib/water-meters/types";
import { DashboardSkeleton } from "@/components/dashboard/dashboard-skeleton";
import { ErrorAlert } from "@/components/shared/feedback";
import { PageHeader } from "@/components/shared/page-shell";

interface DashboardPageProps {
  params: Promise<{ condoSlug: string }>;
}

function DashboardContentSkeleton() {
  return <DashboardSkeleton />;
}

async function loadWaterMeterPanels(
  condominiums: Array<{ id: string; name: string; slug: string }>,
): Promise<WaterMeterCondominiumPanel[]> {
  const sources = condominiums.map((condominium) => ({
    id: condominium.id,
    name: formatCondominiumDisplayName(condominium.name, condominium.slug),
    slug: condominium.slug,
  }));
  const result = await listWaterMeterCondominiumPanels(sources, { serviceRole: true });

  if (result.ok) {
    return result.data;
  }

  return sources.map((condominium) => ({
    condominiumId: condominium.id,
    condominiumName: condominium.name,
    condominiumSlug: condominium.slug,
    summary: EMPTY_WATER_METER_SUMMARY,
  }));
}

async function DashboardHeader({ condoSlug }: { condoSlug: string }) {
  const access = await requireCondoAccess(condoSlug);

  if (access.role === ROLES.RESIDENT) {
    return (
      <PageHeader
        title="Início"
        description={`Seu painel no ${access.condominium.name}`}
      />
    );
  }

  if (access.role === ROLES.DOORMAN && !isGeneralCondominium(condoSlug)) {
    const panelResult = await resolveDoormanOperationalPanel(condoSlug);
    const blockLabel =
      panelResult.ok && panelResult.data.mode === "block"
        ? panelResult.data.panel.block.label
        : null;

    return (
      <PageHeader
        title="Portaria"
        description={`Operações diárias · ${blockLabel ?? access.condominium.name}`}
      />
    );
  }

  if (access.role === ROLES.DOORMAN && isGeneralCondominium(condoSlug)) {
    return (
      <PageHeader
        title="Portaria Granja"
        description="Correspondências e operações nos condomínios filhos"
      />
    );
  }

  return (
    <PageHeader
      title={isGeneralCondominium(condoSlug) ? "Painel Granja" : "Painel"}
      description={`Gestão · ${access.permissions.label}`}
    />
  );
}

async function DashboardContent({ condoSlug }: { condoSlug: string }) {
  const access = await requireCondoAccess(condoSlug);
  const base = `/app/${condoSlug}`;
  const unitFilter = await getUnitListFilterForAccess(access);
  const scope =
    access.permissions.canManageStructure ||
    (isGeneralCondominium(condoSlug) && canViewInCategory(access, "structure"))
      ? null
      : unitFilter;
  const isGeneralCondoDashboard = isGeneralCondominium(condoSlug);
  const isCommercialCondo = isCommercialCondominium(access.condominium);
  const viewerIsSuperAdmin =
    access.role === ROLES.SUPER_ADMIN || (await isSuperAdmin());
  const isGranjaAdministrationDashboard =
    isGeneralCondoDashboard &&
    (viewerIsSuperAdmin || access.role === ROLES.ADMIN);
  const isGlobalRegistrationView = isGranjaAdministrationDashboard;
  const scopedOverviewCondominiumIdsResult =
    isGeneralCondoDashboard && !isGranjaAdministrationDashboard
      ? await getGranjaChildCondominiumIds()
      : null;
  const scopedOverviewCondominiumIds = scopedOverviewCondominiumIdsResult?.ok
    ? scopedOverviewCondominiumIdsResult.data
    : [];

  const [result, generalOverviewResult] = await Promise.all([
    getDashboardData(
      access.condominium.id,
      scope,
      {
        ...buildAnnouncementViewContext({
          condominiumId: access.condominium.id,
          profileId: access.profile.id,
          role: access.role,
          canManageAnnouncements: access.permissions.canManageAnnouncements,
        }),
      },
      access.role === ROLES.RESIDENT
        ? { sinceByUnit: await getOccupantSinceByUnit(access.profile.id, access.condominium.id) }
        : null,
    ),
    isGeneralCondoDashboard
      ? getGeneralCondominiumOverviewMetrics(
          isGranjaAdministrationDashboard
            ? undefined
            : scopedOverviewCondominiumIds?.length
              ? { condominiumIds: scopedOverviewCondominiumIds }
              : undefined,
        )
      : Promise.resolve(null),
  ]);
  const registrationScopeIds = isGlobalRegistrationView
    ? []
    : await getRegistrationScopeCondominiumIds({
        condoSlug,
        condominiumId: access.condominium.id,
      });
  const canReviewRegistrations =
    viewerIsSuperAdmin || access.permissions.canManageRegistrationRequests;
  const pendingRegistrationListResult = canReviewRegistrations
    ? isGlobalRegistrationView
      ? await listAllPendingRegistrationRequests()
      : await listRegistrationRequestsForCondominiums(registrationScopeIds, "pending", {
          excludeSyndicRelease: true,
        })
    : null;
  const pendingRegistrationRequests = (
    pendingRegistrationListResult?.ok ? (pendingRegistrationListResult.data ?? []) : []
  ).filter((request) => isGlobalRegistrationView || request.profile_type !== "syndic");
  const pendingRegistrationCount = pendingRegistrationRequests.length;
  const registrationLoadError =
    pendingRegistrationListResult && !pendingRegistrationListResult.ok
      ? (pendingRegistrationListResult.error ?? "Não foi possível carregar as solicitações.")
      : null;
  const orphanSignupsResult = isGlobalRegistrationView
    ? await listRecentSignupsWithoutRequest()
    : null;
  const orphanSignups: OrphanSignupAccount[] = orphanSignupsResult?.ok
    ? (orphanSignupsResult.data ?? [])
    : [];
  const orphanSignupError =
    orphanSignupsResult && !orphanSignupsResult.ok
      ? (orphanSignupsResult.error ?? "Não foi possível buscar contas sem solicitação.")
      : null;
  const orphanCondominiumsResult =
    orphanSignups.length > 0 ? await listPublicCondominiums() : null;
  const orphanSignupCondominiums: PublicCondominiumOption[] = orphanCondominiumsResult?.ok
    ? (orphanCondominiumsResult.data ?? [])
    : [];

  if (!result.ok) {
    return <ErrorAlert message={result.error} title="Erro ao carregar o dashboard" />;
  }

  const {
    metrics,
    upcomingReservations,
    recentAnnouncements,
    unreadAnnouncementIds,
    unreadReplyThreadIds,
    pendingResponseAnnouncementIds,
  } = result.data;

  if (access.role === ROLES.RESIDENT) {
    let vehicleRequests: ResidentVehicleRequest[] = [];
    let notificationAlertCount = 0;
    let pendingCorrespondence: CorrespondenceNotice[] = [];

    const pendingCorrespondenceResult = await listPendingCorrespondenceForProfile(
      access.profile.id,
      { condominiumId: access.condominium.id },
    );
    pendingCorrespondence = pendingCorrespondenceResult.ok
      ? (pendingCorrespondenceResult.data ?? [])
      : [];

    if (access.permissions.canViewUnitNotifications) {
      const alertsResult = await countNotificationDashboardAlerts(access.profile.id);
      notificationAlertCount = alertsResult.ok ? (alertsResult.data ?? 0) : 0;
    }

    if (access.permissions.canViewUnitVehicles && unitFilter !== "none") {
      const unitQuery = unitFilterToQueryOptions(unitFilter);
      if (unitQuery !== "none") {
        const vehiclesResult = await listVehiclesByCondominium(access.condominium.id, {
          ...unitQuery,
          archived: "active",
          occupantSinceByUnit: await getOccupantSinceByUnit(
            access.profile.id,
            access.condominium.id,
          ),
        });
        if (vehiclesResult.ok) {
          vehicleRequests = vehiclesResult.data
            .filter(
              (vehicle) =>
                vehicle.status === VEHICLE_STATUS.PENDING ||
                vehicle.status === VEHICLE_STATUS.REJECTED,
            )
            .map((vehicle) => ({
              id: vehicle.id,
              brand: vehicle.brand,
              model: vehicle.model,
              license_plate: vehicle.license_plate,
              status: vehicle.status,
              review_notes: vehicle.review_notes,
            }));
        }
      }
    }

    return (
      <ResidentDashboard
        condoSlug={condoSlug}
        condominiumName={access.condominium.name}
        residentName={access.profile.fullName}
        hasLinkedUnit={unitFilter !== "none"}
        permissions={access.permissions}
        upcomingReservations={upcomingReservations}
        recentAnnouncements={recentAnnouncements}
        unreadAnnouncementIds={unreadAnnouncementIds}
        unreadReplyThreadIds={unreadReplyThreadIds}
        reservationsByStatus={metrics.reservationsByStatus}
        vehicleRequests={vehicleRequests}
        notificationAlertCount={notificationAlertCount}
        pendingCorrespondence={pendingCorrespondence}
        isCommercial={isCommercialCondo}
      />
    );
  }

  if (access.role === ROLES.DOORMAN && isGeneralCondoDashboard) {
    const [pendingCorrespondenceResult, waterMeterPanels] = await Promise.all([
      countPendingCorrespondenceNotices(),
      loadWaterMeterPanels([access.condominium]),
    ]);

    return (
      <DoormanDashboard
        condoSlug={condoSlug}
        condominiumName={access.condominium.name}
        permissions={access.permissions}
        upcomingReservations={upcomingReservations}
        recentAnnouncements={recentAnnouncements}
        unreadAnnouncementIds={unreadAnnouncementIds}
        pendingCorrespondenceCount={
          pendingCorrespondenceResult.ok ? (pendingCorrespondenceResult.data ?? 0) : 0
        }
        waterMeterPanels={waterMeterPanels}
        isGranjaSource
      />
    );
  }

  if (access.role === ROLES.DOORMAN && !isGeneralCondoDashboard) {
    const panelResult = await resolveDoormanOperationalPanel(condoSlug);
    const blockLabel =
      panelResult.ok && panelResult.data.mode === "block"
        ? panelResult.data.panel.block.label
        : undefined;
    const operationalCondoIds =
      panelResult.ok && panelResult.data.mode !== "single"
        ? getOperationalCondominiumIds(panelResult.data, access.condominium.id)
        : [access.condominium.id];
    const meterCondominiums =
      panelResult.ok &&
      panelResult.data.mode === "block" &&
      panelResult.data.panel.condominiums.length > 0
        ? panelResult.data.panel.condominiums
        : [access.condominium];

    const [pendingCorrespondenceResult, waterMeterPanels] = await Promise.all([
      operationalCondoIds.length > 1
        ? countPendingCorrespondenceNotices(undefined, operationalCondoIds)
        : countPendingCorrespondenceNotices(access.condominium.id),
      loadWaterMeterPanels(meterCondominiums),
    ]);

    return (
      <DoormanDashboard
        condoSlug={condoSlug}
        condominiumName={access.condominium.name}
        blockLabel={blockLabel}
        permissions={access.permissions}
        upcomingReservations={upcomingReservations}
        recentAnnouncements={recentAnnouncements}
        unreadAnnouncementIds={unreadAnnouncementIds}
        pendingCorrespondenceCount={
          pendingCorrespondenceResult.ok ? (pendingCorrespondenceResult.data ?? 0) : 0
        }
        waterMeterPanels={waterMeterPanels}
        isCommercial={isCommercialCondo}
      />
    );
  }

  if (isGeneralCondoDashboard && generalOverviewResult && !generalOverviewResult.ok) {
    return (
      <ErrorAlert
        message={generalOverviewResult.error}
        title="Erro ao carregar visão geral"
      />
    );
  }

  const generalOverview = generalOverviewResult?.ok ? generalOverviewResult.data : null;

  let notificationAlertCount = 0;
  if (access.permissions.canSendUnitNotifications || access.permissions.canViewUnitNotifications) {
    const audienceResult = access.permissions.canSendUnitNotifications
      ? await loadNotificationAudience(condoSlug, access.condominium.id)
      : null;
    const alertsResult = await countNotificationDashboardAlerts(access.profile.id, {
      condominiumIds:
        audienceResult?.ok === true ? audienceResult.data.allowedCondominiumIds : undefined,
      useAdmin: audienceResult?.ok === true ? audienceResult.data.useAdmin : false,
      sourceCondominiumId:
        access.permissions.canSendUnitNotifications && !audienceResult?.ok
          ? access.condominium.id
          : undefined,
    });
    notificationAlertCount = alertsResult.ok ? (alertsResult.data ?? 0) : 0;
  }

  const [totalVehicleCount, pendingVehicleCount, pendingVisitorCount] =
    !isGeneralCondoDashboard && access.permissions.canManageVehicles
      ? await Promise.all([
          countVehicles({ condominiumId: access.condominium.id }),
          countVehicles({
            condominiumId: access.condominium.id,
            status: VEHICLE_STATUS.PENDING,
          }),
          access.permissions.canApproveVisitorAuthorizations
            ? countPendingVisitorAuthorizations(access.condominium.id)
            : Promise.resolve({ ok: true as const, data: 0 }),
        ]).then(([totalResult, pendingResult, visitorResult]) => [
          totalResult.ok ? (totalResult.data ?? 0) : 0,
          pendingResult.ok ? (pendingResult.data ?? 0) : 0,
          visitorResult.ok ? (visitorResult.data ?? 0) : 0,
        ])
      : !isGeneralCondoDashboard && access.permissions.canApproveVisitorAuthorizations
        ? await countPendingVisitorAuthorizations(access.condominium.id).then((result) => [
            0,
            0,
            result.ok ? (result.data ?? 0) : 0,
          ])
        : [0, 0, 0];

  const quickActions = [
    ...(isCommercialCondo
      ? [
          {
            label: "Cadastrar funcionário",
            href: `${base}/residents/new?type=employee`,
            allowed: access.permissions.canManageResidents,
          },
          {
            label: "Cadastrar proprietário",
            href: `${base}/residents/new?type=owner`,
            allowed: access.permissions.canManageResidents,
          },
          {
            label: "Cadastrar locatário",
            href: `${base}/residents/new?type=tenant`,
            allowed: access.permissions.canManageResidents,
          },
          {
            label: "Cadastrar veículo",
            href: `${base}/vehicles/new`,
            allowed: access.permissions.canManageVehicles,
          },
        ]
      : [
          {
            label: "Cadastrar unidade",
            href: `${base}/units/new`,
            allowed: canManageInCategory(access, "structure"),
          },
          {
            label: "Cadastrar morador",
            href: `${base}/residents/new`,
            allowed: access.permissions.canManageResidents,
          },
          {
            label: "Cadastrar espaço comum",
            href: `${base}/areas/new`,
            allowed: canCreateInCategory(access, "areas"),
          },
        ]),
    ...(isCommercialCondo
      ? []
      : getAssignableMemberRoles(access.role)
          .filter((role) => !isGranjaOnlyMemberRole(role) && role !== ROLES.RESIDENT)
          .map((role) => ({
            label: `Cadastrar ${getMemberRoleLabel(role).toLowerCase()}`,
            href: `${base}/settings/members?role=${role}`,
            allowed: access.permissions.canManageMembers,
          }))),
    ...(isCommercialCondo
      ? []
      : getAssignableMemberRoles(access.role)
          .filter((role) => isGranjaOnlyMemberRole(role))
          .map((role) => ({
        label: `Cadastrar ${getMemberRoleLabel(role).toLowerCase()}`,
        href: `${base}/settings/members?role=${role}`,
        allowed: access.permissions.canManageMembers && access.role === ROLES.SUPER_ADMIN,
      }))),
  ]
    .filter((action) => action.allowed)
    .map(({ label, href }) => ({ label, href }));

  return (
    <StaffDashboard
      condoSlug={condoSlug}
      condominiumName={access.condominium.name}
      roleLabel={access.permissions.label}
      isGeneralCondo={isGeneralCondoDashboard}
      isCommercial={isCommercialCondo}
      permissions={access.permissions}
      generalOverview={generalOverview}
      upcomingReservations={upcomingReservations}
      recentAnnouncements={recentAnnouncements}
      unreadAnnouncementIds={unreadAnnouncementIds}
      unreadReplyThreadIds={unreadReplyThreadIds}
      reservationsByStatus={metrics.reservationsByStatus}
      pendingRegistrationCount={pendingRegistrationCount}
      pendingRegistrationRequests={pendingRegistrationRequests}
      registrationLoadError={registrationLoadError ?? orphanSignupError}
      orphanSignups={orphanSignups}
      orphanSignupCondominiums={orphanSignupCondominiums}
      orphanSignupRoles={getAssignableMemberRoles(access.role)}
      totalVehicleCount={totalVehicleCount}
      pendingVehicleCount={pendingVehicleCount}
      pendingVisitorCount={pendingVisitorCount}
      isGlobalRegistrationView={isGlobalRegistrationView}
      quickActions={quickActions}
      notificationAlertCount={notificationAlertCount}
      pendingResponseAnnouncementIds={pendingResponseAnnouncementIds}
    />
  );
}

export default async function DashboardPage({ params }: DashboardPageProps) {
  const { condoSlug } = await params;

  return (
    <div className="space-y-8">
      <Suspense fallback={<div className="h-16 animate-pulse rounded-lg bg-muted" />}>
        <DashboardHeader condoSlug={condoSlug} />
      </Suspense>

      <Suspense fallback={<DashboardContentSkeleton />}>
        <DashboardContent condoSlug={condoSlug} />
      </Suspense>
    </div>
  );
}
