import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCondoAccess } from "@/lib/auth/access";
import { isEmployeeLimitedConsult } from "@/lib/auth/employee-consult";
import { isCommercialCondominium } from "@/lib/condominiums/commercial";
import { isGeneralCondominium } from "@/lib/condominiums/display";
import { isUnitOccupantType } from "@/lib/occupancy/occupant";
import { EndOccupancyForm } from "@/components/units/end-occupancy-form";
import { resolveDoormanOperationalPanel } from "@/lib/condominiums/doorman-panel";
import { RESIDENT_TYPES, ROLES } from "@/lib/constants";
import { loadGeneralCondoPanelData } from "@/lib/condominiums/general-condo-data";
import { getResidentById } from "@/lib/services/residents";
import { listUnitsByCondominium } from "@/lib/services/units";
import {
  getResidentAccessDeviceIds,
  listActiveAccessDevicesForCondominium,
  loadActiveAccessDevicesByCondominiumIds,
  listResidentAccessGrants,
} from "@/lib/services/resident-access-grants";
import {
  RESIDENT_RELATIONSHIP_LABELS,
  isResidentRelationship,
  toDateInputValue,
} from "@/lib/residents/classification";
import { getResidentTypeLabel, formatUnitOptionLabel } from "@/lib/residents/labels";
import { ResidentConditionBadges } from "@/components/residents/resident-condition-badges";
import { ErrorAlert } from "@/components/shared/feedback";
import { PageHeader } from "@/components/shared/page-shell";
import { ResidentForm } from "@/components/residents/resident-form";
import { ResidentPhotoForm, ResidentPhotoPreview } from "@/components/residents/resident-photo-form";
import { ResidentDeleteButton } from "@/components/residents/resident-delete-button";
import { ResidentAccessDeviceSummary } from "@/components/access-devices/resident-access-device-fields";
import { ResidentAccessGrantsForm } from "@/components/access-devices/resident-access-grants-form";
import { ResidentAccessSyncButton } from "@/components/access-devices/resident-access-sync-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { AccessDeviceOption } from "@/lib/access-devices/grant-types";

function mergeAccessDeviceOptions(
  devices: AccessDeviceOption[],
  byCondominiumId?: Record<string, AccessDeviceOption[]>,
): AccessDeviceOption[] {
  if (!byCondominiumId) {
    return devices;
  }

  const seen = new Set<string>();
  const merged: AccessDeviceOption[] = [];
  for (const list of Object.values(byCondominiumId)) {
    for (const device of list) {
      if (seen.has(device.id)) {
        continue;
      }
      seen.add(device.id);
      merged.push(device);
    }
  }

  return merged.sort((left, right) =>
    left.display_name.localeCompare(right.display_name, "pt-BR"),
  );
}

interface ResidentDetailPageProps {
  params: Promise<{ condoSlug: string; residentId: string }>;
}

export default async function ResidentDetailPage({ params }: ResidentDetailPageProps) {
  const { condoSlug, residentId } = await params;
  const access = await requireCondoAccess(condoSlug);
  const limitedConsult = isEmployeeLimitedConsult(access.role);
  const isGeneralCondo = isGeneralCondominium(condoSlug);
  const panelResult = !isGeneralCondo ? await resolveDoormanOperationalPanel(condoSlug) : null;
  const isBlockSource = Boolean(panelResult?.ok && panelResult.data.mode === "block");
  const blockPanel =
    panelResult?.ok && panelResult.data.mode === "block" ? panelResult.data.panel : null;
  const scopeCondominiumId =
    isGeneralCondo || isBlockSource ? undefined : access.condominium.id;

  const residentResult = await getResidentById(residentId, {
    condominiumId: scopeCondominiumId,
    useAdmin: limitedConsult,
  });

  if (!residentResult.ok) {
    if (residentResult.error.includes("não encontrado")) {
      notFound();
    }
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <ErrorAlert message={residentResult.error} />
        <Button variant="outline" asChild>
          <Link href={`/app/${condoSlug}/residents`}>Voltar</Link>
        </Button>
      </div>
    );
  }

  if (
    blockPanel &&
    !blockPanel.condominiums.some(
      (condominium) => condominium.id === residentResult.data.unit.tower.condominium_id,
    )
  ) {
    notFound();
  }

  const resident = residentResult.data;

  if (limitedConsult) {
    const unitLabel = formatUnitOptionLabel(
      resident.unit,
      blockPanel?.condominiumNamesById,
    );

    return (
      <div className="mx-auto max-w-lg space-y-6">
        <PageHeader title={resident.full_name} description="Consulta de cadastro." />
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Informações</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">Nome</span>
              <span className="text-right font-medium">{resident.full_name}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">Unidade</span>
              <span className="text-right font-medium">{unitLabel}</span>
            </div>
          </CardContent>
        </Card>
        <Button variant="outline" asChild>
          <Link href={`/app/${condoSlug}/residents`}>Voltar</Link>
        </Button>
      </div>
    );
  }

  const unitsResult = isGeneralCondo
    ? await loadGeneralCondoPanelData()
    : blockPanel
      ? {
          ok: true as const,
          data: {
            units: blockPanel.units,
            condominiumNamesById: blockPanel.condominiumNamesById,
          },
        }
      : await listUnitsByCondominium(access.condominium.id).then((result) =>
          result.ok
            ? {
                ok: true as const,
                data: {
                  units: result.data,
                  condominiumNamesById: {} as Record<string, string>,
                },
              }
            : result,
        );

  if (!unitsResult.ok) {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <ErrorAlert message={unitsResult.error} title="Erro ao carregar unidades" />
        <Button variant="outline" asChild>
          <Link href={`/app/${condoSlug}/residents`}>Voltar</Link>
        </Button>
      </div>
    );
  }

  const residentCondominiumId = resident.unit.tower.condominium_id;
  const [
    accessDevicesResult,
    accessDevicesByCondoResult,
    accessGrantsResult,
    residentAccessDeviceIdsResult,
  ] = await Promise.all([
    listActiveAccessDevicesForCondominium(residentCondominiumId),
    blockPanel
      ? loadActiveAccessDevicesByCondominiumIds(
          blockPanel.condominiums.map((condominium) => condominium.id),
        )
      : Promise.resolve({ ok: true as const, data: {} as Record<string, never> }),
    listResidentAccessGrants(resident.id),
    getResidentAccessDeviceIds(resident.id),
  ]);
  const accessDevices = accessDevicesResult.ok ? accessDevicesResult.data : [];
  const accessDevicesByCondominiumId =
    blockPanel && accessDevicesByCondoResult.ok ? accessDevicesByCondoResult.data : undefined;
  const accessGrants = accessGrantsResult.ok ? accessGrantsResult.data : [];
  const defaultAccessDeviceIds = residentAccessDeviceIdsResult.ok
    ? residentAccessDeviceIdsResult.data
    : [];
  const canEdit = access.permissions.canManageResidents;
  const canEditAccessGrants =
    access.permissions.canViewAccessDevices ||
    access.permissions.canManageAccessDevices ||
    access.permissions.canManageResidents ||
    (access.role === ROLES.DOORMAN && resident.type === RESIDENT_TYPES.EMPLOYEE);
  const canUploadPhoto =
    access.permissions.canManageResidents || access.permissions.canConsultResidents;
  const canDelete =
    canEdit && (access.role === ROLES.SYNDIC || access.role === ROLES.SUPER_ADMIN);
  const units = "units" in unitsResult.data ? unitsResult.data.units : [];
  const condominiumNamesById =
    "condominiumNamesById" in unitsResult.data ? unitsResult.data.condominiumNamesById : {};
  const editableAccessDevices = mergeAccessDeviceOptions(
    accessDevices,
    accessDevicesByCondominiumId,
  );

  const typeLabel = getResidentTypeLabel(resident.type, {
    commercial: isCommercialCondominium(access.condominium),
  });

  return (
    <div className="mx-auto w-full min-w-0 max-w-lg space-y-6">
      <PageHeader
        title={resident.full_name}
        description={
          canEdit ? `Cadastro de ${typeLabel.toLowerCase()}.` : `Consulta de ${typeLabel.toLowerCase()}.`
        }
      />

      <Card className="min-w-0 overflow-hidden">
        <CardHeader>
          <CardTitle className="text-base">
            {canEdit ? `Editar ${typeLabel.toLowerCase()}` : typeLabel}
          </CardTitle>
        </CardHeader>
        <CardContent className="min-w-0 space-y-6">
          {!canEdit ? (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <ResidentPhotoPreview fullName={resident.full_name} photoUrl={resident.photo_url} />
              {canUploadPhoto ? (
                <div className="min-w-0 flex-1">
                  <ResidentPhotoForm
                    condoSlug={condoSlug}
                    residentId={resident.id}
                    currentPhotoUrl={resident.photo_url}
                    enableCamera={access.permissions.canConsultResidents}
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {canEdit ? (
            <div className="space-y-6">
              <ResidentForm
                condoSlug={condoSlug}
                units={units}
                condominiumNamesById={condominiumNamesById}
                commercial={isCommercialCondominium(access.condominium)}
                mode="edit"
                accessDevices={accessDevices}
                accessDevicesByCondominiumId={accessDevicesByCondominiumId}
                defaultAccessDeviceIds={defaultAccessDeviceIds}
                defaultValues={{
                  residentId: resident.id,
                  unitId: resident.unit_id,
                  fullName: resident.full_name,
                  email: resident.email,
                  phone: resident.phone,
                  photoUrl: resident.photo_url,
                  type: resident.type,
                  birthDate: resident.birth_date,
                  relationship: resident.relationship,
                  livesInUnit: resident.lives_in_unit,
                  isResponsible: resident.is_responsible,
                  conditions: resident.conditions,
                }}
              />
              {canDelete && isUnitOccupantType(resident.type) && (
                <div className="border-t pt-4">
                  <EndOccupancyForm
                    condoSlug={condoSlug}
                    residentId={resident.id}
                    residentName={resident.full_name}
                    roleLabel={getResidentTypeLabel(resident.type, {
                      commercial: isCommercialCondominium(access.condominium),
                    })}
                  />
                </div>
              )}
              {canDelete && !isUnitOccupantType(resident.type) && (
                <ResidentDeleteButton
                  condoSlug={condoSlug}
                  residentId={resident.id}
                  residentName={resident.full_name}
                />
              )}

              {accessGrants.length > 0 && (
                <div className="space-y-3 border-t pt-4">
                  <div>
                    <p className="text-sm font-medium">Locais vinculados</p>
                    <p className="text-xs text-muted-foreground">
                      Status da sincronização com os equipamentos ControlID.
                    </p>
                  </div>
                  <ResidentAccessDeviceSummary grants={accessGrants} />
                  <ResidentAccessSyncButton
                    condoSlug={condoSlug}
                    residentId={resident.id}
                    hasAccessGrants={accessGrants.length > 0}
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3 text-sm">
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Unidade</span>
                <span className="text-right font-medium">
                  {formatUnitOptionLabel(resident.unit, condominiumNamesById)}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Tipo</span>
                <span className="inline-flex flex-wrap justify-end gap-1">
                  <Badge className="border bg-background">
                    {getResidentTypeLabel(resident.type)}
                  </Badge>
                  <ResidentConditionBadges
                    relationship={resident.relationship}
                    livesInUnit={resident.lives_in_unit}
                    isResponsible={resident.is_responsible}
                    type={resident.type}
                    conditions={resident.conditions}
                  />
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Nascimento</span>
                <span className="font-medium">
                  {resident.birth_date
                    ? new Date(`${toDateInputValue(resident.birth_date)}T12:00:00`).toLocaleDateString("pt-BR")
                    : "—"}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Parentesco</span>
                <span className="font-medium">
                  {resident.relationship && isResidentRelationship(resident.relationship)
                    ? RESIDENT_RELATIONSHIP_LABELS[resident.relationship]
                    : "—"}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Mora na unidade</span>
                <span className="font-medium">{resident.lives_in_unit === false ? "Não" : "Sim"}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Responsável</span>
                <span className="font-medium">
                  {resident.is_responsible || resident.type === "responsible" ? "Sim" : "Não"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">E-mail</span>
                <span className="font-medium">{resident.email ?? "—"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Telefone</span>
                <span className="font-medium">{resident.phone ?? "—"}</span>
              </div>
              {resident.profile_id && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Conta vinculada</span>
                  <span className="font-medium text-green-700">Sim</span>
                </div>
              )}
              <div className="border-t pt-3 space-y-3">
                <p className="text-muted-foreground">Locais de acesso</p>
                {canEditAccessGrants ? (
                  <>
                    <ResidentAccessGrantsForm
                      condoSlug={condoSlug}
                      residentId={resident.id}
                      accessDevices={editableAccessDevices}
                      defaultAccessDeviceIds={defaultAccessDeviceIds}
                    />
                    {accessGrants.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs text-muted-foreground">
                          Status da sincronização com os equipamentos ControlID.
                        </p>
                        <ResidentAccessDeviceSummary grants={accessGrants} />
                        <ResidentAccessSyncButton
                          condoSlug={condoSlug}
                          residentId={resident.id}
                          hasAccessGrants={accessGrants.length > 0}
                        />
                      </div>
                    )}
                  </>
                ) : (
                  <ResidentAccessDeviceSummary grants={accessGrants} />
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Button variant="outline" asChild>
        <Link href={`/app/${condoSlug}/residents`}>Voltar</Link>
      </Button>
    </div>
  );
}
