import Link from "next/link";
import {
  ArrowRight,
  CalendarDays,
  Car,
  ClipboardList,
  Droplets,
  Megaphone,
  MessageSquarePlus,
  Package,
  Users,
} from "lucide-react";
import type { AnnouncementWithDetails } from "@/lib/announcements/types";
import type { getRolePermissions } from "@/lib/auth/roles";
import type { ReservationWithDetails } from "@/lib/reservations/types";
import {
  EMPTY_WATER_METER_SUMMARY,
  type WaterMeterCondominiumPanel,
} from "@/lib/water-meters/types";
import { formatWaterMeterReadingValue } from "@/lib/water-meters/format";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/utils";

type DoormanPermissions = ReturnType<typeof getRolePermissions>;

export type DoormanDashboardProps = {
  condoSlug: string;
  condominiumName: string;
  blockLabel?: string;
  permissions: DoormanPermissions;
  upcomingReservations: ReservationWithDetails[];
  recentAnnouncements: AnnouncementWithDetails[];
  unreadAnnouncementIds: string[];
  pendingCorrespondenceCount: number;
  waterMeterPanels: WaterMeterCondominiumPanel[];
  isGranjaSource?: boolean;
  isCommercial?: boolean;
};

type QuickAction = {
  title: string;
  description: string;
  href: string;
  icon: typeof CalendarDays;
  accent: string;
};

export function DoormanDashboard({
  condoSlug,
  condominiumName,
  blockLabel,
  permissions,
  upcomingReservations,
  recentAnnouncements,
  unreadAnnouncementIds,
  pendingCorrespondenceCount,
  waterMeterPanels,
  isGranjaSource = false,
  isCommercial = false,
}: DoormanDashboardProps) {
  const base = `/app/${condoSlug}`;
  const unreadAnnouncementCount = unreadAnnouncementIds.length;
  const meterPanels =
    waterMeterPanels.length > 0
      ? waterMeterPanels
      : [
          {
            condominiumId: condoSlug,
            condominiumName,
            condominiumSlug: condoSlug,
            summary: EMPTY_WATER_METER_SUMMARY,
          },
        ];
  const multipleTowers = meterPanels.length > 1;
  const primarySummary = meterPanels[0]?.summary ?? EMPTY_WATER_METER_SUMMARY;
  const { latestReading, previousReading, averageConsumption } = primarySummary;
  const activeAlerts = meterPanels.flatMap((panel) =>
    panel.summary.activeAlert
      ? [{ condominiumName: panel.condominiumName, alert: panel.summary.activeAlert }]
      : [],
  );
  const activeAlert = activeAlerts[0]?.alert ?? null;

  const quickActions: QuickAction[] = [];

  if (!isCommercial && permissions.canManageReservations) {
    quickActions.push({
      title: "Nova reserva",
      description: "Agendar espaço comum do condomínio",
      href: `${base}/reservations/new`,
      icon: CalendarDays,
      accent: "border-sky-200 bg-sky-50 text-sky-900 hover:border-sky-300 hover:bg-sky-100/80",
    });
    quickActions.push({
      title: "Presença das aulas",
      description: "Conferir lista de presentes",
      href: `${base}/reservations?view=presenca`,
      icon: ClipboardList,
      accent: "border-emerald-200 bg-emerald-50 text-emerald-900 hover:border-emerald-300 hover:bg-emerald-100/80",
    });
  }

  if (permissions.canManageAnnouncements) {
    quickActions.push({
      title: "Novo aviso",
      description: "Comunicado para moradores do condomínio",
      href: `${base}/announcements/new`,
      icon: Megaphone,
      accent: "border-indigo-200 bg-indigo-50 text-indigo-900 hover:border-indigo-300 hover:bg-indigo-100/80",
    });
  }

  if (permissions.canSendAnnouncements) {
    quickActions.push({
      title: "Fale com o condomínio",
      description: "Granja Brasil ou morador individual",
      href: `${base}/announcements/doorman-contact`,
      icon: MessageSquarePlus,
      accent: "border-violet-200 bg-violet-50 text-violet-900 hover:border-violet-300 hover:bg-violet-100/80",
    });
  }

  if (permissions.canManageCorrespondence) {
    quickActions.push({
      title: "Correspondência",
      description:
        pendingCorrespondenceCount > 0
          ? `${pendingCorrespondenceCount} aguardando retirada`
          : "Avisar morador sobre encomendas",
      href: `${base}/correspondence/new`,
      icon: Package,
      accent:
        pendingCorrespondenceCount > 0
          ? "border-amber-300 bg-amber-50 text-amber-950 hover:border-amber-400 hover:bg-amber-100/80"
          : "border-amber-200 bg-amber-50 text-amber-900 hover:border-amber-300 hover:bg-amber-100/80",
    });
  }

  if (permissions.canConsultResidents) {
    quickActions.push({
      title: "Consultar moradores",
      description: "Ver moradores cadastrados nas unidades",
      href: `${base}/residents`,
      icon: Users,
      accent: "border-emerald-200 bg-emerald-50 text-emerald-900 hover:border-emerald-300 hover:bg-emerald-100/80",
    });
  }

  if (permissions.canRegisterResidentsWithApproval) {
    quickActions.push({
      title: "Cadastrar morador",
      description: "Cadastro com foto e liberação ControlID nos locais selecionados",
      href: `${base}/residents/registration-request`,
      icon: Users,
      accent: "border-teal-200 bg-teal-50 text-teal-900 hover:border-teal-300 hover:bg-teal-100/80",
    });
  }

  if (permissions.canConsultVehicles) {
    quickActions.push({
      title: "Consultar veículos",
      description: "Buscar placa e responsável na portaria",
      href: `${base}/vehicles/consult`,
      icon: Car,
      accent: "border-slate-200 bg-slate-50 text-slate-900 hover:border-slate-300 hover:bg-slate-100/80",
    });
  }

  if (permissions.canRegisterVehiclesWithApproval) {
    quickActions.push({
      title: "Cadastrar veículo",
      description: "Cadastro com foto e liberação ControlID",
      href: `${base}/vehicles/new`,
      icon: Car,
      accent: "border-blue-200 bg-blue-50 text-blue-900 hover:border-blue-300 hover:bg-blue-100/80",
    });
  }

  if (permissions.canManageWaterMeters) {
    quickActions.push({
      title: "Hidrômetros",
      description: activeAlert
        ? multipleTowers
          ? "Consumo acima da média em uma das torres"
          : "Consumo acima da média — verificar"
        : multipleTowers
          ? "Registrar leituras das torres"
          : "Registrar leitura diária",
      href: `${base}/water-meters`,
      icon: Droplets,
      accent: activeAlert
        ? "border-red-300 bg-red-50 text-red-950 hover:border-red-400 hover:bg-red-100/80"
        : "border-cyan-200 bg-cyan-50 text-cyan-900 hover:border-cyan-300 hover:bg-cyan-100/80",
    });
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border bg-gradient-to-br from-slate-50 via-white to-cyan-50 p-4 shadow-sm sm:p-6">
        <p className="text-base font-medium text-slate-600">Portaria</p>
        <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
          {blockLabel ?? condominiumName}
        </h2>
        <p className="mt-2 text-base leading-relaxed text-slate-700">
          {isGranjaSource
            ? "Correspondências nos condomínios e hidrômetros da Granja."
            : blockLabel
              ? "Leituras de água das torres nesta mesma tela."
              : "Reservas, correspondências e leitura de hidrômetros."}
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-white/80 bg-white/70 px-4 py-4 shadow-sm">
            <p className="text-sm font-medium text-slate-600">Próximas reservas</p>
            <p className="mt-1 text-3xl font-bold">{upcomingReservations.length}</p>
          </div>
          <div className="rounded-xl border border-white/80 bg-white/70 px-4 py-4 shadow-sm">
            <p className="text-sm font-medium text-slate-600">Avisos não lidos</p>
            <p className="mt-1 text-3xl font-bold">{unreadAnnouncementCount}</p>
          </div>
        </div>

        <div
          className={`mt-3 rounded-xl border px-4 py-4 shadow-sm ${
            activeAlert ? "border-red-300 bg-red-50 text-red-950" : "border-white/80 bg-white/70"
          }`}
        >
          <p className="text-base font-semibold">Consumo de água hoje</p>
          {multipleTowers ? (
            <div className="mt-3 space-y-3">
              {meterPanels.map((panel) => (
                <div key={panel.condominiumId} className="min-w-0">
                  <p className="text-base font-medium">{panel.condominiumName}</p>
                  <p
                    className={`mt-0.5 break-words text-2xl font-bold leading-tight ${
                      panel.summary.activeAlert ? "text-red-800" : ""
                    }`}
                  >
                    {panel.summary.latestReading?.daily_consumption != null
                      ? `${formatWaterMeterReadingValue(panel.summary.latestReading.daily_consumption)} m³`
                      : "—"}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 break-words text-3xl font-bold leading-tight">
              {latestReading?.daily_consumption != null
                ? `${formatWaterMeterReadingValue(latestReading.daily_consumption)} m³`
                : "—"}
            </p>
          )}
        </div>
      </section>

      {activeAlerts.map(({ condominiumName: towerName, alert }) => (
        <div
          key={`${towerName}-${alert.id}`}
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-4 text-base leading-relaxed text-red-950"
        >
          <p className="text-lg font-semibold">
            Alerta de água{multipleTowers ? ` · ${towerName}` : ""}
          </p>
          <p className="mt-2 break-words">
            Hoje: {formatWaterMeterReadingValue(alert.daily_consumption)} m³
          </p>
          <p className="mt-1 break-words">
            Média recente: {formatWaterMeterReadingValue(alert.average_consumption)} m³ por dia
          </p>
        </div>
      ))}

      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">Operações rápidas</h3>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {quickActions.map((action) => {
            const Icon = action.icon;

            return (
              <Link
                key={action.href}
                href={action.href}
                className={`group flex min-h-16 items-start gap-3 rounded-xl border p-4 transition-colors ${action.accent}`}
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-white/80 shadow-sm">
                  <Icon className="h-6 w-6" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-semibold">{action.title}</span>
                  <span className="mt-1 block text-base leading-snug opacity-80">{action.description}</span>
                  <ArrowRight className="mt-2 h-4 w-4 opacity-0 transition-opacity group-hover:opacity-100" />
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      {permissions.canManageWaterMeters && (
        <Card className={activeAlert ? "border-red-300" : undefined}>
          <CardHeader>
            <CardTitle className="text-base">Medição de hidrômetros</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {multipleTowers ? (
              <div className="grid gap-3 lg:grid-cols-2">
                {meterPanels.map((panel) => {
                  const reading = panel.summary.latestReading;
                  const previous = panel.summary.previousReading;

                  return (
                    <div
                      key={panel.condominiumId}
                      className={`space-y-2 rounded-lg border p-3 ${
                        panel.summary.activeAlert ? "border-red-300 bg-red-50/50" : ""
                      }`}
                    >
                      <p className="font-medium">{panel.condominiumName}</p>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="min-w-0">
                          <p className="text-muted-foreground">Última leitura</p>
                          <p className="break-words font-medium">
                            {reading
                              ? `${formatWaterMeterReadingValue(reading.reading_value)} m³`
                              : "Nenhuma registrada"}
                          </p>
                          {reading && (
                            <p className="text-sm text-muted-foreground">{reading.reading_date}</p>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-muted-foreground">Consumo do dia</p>
                          <p className="break-words font-medium">
                            {reading?.daily_consumption != null
                              ? `${formatWaterMeterReadingValue(reading.daily_consumption)} m³`
                              : "—"}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-muted-foreground">Média recente</p>
                          <p className="break-words font-medium">
                            {panel.summary.averageConsumption != null
                              ? `${formatWaterMeterReadingValue(panel.summary.averageConsumption)} m³/dia`
                              : "—"}
                          </p>
                        </div>
                      </div>
                      {previous && reading?.daily_consumption != null && (
                        <p className="text-xs text-muted-foreground">
                          Diferença em relação à leitura anterior ({previous.reading_date}):{" "}
                          {formatWaterMeterReadingValue(reading.daily_consumption)} m³
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <p className="text-muted-foreground">Última leitura</p>
                    <p className="font-medium">
                      {latestReading
                        ? `${formatWaterMeterReadingValue(latestReading.reading_value)} m³ · ${latestReading.reading_date}`
                        : "Nenhuma registrada"}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Consumo do dia</p>
                    <p className="font-medium">
                      {latestReading?.daily_consumption != null
                        ? `${formatWaterMeterReadingValue(latestReading.daily_consumption)} m³`
                        : "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Média recente</p>
                    <p className="font-medium">
                      {averageConsumption != null
                        ? `${formatWaterMeterReadingValue(averageConsumption)} m³/dia`
                        : "—"}
                    </p>
                  </div>
                </div>
                {previousReading && latestReading?.daily_consumption != null && (
                  <p className="text-xs text-muted-foreground">
                    Diferença em relação à leitura anterior ({previousReading.reading_date}):{" "}
                    {formatWaterMeterReadingValue(latestReading.daily_consumption)} m³
                  </p>
                )}
              </>
            )}
            <Link href={`${base}/water-meters`} className="inline-flex text-sm font-medium text-primary hover:underline">
              Registrar ou consultar leituras
            </Link>
          </CardContent>
        </Card>
      )}

      {recentAnnouncements.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Avisos recentes</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {recentAnnouncements.slice(0, 5).map((announcement) => {
              const isUnread = unreadAnnouncementIds.includes(announcement.id);

              return (
                <Link
                  key={announcement.id}
                  href={`${base}/announcements/${announcement.id}`}
                  className="block rounded-lg border p-3 transition-colors hover:bg-muted/20"
                >
                  <div className="flex items-center gap-2">
                    <p className="font-medium">{announcement.title}</p>
                    {isUnread && <Badge className="bg-sky-600 hover:bg-sky-600">Novo</Badge>}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {formatDateTime(announcement.published_at ?? announcement.created_at)}
                  </p>
                </Link>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
