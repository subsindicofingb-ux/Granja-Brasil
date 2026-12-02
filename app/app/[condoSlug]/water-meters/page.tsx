import Link from "next/link";
import { requireCondoPermission } from "@/lib/auth/access";
import { formatCondominiumDisplayName, isGeneralCondominium } from "@/lib/condominiums/display";
import { resolveDoormanOperationalPanel } from "@/lib/condominiums/doorman-panel";
import { listWaterMeterCondominiumPanels } from "@/lib/services/water-meters";
import { formatWaterMeterReadingValue } from "@/lib/water-meters/format";
import { WaterMeterCondoSection } from "@/components/doorman/water-meter-condo-section";
import { ErrorAlert, SuccessAlert } from "@/components/shared/feedback";
import { PageHeader } from "@/components/shared/page-shell";
import { Button } from "@/components/ui/button";

interface WaterMetersPageProps {
  params: Promise<{ condoSlug: string }>;
  searchParams: Promise<{ registrado?: string; alerta?: string; condominium?: string }>;
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export default async function WaterMetersPage({
  params,
  searchParams,
}: WaterMetersPageProps) {
  const { condoSlug } = await params;
  const { registrado, alerta, condominium: highlightedSlug } = await searchParams;

  const access = await requireCondoPermission(
    condoSlug,
    (ctx) => ctx.permissions.canManageWaterMeters || ctx.permissions.canViewWaterMeters,
  );

  const canManageWaterMeters = access.permissions.canManageWaterMeters;

  if (isGeneralCondominium(condoSlug)) {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <ErrorAlert message="Leituras de hidrômetro são registradas nos condomínios filhos." />
        <Button variant="outline" asChild>
          <Link href={`/app/${condoSlug}`}>Voltar</Link>
        </Button>
      </div>
    );
  }

  const panelResult = await resolveDoormanOperationalPanel(condoSlug);
  if (!panelResult.ok) {
    return <ErrorAlert message={panelResult.error} title="Erro ao carregar hidrômetros" />;
  }

  const blockPanel = panelResult.data.mode === "block" ? panelResult.data.panel : null;
  const targets = blockPanel?.condominiums.length
    ? blockPanel.condominiums
    : [access.condominium];

  const panelsResult = await listWaterMeterCondominiumPanels(
    targets.map((condominium) => ({
      id: condominium.id,
      name: formatCondominiumDisplayName(condominium.name, condominium.slug),
      slug: condominium.slug,
    })),
    { serviceRole: true },
  );

  if (!panelsResult.ok) {
    return <ErrorAlert message={panelsResult.error} title="Erro ao carregar hidrômetros" />;
  }

  const panels = panelsResult.data;
  const multipleTowers = panels.length > 1;
  const highlightedPanel = panels.find(
    (panel) => panel.condominiumSlug === highlightedSlug?.trim().toLowerCase(),
  );
  const alertPanel = highlightedPanel?.summary.activeAlert
    ? highlightedPanel
    : (panels.find((panel) => panel.summary.activeAlert) ?? null);

  const pageDescription = blockPanel
    ? `Leituras e coleta das torres do bloco ${blockPanel.block.label} na mesma tela.`
    : canManageWaterMeters
      ? "Leitura diária acumulada, consumo do dia e alertas de gasto anormal."
      : "Consulte as leituras registradas pela portaria, consumo diário e alertas.";

  return (
    <div className={`mx-auto space-y-6 ${multipleTowers ? "max-w-6xl" : "max-w-3xl"}`}>
      {registrado === "1" && (
        <SuccessAlert
          message={
            highlightedPanel
              ? `Leitura de ${highlightedPanel.condominiumName} registrada com sucesso.`
              : "Leitura registrada com sucesso."
          }
        />
      )}
      {alerta === "1" && alertPanel?.summary.activeAlert && (
        <ErrorAlert
          title={
            multipleTowers
              ? `Consumo acima da média · ${alertPanel.condominiumName}`
              : "Consumo acima da média"
          }
          message={`Consumo de ${formatWaterMeterReadingValue(alertPanel.summary.activeAlert.daily_consumption)} m³ está ${alertPanel.summary.activeAlert.excess_percent.toFixed(1)}% acima da média (${formatWaterMeterReadingValue(alertPanel.summary.activeAlert.average_consumption)} m³/dia). Portaria e síndico foram alertados.`}
        />
      )}

      <PageHeader title="Hidrômetros" description={pageDescription} />

      <div className={multipleTowers ? "grid items-start gap-6 lg:grid-cols-2" : "space-y-6"}>
        {panels.map((panel) => (
          <WaterMeterCondoSection
            key={panel.condominiumId}
            condoSlug={condoSlug}
            panel={panel}
            canManage={canManageWaterMeters}
            defaultDate={todayIsoDate()}
            showCondominiumName={multipleTowers}
            compactHistory={multipleTowers}
          />
        ))}
      </div>

      <Button variant="outline" asChild>
        <Link href={`/app/${condoSlug}`}>Voltar ao painel</Link>
      </Button>
    </div>
  );
}
