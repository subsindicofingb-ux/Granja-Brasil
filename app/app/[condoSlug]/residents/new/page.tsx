import Link from "next/link";
import { requireCondoPermission } from "@/lib/auth/access";
import { isCommercialCondominium } from "@/lib/condominiums/commercial";
import { isGeneralCondominium } from "@/lib/condominiums/display";
import type { ResidentType } from "@/lib/constants";
import { resolveDoormanOperationalPanel } from "@/lib/condominiums/doorman-panel";
import { loadGeneralCondoPanelData } from "@/lib/condominiums/general-condo-data";
import { listUnitsByCondominium } from "@/lib/services/units";
import {
  listActiveAccessDevicesForCondominium,
  loadActiveAccessDevicesByCondominiumIds,
} from "@/lib/services/resident-access-grants";
import { suggestDefaultAccessDeviceIdsFromOptions } from "@/lib/access-devices/suggested-grants";
import { ErrorAlert } from "@/components/shared/feedback";
import { PageHeader } from "@/components/shared/page-shell";
import { ResidentForm } from "@/components/residents/resident-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { isValidUuid } from "@/lib/utils";

interface NewResidentPageProps {
  params: Promise<{ condoSlug: string }>;
  searchParams: Promise<{ unit?: string; condominium?: string; type?: string }>;
}

export default async function NewResidentPage({ params, searchParams }: NewResidentPageProps) {
  const { condoSlug } = await params;
  const { unit: preselectedUnit, condominium: preselectedCondominiumSlug, type } =
    await searchParams;
  const preselectedUnitId = isValidUuid(preselectedUnit) ? preselectedUnit : undefined;
  const isGeneralCondo = isGeneralCondominium(condoSlug);

  const access = await requireCondoPermission(
    condoSlug,
    (ctx) => ctx.permissions.canManageResidents,
    { redirectTo: `/app/${condoSlug}/residents` },
  );
  const commercial = isCommercialCondominium(access.condominium);
  const requestedType = (
    ["employee", "owner", "tenant", "dependent", "responsible"] as const
  ).includes(type as "employee" | "owner" | "tenant" | "dependent" | "responsible")
    ? (type as ResidentType)
    : undefined;
  const commercialType = commercial
    ? requestedType === "owner" || requestedType === "tenant" || requestedType === "employee"
      ? requestedType
      : "employee"
    : undefined;

  if (isGeneralCondo) {
    const panelResult = await loadGeneralCondoPanelData({
      condominiumSlug: preselectedCondominiumSlug?.trim().toLowerCase(),
    });

    if (!panelResult.ok) {
      return (
        <div className="mx-auto max-w-lg space-y-4">
          <ErrorAlert message={panelResult.error} />
          <Button variant="outline" asChild>
            <Link href={`/app/${condoSlug}/residents`}>Voltar</Link>
          </Button>
        </div>
      );
    }

    return (
      <div className="mx-auto max-w-lg space-y-6">
        <PageHeader
          title="Novo morador"
          description="Cadastre um morador vinculado a uma unidade."
        />

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Dados do morador</CardTitle>
          </CardHeader>
          <CardContent>
            <ResidentForm
              condoSlug={condoSlug}
              units={panelResult.data.units}
              condominiumNamesById={panelResult.data.condominiumNamesById}
              mode="create"
              defaultValues={{ unitId: preselectedUnitId, type: requestedType ?? "owner" }}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  const panelResult = await resolveDoormanOperationalPanel(condoSlug);
  if (!panelResult.ok) {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <ErrorAlert message={panelResult.error} />
        <Button variant="outline" asChild>
          <Link href={`/app/${condoSlug}/residents`}>Voltar</Link>
        </Button>
      </div>
    );
  }

  if (panelResult.data.mode === "block") {
    const { panel } = panelResult.data;
    const accessDevicesResult = await loadActiveAccessDevicesByCondominiumIds(
      panel.condominiums.map((condominium) => condominium.id),
    );
    const accessDevicesByCondominiumId = accessDevicesResult.ok
      ? accessDevicesResult.data
      : {};

    return (
      <div className="mx-auto max-w-lg space-y-6">
        <PageHeader
          title="Novo morador"
          description={`Cadastre um morador vinculado a uma unidade do bloco ${panel.block.label}.`}
        />

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Dados do morador</CardTitle>
          </CardHeader>
          <CardContent>
            <ResidentForm
              condoSlug={condoSlug}
              units={panel.units}
              condominiumNamesById={panel.condominiumNamesById}
              mode="create"
              accessDevicesByCondominiumId={accessDevicesByCondominiumId}
              defaultValues={{ unitId: preselectedUnitId, type: requestedType ?? "owner" }}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  const unitsResult = await listUnitsByCondominium(access.condominium.id);
  const accessDevicesResult = await listActiveAccessDevicesForCondominium(access.condominium.id);
  const accessDevices = accessDevicesResult.ok ? accessDevicesResult.data : [];
  const defaultAccessDeviceIds = suggestDefaultAccessDeviceIdsFromOptions(accessDevices);

  if (!unitsResult.ok) {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <ErrorAlert message={unitsResult.error} />
        <Button variant="outline" asChild>
          <Link href={`/app/${condoSlug}/residents`}>Voltar</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg space-y-6">
        <PageHeader
          title={commercial ? "Nova pessoa" : "Novo morador"}
          description={
            commercial
              ? "Cadastre funcionário, proprietário ou locatário."
              : "Cadastre um morador vinculado a uma unidade."
          }
        />

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{commercial ? "Dados" : "Dados do morador"}</CardTitle>
          </CardHeader>
          <CardContent>
            <ResidentForm
              condoSlug={condoSlug}
              units={unitsResult.data}
              mode="create"
              commercial={commercial}
              accessDevices={accessDevices}
              defaultAccessDeviceIds={defaultAccessDeviceIds}
              defaultValues={{
                unitId: preselectedUnitId,
                type: commercial ? commercialType : (requestedType ?? "owner"),
              }}
            />
        </CardContent>
      </Card>
    </div>
  );
}
