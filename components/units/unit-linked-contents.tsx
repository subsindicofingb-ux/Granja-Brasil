import Link from "next/link";
import { Plus } from "lucide-react";
import { RESIDENT_TYPES, ROLES } from "@/lib/constants";
import type { Role } from "@/lib/constants";
import type { RolePermissions } from "@/lib/auth/roles";
import { isUnitOccupantType } from "@/lib/occupancy/occupant";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/page-shell";
import { formatDateTime } from "@/lib/utils";

interface UnitLinkedContentsProps {
  condoSlug: string;
  unit: UnitWithTower;
  permissions: RolePermissions;
  role: Role;
  commercial?: boolean;
  occupantSinceByUnit?: Record<string, string>;
}

function PersonContact({
  email,
  phone,
}: {
  email: string | null;
  phone: string | null;
}) {
  if (!email && !phone) {
    return <p className="text-sm text-muted-foreground">Sem telefone ou e-mail.</p>;
  }

  return (
    <div className="space-y-2 text-sm">
      {phone ? (
        <p>
          <span className="block text-xs text-muted-foreground">Telefone</span>
          <span>{phone}</span>
        </p>
      ) : null}
      {email ? (
        <p>
          <span className="block text-xs text-muted-foreground">E-mail</span>
          <span>{email}</span>
        </p>
      ) : null}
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
                  Cadastrar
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
                    people={otherResidents}
                    role="owner"
                    label="Definir como proprietário"
                    hint="Use um morador que já está no cadastro. Ele deixa de aparecer como morador e passa a ser o proprietário."
                  />
                )}
              </>
            ) : (
              owners.map((resident) => (
                <div key={resident.id} className="rounded-lg border bg-muted/30 p-4">
                  <p className="font-semibold">{resident.full_name}</p>
                  <div className="mt-2">
                    <PersonContact email={resident.email} phone={resident.phone} />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button variant="ghost" size="sm" asChild>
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
                  </div>
                </div>
              ))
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
                  Cadastrar
                </Link>
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {tenants.length === 0 ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Nenhum {tenantLabel.toLowerCase()} nesta unidade. O proprietário não muda.
                </p>
                {canEndOccupancy && (
                  <ExistingCadastroChoices
                    condoSlug={condoSlug}
                    people={otherResidents}
                    role="tenant"
                    label={`Definir como ${tenantLabel.toLowerCase()}`}
                    hint={`Use um morador que já está no cadastro. Ele passa a ser ${tenantLabel.toLowerCase()} e o proprietário continua o mesmo.`}
                  />
                )}
              </>
            ) : (
              tenants.map((resident) => (
                <div key={resident.id} className="rounded-lg border p-4">
                  <p className="font-semibold">{resident.full_name}</p>
                  <div className="mt-2">
                    <PersonContact email={resident.email} phone={resident.phone} />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button variant="ghost" size="sm" asChild>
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
                  </div>
                </div>
              ))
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
                  Cadastrar
                </Link>
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {tenants.length > 0 && !commercial ? (
              <p className="mb-3 text-sm text-muted-foreground">
                O proprietário não mora nesta unidade. Aqui ficam os moradores que acompanham o
                inquilino.
              </p>
            ) : null}
            {otherResidents.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {commercial
                  ? "Nenhuma outra pessoa nesta unidade."
                  : tenants.length > 0
                    ? "Nenhum morador além do inquilino."
                    : "Nenhum morador além do proprietário."}
              </p>
            ) : (
              <div className="overflow-hidden rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/40">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Nome</th>
                      <th className="px-3 py-2 text-left font-medium">Tipo</th>
                      <th className="px-3 py-2 text-left font-medium">Contato</th>
                      <th className="px-3 py-2 text-right font-medium">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {otherResidents.map((resident) => (
                      <tr key={resident.id} className="border-b last:border-0">
                        <td className="px-3 py-2 font-medium">{resident.full_name}</td>
                        <td className="px-3 py-2">
                          <Badge className="border bg-background">
                            {getResidentTypeLabel(resident.type, { commercial })}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {resident.phone ?? resident.email ?? "—"}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap justify-end gap-2">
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
                            <Button variant="ghost" size="sm" asChild>
                              <Link href={`/app/${condoSlug}/residents/${resident.id}`}>
                                {permissions.canManageResidents ? "Editar" : "Detalhes"}
                              </Link>
                            </Button>
                          </div>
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
                <div className="mt-2">
                  <PersonContact email={resident.email} phone={resident.phone} />
                </div>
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
