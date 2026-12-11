import type { ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { Mail, Phone, Plus } from "lucide-react";
import { RESIDENT_TYPES, ROLES } from "@/lib/constants";
import type { Role } from "@/lib/constants";
import type { RolePermissions } from "@/lib/auth/roles";
import { isUnitOccupantType } from "@/lib/occupancy/occupant";
import { ResidentConditionBadges } from "@/components/residents/resident-condition-badges";
import { getResidentTypeLabel } from "@/lib/residents/labels";
import { AssignResidentRoleButton } from "@/components/units/assign-resident-role-button";
import { EndOccupancyForm } from "@/components/units/end-occupancy-form";
import type { ResidentWithUnit } from "@/lib/services/residents";
import { listResidentsByCondominium } from "@/lib/services/residents";
import { listVehiclesByCondominium } from "@/lib/services/vehicles";
import { listVisitorAuthorizationsByUnit } from "@/lib/services/visitor-authorizations";
import { getGuestTypeLabel } from "@/lib/visitor-authorizations/labels";
import {
  formatLicensePlate,
  formatVehicleSummary,
  getVehicleStatusBadgeClass,
  VEHICLE_STATUS_LABELS,
} from "@/lib/vehicles/labels";
import type { UnitWithTower } from "@/lib/services/units";
import { VisitorDisplayStatusBadge } from "@/components/visitors/visitor-display-status-badge";
import { ResidentAccessGrantsForm } from "@/components/access-devices/resident-access-grants-form";
import { ResidentAccessSyncButton } from "@/components/access-devices/resident-access-sync-button";
import {
  getResidentAccessDeviceIds,
  loadActiveAccessDevicesByCondominiumIds,
} from "@/lib/services/resident-access-grants";
import { toProtectedUploadSrc } from "@/lib/storage/condo-upload-path";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/page-shell";
import { cn, formatDateTime } from "@/lib/utils";

interface UnitLinkedContentsProps {
  condoSlug: string;
  unit: UnitWithTower;
  permissions: RolePermissions;
  role: Role;
  commercial?: boolean;
  occupantSinceByUnit?: Record<string, string>;
}

function PersonPhoto({ name, photoUrl }: { name: string; photoUrl: string | null }) {
  return (
    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border bg-muted">
      {photoUrl ? (
        <Image
          src={toProtectedUploadSrc(photoUrl)}
          alt={name}
          fill
          className="object-cover"
          unoptimized
        />
      ) : (
        <span className="flex h-full items-center justify-center px-1 text-center text-[10px] leading-tight text-muted-foreground">
          Sem foto
        </span>
      )}
    </div>
  );
}

function PersonLines({
  email,
  phone,
}: {
  email: string | null;
  phone: string | null;
}) {
  return (
    <div className="mt-1 space-y-1 text-sm text-muted-foreground">
      <p className="flex items-center gap-1.5">
        <Mail className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{email || "Sem e-mail"}</span>
      </p>
      <p className="flex items-center gap-1.5">
        <Phone className="h-3.5 w-3.5 shrink-0" />
        {phone ? (
          <a href={`tel:${phone.replace(/\s/g, "")}`} className="font-medium text-foreground">
            {phone}
          </a>
        ) : (
          <span>Sem telefone</span>
        )}
      </p>
    </div>
  );
}

function PersonTile({
  person,
  badge,
  accentClass,
  children,
}: {
  person: ResidentWithUnit;
  badge: string;
  accentClass: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn("rounded-xl border border-l-4 bg-card p-4", accentClass)}>
      <div className="flex gap-3">
        <PersonPhoto name={person.full_name} photoUrl={person.photo_url} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold leading-tight">{person.full_name}</p>
            <Badge className="shrink-0 border bg-background">{badge}</Badge>
          </div>
          <ResidentConditionBadges
            className="mt-2"
            relationship={person.relationship}
            livesInUnit={person.lives_in_unit}
            isResponsible={person.is_responsible}
            type={person.type}
            conditions={person.conditions}
          />
          <PersonLines email={person.email} phone={person.phone} />
        </div>
      </div>
      {children ? <div className="mt-3 flex flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

function ExistingCadastroChoices({
  condoSlug,
  people,
  role,
  label,
  hint,
}: {
  condoSlug: string;
  people: ResidentWithUnit[];
  role: "owner" | "tenant";
  label: string;
  hint: string;
}) {
  if (people.length === 0) {
    return null;
  }

  return (
    <div className="space-y-2 rounded-lg border border-dashed p-3">
      <p className="text-sm">{hint}</p>
      {people.map((person) => (
        <div
          key={person.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-3 py-2"
        >
          <div>
            <p className="text-sm font-medium">{person.full_name}</p>
            <p className="text-xs text-muted-foreground">
              {person.phone ?? person.email ?? "Sem contato"}
            </p>
          </div>
          <AssignResidentRoleButton
            condoSlug={condoSlug}
            residentId={person.id}
            role={role}
            label={label}
          />
        </div>
      ))}
    </div>
  );
}

export async function UnitLinkedContents({
  condoSlug,
  unit,
  permissions,
  role,
  commercial = false,
  occupantSinceByUnit,
}: UnitLinkedContentsProps) {
  const unitCondominiumId = unit.tower.condominium_id;
  const canViewResidents =
    permissions.canManageResidents || permissions.canConsultResidents;
  const canViewVisitors = permissions.canViewVisitorAuthorizations;
  const canViewVehicles =
    permissions.canManageVehicles ||
    permissions.canViewUnitVehicles ||
    permissions.canConsultVehicles;

  const canEndOccupancy =
    permissions.canManageResidents &&
    (role === ROLES.SYNDIC || role === ROLES.SUPER_ADMIN);
  const tenantLabel = commercial ? "Locatário" : "Inquilino";

  const [residentsResult, previousResidentsResult, visitorsResult, vehiclesResult, previousVehiclesResult] =
    await Promise.all([
      canViewResidents
        ? listResidentsByCondominium({ unitId: unit.id, occupancy: "active" })
        : Promise.resolve(null),
      canEndOccupancy
        ? listResidentsByCondominium({ unitId: unit.id, occupancy: "ended" })
        : Promise.resolve(null),
      canViewVisitors
        ? listVisitorAuthorizationsByUnit(unit.id, unitCondominiumId)
        : Promise.resolve(null),
      canViewVehicles
        ? listVehiclesByCondominium(unitCondominiumId, {
            unitId: unit.id,
            archived: "active",
            occupantSinceByUnit,
          })
        : Promise.resolve(null),
      canEndOccupancy
        ? listVehiclesByCondominium(unitCondominiumId, {
            unitId: unit.id,
            archived: "previous",
          })
        : Promise.resolve(null),
    ]);

  const residents = residentsResult?.ok ? residentsResult.data : [];
  const previousResidents = previousResidentsResult?.ok ? previousResidentsResult.data : [];
  const previousVehicles = previousVehiclesResult?.ok ? previousVehiclesResult.data : [];
  const owners = residents.filter((resident) => resident.type === RESIDENT_TYPES.OWNER);
  const tenants = residents.filter((resident) => resident.type === RESIDENT_TYPES.TENANT);
  const otherResidents = residents.filter((resident) => !isUnitOccupantType(resident.type));
  const employees = commercial
    ? []
    : residents.filter((resident) => resident.type === RESIDENT_TYPES.EMPLOYEE);
  const householdResidents = commercial
    ? otherResidents
    : otherResidents.filter((resident) => resident.type !== RESIDENT_TYPES.EMPLOYEE);
  const canSyncEmployeeFace =
    employees.length > 0 &&
    (role === ROLES.SYNDIC ||
      role === ROLES.SUB_SYNDIC ||
      role === ROLES.DOORMAN ||
      role === ROLES.ADMIN ||
      role === ROLES.SUPER_ADMIN);
  const faceDevicesResult = canSyncEmployeeFace
    ? await loadActiveAccessDevicesByCondominiumIds([unitCondominiumId])
    : null;
  const faceDevices = (
    faceDevicesResult?.ok ? (faceDevicesResult.data[unitCondominiumId] ?? []) : []
  ).filter(
    (device) => device.access_type === "facial_pedestrian" || device.access_type === "facial_vehicle",
  );
  const employeeDeviceIds = new Map<string, string[]>();
  if (faceDevices.length > 0) {
    const idResults = await Promise.all(
      employees.map((employee) => getResidentAccessDeviceIds(employee.id)),
    );
    employees.forEach((employee, index) => {
      const result = idResults[index];
      employeeDeviceIds.set(employee.id, result?.ok ? result.data : []);
    });
  }
  const visitors = visitorsResult?.ok ? visitorsResult.data : [];
  const vehicles = vehiclesResult?.ok ? vehiclesResult.data : [];

  return (
    <div className="space-y-6">
      {canViewResidents && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
            <CardTitle className="text-base">Proprietário</CardTitle>
            {permissions.canManageResidents && (
              <Button size="sm" asChild>
                <Link href={`/app/${condoSlug}/residents/new?unit=${unit.id}&type=owner`}>
                  <Plus className="h-4 w-4" />
                  Adicionar
                </Link>
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {owners.length === 0 ? (
              <>
                <p className="text-sm text-muted-foreground">Nenhum proprietário nesta unidade.</p>
                {canEndOccupancy && (
                  <ExistingCadastroChoices
                    condoSlug={condoSlug}
                    people={householdResidents}
                    role="owner"
                    label="Definir como proprietário"
                    hint="Use um morador que já está no cadastro."
                  />
                )}
              </>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {owners.map((resident) => (
                  <PersonTile
                    key={resident.id}
                    person={resident}
                    badge="Proprietário"
                    accentClass="border-l-sky-500"
                  >
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`/app/${condoSlug}/residents/${resident.id}`}>
                        {permissions.canManageResidents ? "Editar" : "Detalhes"}
                      </Link>
                    </Button>
                    {canEndOccupancy && (
                      <EndOccupancyForm
                        condoSlug={condoSlug}
                        residentId={resident.id}
                        residentName={resident.full_name}
                        roleLabel="Proprietário"
                      />
                    )}
                  </PersonTile>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {canViewResidents && (tenants.length > 0 || commercial || canEndOccupancy) && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
            <CardTitle className="text-base">
              {commercial ? "Locatários" : "Inquilinos"}
            </CardTitle>
            {permissions.canManageResidents && (
              <Button size="sm" asChild>
                <Link href={`/app/${condoSlug}/residents/new?unit=${unit.id}&type=tenant`}>
                  <Plus className="h-4 w-4" />
                  Adicionar
                </Link>
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {tenants.length === 0 ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Nenhum {tenantLabel.toLowerCase()} nesta unidade.
                </p>
                {canEndOccupancy && (
                  <ExistingCadastroChoices
                    condoSlug={condoSlug}
                    people={householdResidents}
                    role="tenant"
                    label={`Definir como ${tenantLabel.toLowerCase()}`}
                    hint="O proprietário continua o mesmo."
                  />
                )}
              </>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {tenants.map((resident) => (
                  <PersonTile
                    key={resident.id}
                    person={resident}
                    badge={tenantLabel}
                    accentClass="border-l-amber-500"
                  >
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`/app/${condoSlug}/residents/${resident.id}`}>
                        {permissions.canManageResidents ? "Editar" : "Detalhes"}
                      </Link>
                    </Button>
                    {canEndOccupancy && (
                      <EndOccupancyForm
                        condoSlug={condoSlug}
                        residentId={resident.id}
                        residentName={resident.full_name}
                        roleLabel={tenantLabel}
                      />
                    )}
                  </PersonTile>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {canViewResidents && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
            <CardTitle className="text-base">{commercial ? "Outras pessoas" : "Moradores"}</CardTitle>
            {permissions.canManageResidents && (
              <Button size="sm" asChild>
                <Link
                  href={`/app/${condoSlug}/residents/new?unit=${unit.id}&type=${commercial ? "employee" : "dependent"}`}
                >
                  <Plus className="h-4 w-4" />
                  Adicionar
                </Link>
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {tenants.length > 0 &&
            !commercial &&
            owners.length > 0 &&
            owners.every((owner) => owner.lives_in_unit === false) ? (
              <p className="text-sm text-muted-foreground">
                O proprietário não mora nesta unidade.
              </p>
            ) : null}
            {householdResidents.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {commercial ? "Nenhuma outra pessoa nesta unidade." : "Nenhum morador nesta unidade."}
              </p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {householdResidents.map((resident) => (
                  <PersonTile
                    key={resident.id}
                    person={resident}
                    badge={getResidentTypeLabel(resident.type, { commercial })}
                    accentClass="border-l-emerald-500"
                  >
                    {canEndOccupancy && (
                      <>
                        <AssignResidentRoleButton
                          condoSlug={condoSlug}
                          residentId={resident.id}
                          role="owner"
                          label="Proprietário"
                        />
                        <AssignResidentRoleButton
                          condoSlug={condoSlug}
                          residentId={resident.id}
                          role="tenant"
                          label={tenantLabel}
                        />
                      </>
                    )}
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`/app/${condoSlug}/residents/${resident.id}`}>
                        {permissions.canManageResidents ? "Editar" : "Detalhes"}
                      </Link>
                    </Button>
                  </PersonTile>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {canViewResidents && !commercial && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
            <CardTitle className="text-base">Funcionários</CardTitle>
            {permissions.canManageResidents && (
              <Button size="sm" asChild>
                <Link href={`/app/${condoSlug}/residents/new?unit=${unit.id}&type=employee`}>
                  <Plus className="h-4 w-4" />
                  Adicionar
                </Link>
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {employees.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhum funcionário nesta unidade.</p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {employees.map((employee) => (
                  <PersonTile
                    key={employee.id}
                    person={employee}
                    badge="Funcionário"
                    accentClass="border-l-orange-500"
                  >
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`/app/${condoSlug}/residents/${employee.id}`}>
                        {permissions.canManageResidents ? "Editar" : "Detalhes"}
                      </Link>
                    </Button>
                    {canSyncEmployeeFace && faceDevices.length > 0 ? (
                      <details className="w-full basis-full">
                        <summary className="cursor-pointer text-sm text-muted-foreground">
                          Sincronizar aparelhos faciais
                        </summary>
                        <div className="mt-3 space-y-3">
                          {employee.photo_url ? (
                            <>
                              <ResidentAccessGrantsForm
                                condoSlug={condoSlug}
                                residentId={employee.id}
                                accessDevices={faceDevices}
                                defaultAccessDeviceIds={(
                                  employeeDeviceIds.get(employee.id) ?? []
                                ).filter((deviceId) =>
                                  faceDevices.some((device) => device.id === deviceId),
                                )}
                                preservedDeviceIds={(employeeDeviceIds.get(employee.id) ?? []).filter(
                                  (deviceId) => !faceDevices.some((device) => device.id === deviceId),
                                )}
                                submitLabel="Sincronizar nos aparelhos"
                              />
                              <ResidentAccessSyncButton
                                condoSlug={condoSlug}
                                residentId={employee.id}
                                hasAccessGrants={
                                  (employeeDeviceIds.get(employee.id) ?? []).length > 0
                                }
                              />
                            </>
                          ) : (
                            <p className="text-sm text-muted-foreground">
                              Falta a foto do rosto para enviar aos aparelhos.
                            </p>
                          )}
                        </div>
                      </details>
                    ) : null}
                  </PersonTile>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {canEndOccupancy && previousResidents.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Ocupação anterior</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Estes cadastros ficaram só para a administração. Quem ocupa a unidade agora não vê
              este histórico.
            </p>
            {previousResidents.map((resident) => (
              <div key={resident.id} className="rounded-lg border p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold">{resident.full_name}</p>
                  <Badge className="border bg-background">
                    {getResidentTypeLabel(resident.type, { commercial })}
                  </Badge>
                </div>
                <PersonLines email={resident.email} phone={resident.phone} />
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {canViewVisitors && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
            <CardTitle className="text-base">Visitantes e prestadores</CardTitle>
            {permissions.canRegisterVisitorAuthorizations && (
              <Button size="sm" asChild>
                <Link href={`/app/${condoSlug}/visitors/new?unit=${unit.id}`}>
                  <Plus className="h-4 w-4" />
                  Nova autorização
                </Link>
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {visitors.length === 0 ? (
              <EmptyState
                title="Nenhuma autorização nesta unidade"
                description="Registre visitantes ou prestadores de serviço para esta unidade."
                action={
                  permissions.canRegisterVisitorAuthorizations ? (
                    <Button asChild>
                      <Link href={`/app/${condoSlug}/visitors/new?unit=${unit.id}`}>
                        Nova autorização
                      </Link>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="overflow-hidden rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/40">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Nome</th>
                      <th className="px-3 py-2 text-left font-medium">Período</th>
                      <th className="px-3 py-2 text-left font-medium">Status</th>
                      <th className="px-3 py-2 text-right font-medium">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visitors.map((authorization) => (
                      <tr key={authorization.id} className="border-b last:border-0">
                        <td className="px-3 py-2">
                          <div className="font-medium">{authorization.full_name}</div>
                          <div className="text-xs text-muted-foreground">
                            {getGuestTypeLabel(authorization.guest_type)}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          <div>{formatDateTime(authorization.access_starts_at)}</div>
                          <div className="text-xs">
                            até {formatDateTime(authorization.access_ends_at)}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <VisitorDisplayStatusBadge record={authorization} />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button variant="ghost" size="sm" asChild>
                            <Link href={`/app/${condoSlug}/visitors/${authorization.id}`}>
                              {permissions.canManageVisitorAuthorizations ? "Editar" : "Ver"}
                            </Link>
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {canViewVehicles && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
            <CardTitle className="text-base">Veículos</CardTitle>
            {(permissions.canManageVehicles || permissions.canRegisterUnitVehicles) && (
              <Button size="sm" asChild>
                <Link href={`/app/${condoSlug}/vehicles/new?unit=${unit.id}`}>
                  <Plus className="h-4 w-4" />
                  Novo veículo
                </Link>
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {vehicles.length === 0 ? (
              <EmptyState
                title="Nenhum veículo nesta unidade"
                description="Cadastre veículos vinculados a esta unidade."
                action={
                  permissions.canManageVehicles || permissions.canRegisterUnitVehicles ? (
                    <Button asChild>
                      <Link href={`/app/${condoSlug}/vehicles/new?unit=${unit.id}`}>
                        Novo veículo
                      </Link>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="overflow-hidden rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/40">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Veículo</th>
                      <th className="px-3 py-2 text-left font-medium">Placa</th>
                      <th className="px-3 py-2 text-left font-medium">Status</th>
                      <th className="px-3 py-2 text-right font-medium">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vehicles.map((vehicle) => (
                      <tr key={vehicle.id} className="border-b last:border-0">
                        <td className="px-3 py-2 font-medium">
                          {formatVehicleSummary(vehicle)}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {formatLicensePlate(vehicle.license_plate)}
                        </td>
                        <td className="px-3 py-2">
                          <Badge className={getVehicleStatusBadgeClass(vehicle.status)}>
                            {VEHICLE_STATUS_LABELS[vehicle.status]}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button variant="ghost" size="sm" asChild>
                            <Link href={`/app/${condoSlug}/vehicles/${vehicle.id}`}>
                              {permissions.canManageVehicles ? "Editar" : "Detalhes"}
                            </Link>
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {canEndOccupancy && previousVehicles.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Veículos da ocupação anterior</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-sm text-muted-foreground">
              O próximo ocupante não vê estes veículos.
            </p>
            {previousVehicles.map((vehicle) => (
              <div key={vehicle.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="font-medium">{formatVehicleSummary(vehicle)}</span>
                <span className="text-muted-foreground">
                  {formatLicensePlate(vehicle.license_plate)}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
