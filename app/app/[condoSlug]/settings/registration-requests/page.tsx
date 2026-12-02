import { requireCondoPermission } from "@/lib/auth/access";
import { getAssignableMemberRoles } from "@/lib/auth/member-roles";
import { isSuperAdmin } from "@/lib/auth/session";
import { ROLES } from "@/lib/constants";
import { isGeneralCondominium } from "@/lib/condominiums/display";
import {
  listAllPendingRegistrationRequests,
  listPublicUnitsByCondominium,
  listRecentSignupsWithoutRequest,
  listRegistrationRequestsForCondominiums,
  type PublicUnitOption,
} from "@/lib/services/registration-requests";
import { getRegistrationScopeCondominiumIds } from "@/lib/registrations/scope";
import {
  loadActiveAccessDevicesByCondominiumIds,
  loadRegistrationRequestAccessDeviceIdsByRequestIds,
} from "@/lib/services/resident-access-grants";
import { RegistrationRequestList } from "@/components/registrations/registration-request-list";
import { ErrorAlert } from "@/components/shared/feedback";
import { PageHeader } from "@/components/shared/page-shell";
import { formatDateTime } from "@/lib/utils";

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

      {orphanSignups.length > 0 && (
        <section className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4">
          <h2 className="text-base font-semibold text-amber-950">
            Contas criadas sem solicitação ({orphanSignups.length})
          </h2>
          <p className="text-sm text-amber-950">
            A pessoa criou a conta, mas a solicitação não entrou na fila de liberação.
          </p>
          {orphanSignups.map((account) => (
            <div key={account.profileId} className="rounded-lg border bg-card p-3 text-sm">
              <p className="font-medium">{account.fullName}</p>
              <p className="text-muted-foreground">{account.email || "E-mail não encontrado"}</p>
              <p className="mt-2 text-xs text-muted-foreground">
                Conta criada em {formatDateTime(account.createdAt)}
              </p>
            </div>
          ))}
        </section>
      )}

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
