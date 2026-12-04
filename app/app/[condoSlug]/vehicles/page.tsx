import Link from "next/link";
import Image from "next/image";
import { Plus, Search } from "lucide-react";
import { Suspense } from "react";
import { requireCondoPermission } from "@/lib/auth/access";
import { getUnitListFilterForAccess, unitFilterToQueryOptions } from "@/lib/auth/unit-scope";
import { getOccupantSinceByUnit } from "@/lib/occupancy/since";
import { listVehiclesByCondominium } from "@/lib/services/vehicles";
import { formatUnitWithTower } from "@/lib/residents/labels";
import { formatLicensePlate, getVehicleStatusBadgeClass, VEHICLE_STATUS_LABELS } from "@/lib/vehicles/labels";
import { ROLES, VEHICLE_STATUS } from "@/lib/constants";
import { toProtectedUploadSrc } from "@/lib/storage/condo-upload-path";
import { ErrorAlert } from "@/components/shared/feedback";
import { TableSkeleton } from "@/components/shared/loading-skeleton";
import { EmptyState, PageHeader } from "@/components/shared/page-shell";
import {
  MobileRecordCard,
  MobileRecordRow,
  ResponsiveRecords,
} from "@/components/shared/responsive-records";
import { Button } from "@/components/ui/button";

interface VehiclesPageProps {
  params: Promise<{ condoSlug: string }>;
  searchParams: Promise<{ status?: string }>;
}

async function VehiclesHeader({ condoSlug }: { condoSlug: string }) {
  const access = await requireCondoPermission(
    condoSlug,
    (ctx) =>
      ctx.permissions.canManageVehicles ||
      ctx.permissions.canViewUnitVehicles ||
      ctx.permissions.canConsultVehicles,
  );

  return (
    <PageHeader
      title="Veículos"
      description="Cadastro de veículos com placa, TAG de acesso e foto."
      action={
        <div className="flex flex-wrap gap-2">
          {access.permissions.canConsultVehicles && (
            <Button variant="outline" asChild>
              <Link href={`/app/${condoSlug}/vehicles/consult`}>
                <Search className="h-4 w-4" />
                Consultar placa
              </Link>
            </Button>
          )}
          {(access.permissions.canManageVehicles ||
            access.permissions.canRegisterUnitVehicles) && (
            <Button asChild>
              <Link href={`/app/${condoSlug}/vehicles/new`}>
                <Plus className="h-4 w-4" />
                Novo veículo
              </Link>
            </Button>
          )}
        </div>
      }
    />
  );
}

async function VehiclesContent({
  condoSlug,
  status,
}: {
  condoSlug: string;
  status?: string;
}) {
  const access = await requireCondoPermission(
    condoSlug,
    (ctx) =>
      ctx.permissions.canManageVehicles ||
      ctx.permissions.canViewUnitVehicles ||
      ctx.permissions.canConsultVehicles,
  );
  const unitQuery = unitFilterToQueryOptions(await getUnitListFilterForAccess(access));

  if (unitQuery === "none") {
    return (
      <EmptyState
        title="Unidade não vinculada"
        description="Seu cadastro ainda não está vinculado a uma unidade neste condomínio."
      />
    );
  }

  const residentView = access.role === ROLES.RESIDENT;
  const vehiclesResult = await listVehiclesByCondominium(access.condominium.id, {
    ...unitQuery,
    ...(status === VEHICLE_STATUS.PENDING ? { status: VEHICLE_STATUS.PENDING } : {}),
    archived: residentView ? "active" : undefined,
    ...(residentView
      ? {
          occupantSinceByUnit: await getOccupantSinceByUnit(
            access.profile.id,
            access.condominium.id,
          ),
        }
      : {}),
  });

  if (!vehiclesResult.ok) {
    return <ErrorAlert message={vehiclesResult.error} title="Erro ao carregar veículos" />;
  }

  const vehicles = vehiclesResult.data;
  const isPendingFilter = status === VEHICLE_STATUS.PENDING;

  if (vehicles.length === 0) {
    return (
      <div className="space-y-4">
        {isPendingFilter && (
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Exibindo veículos aguardando autorização do síndico.
          </p>
        )}
        <EmptyState
          title={
            isPendingFilter ? "Nenhum veículo aguardando autorização" : "Nenhum veículo cadastrado"
          }
          description={
            isPendingFilter
              ? "Não há solicitações pendentes no momento."
              : "Registre veículos da sua unidade com placa, número da TAG e foto para controle de acesso."
          }
          action={
            !isPendingFilter &&
            (access.permissions.canManageVehicles || access.permissions.canRegisterUnitVehicles) ? (
              <Button asChild>
                <Link href={`/app/${condoSlug}/vehicles/new`}>Cadastrar veículo</Link>
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {isPendingFilter && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Exibindo veículos aguardando autorização do síndico.
        </p>
      )}

      <ResponsiveRecords
        mobile={vehicles.map((vehicle) => (
          <MobileRecordCard key={vehicle.id}>
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 text-base font-semibold leading-snug">
                {vehicle.brand} {vehicle.model}
              </p>
              <span
                className={`inline-flex shrink-0 rounded-md border px-2 py-0.5 text-xs font-medium ${getVehicleStatusBadgeClass(vehicle.status ?? VEHICLE_STATUS.APPROVED)}`}
              >
                {VEHICLE_STATUS_LABELS[vehicle.status ?? VEHICLE_STATUS.APPROVED]}
              </span>
            </div>
            {vehicle.color && (
              <p className="text-sm text-muted-foreground">{vehicle.color}</p>
            )}
            <MobileRecordRow label="Placa">
              {formatLicensePlate(vehicle.license_plate)}
            </MobileRecordRow>
            <MobileRecordRow label="TAG">{vehicle.tag_number ?? "—"}</MobileRecordRow>
            <MobileRecordRow label="Unidade">
              {formatUnitWithTower(vehicle.unit)}
            </MobileRecordRow>
            {vehicle.photo_url && (
              <MobileRecordRow label="Foto">
                <div className="relative h-16 w-16 overflow-hidden rounded-md border bg-muted">
                  <Image
                    src={toProtectedUploadSrc(vehicle.photo_url)}
                    alt={`${vehicle.brand} ${vehicle.model}`}
                    fill
                    className="object-cover"
                    unoptimized
                  />
                </div>
              </MobileRecordRow>
            )}
            <Button className="mt-1 w-full min-h-11" variant="outline" asChild>
              <Link href={`/app/${condoSlug}/vehicles/${vehicle.id}`}>
                {access.permissions.canManageVehicles ? "Editar" : "Detalhes"}
              </Link>
            </Button>
          </MobileRecordCard>
        ))}
        desktop={
          <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40">
                <tr>
                  <th className="px-4 py-3 text-left font-medium">Foto</th>
                  <th className="px-4 py-3 text-left font-medium">Veículo</th>
                  <th className="px-4 py-3 text-left font-medium">Placa</th>
                  <th className="px-4 py-3 text-left font-medium">TAG</th>
                  <th className="px-4 py-3 text-left font-medium">Status</th>
                  <th className="px-4 py-3 text-left font-medium">Unidade</th>
                  <th className="px-4 py-3 text-right font-medium">Ações</th>
                </tr>
              </thead>
              <tbody>
                {vehicles.map((vehicle) => (
                  <tr key={vehicle.id} className="border-b last:border-0">
                    <td className="px-4 py-3">
                      {vehicle.photo_url ? (
                        <div className="relative h-10 w-10 overflow-hidden rounded-md border bg-muted">
                          <Image
                            src={toProtectedUploadSrc(vehicle.photo_url)}
                            alt={`${vehicle.brand} ${vehicle.model}`}
                            fill
                            className="object-cover"
                            unoptimized
                          />
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-medium">
                      {vehicle.brand} {vehicle.model}
                      {vehicle.color ? (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {vehicle.color}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">{formatLicensePlate(vehicle.license_plate)}</td>
                    <td className="px-4 py-3 text-muted-foreground">{vehicle.tag_number ?? "—"}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-medium ${getVehicleStatusBadgeClass(vehicle.status ?? VEHICLE_STATUS.APPROVED)}`}
                      >
                        {VEHICLE_STATUS_LABELS[vehicle.status ?? VEHICLE_STATUS.APPROVED]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {formatUnitWithTower(vehicle.unit)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button variant="ghost" size="sm" asChild>
                        <Link href={`/app/${condoSlug}/vehicles/${vehicle.id}`}>
                          {access.permissions.canManageVehicles ? "Editar" : "Detalhes"}
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        }
      />
    </div>
  );
}

export default async function VehiclesPage({ params, searchParams }: VehiclesPageProps) {
  const { condoSlug } = await params;
  const { status } = await searchParams;

  return (
    <div className="space-y-6">
      <Suspense fallback={<div className="h-16 animate-pulse rounded-lg bg-muted" />}>
        <VehiclesHeader condoSlug={condoSlug} />
      </Suspense>

      <Suspense fallback={<TableSkeleton rows={5} cols={6} />}>
        <VehiclesContent condoSlug={condoSlug} status={status} />
      </Suspense>
    </div>
  );
}
