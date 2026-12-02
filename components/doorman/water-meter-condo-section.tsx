import type { WaterMeterCondominiumPanel } from "@/lib/water-meters/types";
import { formatWaterMeterReadingValue } from "@/lib/water-meters/format";
import { WaterMeterReadingEditForm } from "@/components/doorman/water-meter-reading-edit-form";
import { WaterMeterReadingForm } from "@/components/doorman/water-meter-reading-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/utils";

function formatConsumption(value: number | null | undefined): string {
  return value == null ? "—" : `${formatWaterMeterReadingValue(value)} m³`;
}

interface WaterMeterCondoSectionProps {
  condoSlug: string;
  panel: WaterMeterCondominiumPanel;
  canManage: boolean;
  defaultDate: string;
  showCondominiumName: boolean;
  compactHistory?: boolean;
}

export function WaterMeterCondoSection({
  condoSlug,
  panel,
  canManage,
  defaultDate,
  showCondominiumName,
  compactHistory = false,
}: WaterMeterCondoSectionProps) {
  const { summary } = panel;

  return (
    <section className="space-y-4">
      {showCondominiumName && (
        <h2 className="text-lg font-semibold tracking-tight">{panel.condominiumName}</h2>
      )}

      <Card className={summary.activeAlert ? "border-red-300 bg-red-50/30" : undefined}>
        <CardHeader>
          <CardTitle className="text-base">
            {showCondominiumName ? `Resumo · ${panel.condominiumName}` : "Resumo"}
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm sm:grid-cols-3">
          <div>
            <p className="text-muted-foreground">Última leitura</p>
            <p className="font-medium">{formatConsumption(summary.latestReading?.reading_value)}</p>
            {summary.latestReading && (
              <p className="text-xs text-muted-foreground">{summary.latestReading.reading_date}</p>
            )}
          </div>
          <div>
            <p className="text-muted-foreground">Consumo do dia</p>
            <p className="font-medium">
              {formatConsumption(summary.latestReading?.daily_consumption)}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Média recente</p>
            <p className="font-medium">
              {summary.averageConsumption != null
                ? `${formatWaterMeterReadingValue(summary.averageConsumption)} m³/dia`
                : "—"}
            </p>
          </div>
        </CardContent>
      </Card>

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {showCondominiumName
                ? `Registrar leitura · ${panel.condominiumName}`
                : "Registrar leitura"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <WaterMeterReadingForm
              condoSlug={condoSlug}
              defaultDate={defaultDate}
              targetCondominiumId={panel.condominiumId}
              fieldKey={panel.condominiumId}
            />
          </CardContent>
        </Card>
      )}

      {summary.recentReadings.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nenhuma leitura registrada
          {showCondominiumName ? ` em ${panel.condominiumName}` : ""}.
        </p>
      )}

      {summary.recentReadings.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Histórico recente</CardTitle>
          </CardHeader>
          <CardContent
            className={
              compactHistory ? "max-h-80 space-y-3 overflow-y-auto pr-1" : "space-y-3"
            }
          >
            {summary.recentReadings.map((reading) => (
              <div key={reading.id} className="rounded-lg border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{reading.reading_date}</p>
                  <p>{formatWaterMeterReadingValue(reading.reading_value)} m³</p>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Consumo do dia: {formatConsumption(reading.daily_consumption)}
                  {reading.author && ` · ${reading.author.full_name}`}
                  {` · ${formatDateTime(reading.created_at)}`}
                </p>
                {canManage && (
                  <WaterMeterReadingEditForm
                    condoSlug={condoSlug}
                    readingId={reading.id}
                    readingValue={reading.reading_value}
                    targetCondominiumId={panel.condominiumId}
                  />
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
