import { requireCondoPermission } from "@/lib/auth/access";
import { getAssignableMemberRoles } from "@/lib/auth/member-roles";
import { isSuperAdmin } from "@/lib/auth/session";
import { ROLES } from "@/lib/constants";
import { isGeneralCondominium } from "@/lib/condominiums/display";
import {
  listAllPendingRegistrationRequests,
  listPublicCondominiums,
  listPublicUnitsByCondominium,
  listRecentSignupsWithoutRequest,
  listRegistrationRequestsForCondominiums,
  type PublicUnitOption,
} from "@/lib/services/registration-requests";
import { OrphanSignupReleaseList } from "@/components/registrations/orphan-signup-release-list";
import { getRegistrationScopeCondominiumIds } from "@/lib/registrations/scope";
import {
  loadActiveAccessDevicesByCondominiumIds,
  loadRegistrationRequestAccessDeviceIdsByRequestIds,
} from "@/lib/services/resident-access-grants";
import { RegistrationRequestList } from "@/components/registrations/registration-request-list";
import { ErrorAlert } from "@/components/shared/feedback";
import { PageHeader } from "@/components/shared/page-shell";

interface RegistrationRequestsPageProps {
  params: Promise<{ condoSlug: string }>;
}

export default async function RegistrationRequestsPage({ params }: RegistrationRequestsPageProps) {
  const { condoSlug } = await params;

  const access = await requireCondoPermission(
    condoSlug,
    (ctx) => ctx.permissions.canManageRegistrationRequests,
    { redirectTo: `/app/${condoSlug}/settings` },
  );

  const isGlobalView =
    isGeneralCondominium(condoSlug) &&
    (access.role === ROLES.SUPER_ADMIN || (await isSuperAdmin()));
  const scopeCondominiumIds = isGlobalView
    ? []
    : await getRegistrationScopeCondominiumIds({
        condoSlug,
        condominiumId: access.condominium.id,
      });
  const requestsResult = isGlobalView
    ? await listAllPendingRegistrationRequests()
    : await listRegistrationRequestsForCondominiums(scopeCondominiumIds, "pending", {
        excludeSyndicRelease: true,
      });

  const requests = requestsResult.ok ? (requestsResult.data ?? []) : [];
  const assignableRoles = getAssignableMemberRoles(access.role);
  const condominiumIds = Array.from(new Set(requests.map((request) => request.condominium_id)));
  const requestIds = requests.map((request) => request.id);
  const unitsByCondominiumId: Record<string, PublicUnitOption[]> = {};

  if (requestsResult.ok) {
    const unitResults = await Promise.all(
      condominiumIds.map(async (condominiumId) => ({
        condominiumId,
        result: await listPublicUnitsByCondominium(condominiumId),
      })),
    );

    for (const entry of unitResults) {
      if (entry.result.ok) {
        unitsByCondominiumId[entry.condominiumId] = entry.result.data ?? [];
      }
    }
  }

  const orphanSignupsResult = isGlobalView ? await listRecentSignupsWithoutRequest() : null;
  const orphanSignups = orphanSignupsResult?.ok ? (orphanSignupsResult.data ?? []) : [];
  const orphanCondominiumsResult =
    orphanSignups.length > 0 ? await listPublicCondominiums() : null;
  const orphanCondominiums = orphanCondominiumsResult?.ok
    ? (orphanCondominiumsResult.data ?? [])
    : [];

  const [accessDevicesResult, requestAccessDevicesResult] = requestsResult.ok
    ? await Promise.all([
        loadActiveAccessDevicesByCondominiumIds(condominiumIds),
        loadRegistrationRequestAccessDeviceIdsByRequestIds(requestIds),
      ])
    : [{ ok: false as const, error: "" }, { ok: false as const, error: "" }];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Solicitações de cadastro"
        description={
          isGlobalView
            ? "Cadastros de todos os condomínios aguardando liberação da administração geral, inclusive síndicos."
            : scopeCondominiumIds.length > 1
              ? "Pré-cadastros pendentes dos condomínios deste bloco aguardando aprovação do síndico."
              : "Novos moradores que se cadastraram e aguardam aprovação do síndico."
        }
      />

      {!requestsResult.ok && (
        <ErrorAlert message={requestsResult.error ?? "Erro ao carregar solicitações."} />
      )}

      {orphanSignupsResult && !orphanSignupsResult.ok && (
        <ErrorAlert
          message={orphanSignupsResult.error ?? "Erro ao buscar contas sem solicitação."}
        />
      )}

      <OrphanSignupReleaseList
        condoSlug={condoSlug}
        accounts={orphanSignups}
        condominiums={orphanCondominiums}
        assignableRoles={assignableRoles}
      />

      {requestsResult.ok && (
        <RegistrationRequestList
          condoSlug={condoSlug}
          requests={requests}
          showCondominium={isGlobalView || scopeCondominiumIds.length > 1}
          assignableRoles={assignableRoles}
          unitsByCondominiumId={unitsByCondominiumId}
          accessDevicesByCondominiumId={
            accessDevicesResult.ok ? accessDevicesResult.data : {}
          }
          requestAccessDeviceIdsByRequestId={
            requestAccessDevicesResult.ok ? requestAccessDevicesResult.data : {}
          }
        />
      )}
    </div>
  );
}
