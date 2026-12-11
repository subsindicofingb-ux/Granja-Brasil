import Link from "next/link";
import { redirect } from "next/navigation";
import { requireCondoPermission } from "@/lib/auth/access";
import { loadNotificationAudience } from "@/lib/notifications/audience";
import { getResidentTypeLabel } from "@/lib/residents/labels";
import { listResidentsByCondominium } from "@/lib/services/residents";
import {
  UnitNotificationForm,
  type NotificationRecipientOption,
} from "@/components/notifications/unit-notification-form";
import { ErrorAlert } from "@/components/shared/feedback";
import { PageHeader } from "@/components/shared/page-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface NewNotificationPageProps {
  params: Promise<{ condoSlug: string }>;
}

export default async function NewNotificationPage({ params }: NewNotificationPageProps) {
  const { condoSlug } = await params;
  const access = await requireCondoPermission(
    condoSlug,
    (ctx) => ctx.permissions.canSendUnitNotifications,
    { redirectTo: `/app/${condoSlug}/notifications` },
  );

  const audienceResult = await loadNotificationAudience(condoSlug, access.condominium.id);
  if (!audienceResult.ok) {
    redirect(`/app/${condoSlug}/notifications`);
  }

  const audience = audienceResult.data;
  const condominiumIds = [...new Set(audience.units.map((unit) => unit.tower.condominium_id))];
  const residentsResult =
    condominiumIds.length === 0
      ? { ok: true as const, data: [] }
      : await listResidentsByCondominium({
          condominiumIds,
          useAdmin: audience.useAdmin,
        });

  if (!residentsResult.ok) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <ErrorAlert message={residentsResult.error ?? "Não foi possível carregar as pessoas da unidade."} />
        <Button variant="outline" asChild>
          <Link href={`/app/${condoSlug}/notifications`}>Voltar</Link>
        </Button>
      </div>
    );
  }

  const recipients: NotificationRecipientOption[] = residentsResult.data
    .filter((resident) => !resident.occupancy_ended_at)
    .map((resident) => {
      const roles = [getResidentTypeLabel(resident.type)];
      if (resident.is_responsible && resident.type !== "responsible") {
        roles.push("Responsável");
      }

      const hasEmail = Boolean(resident.email?.includes("@"));

      return {
        id: resident.id,
        unitId: resident.unit_id,
        fullName: resident.full_name,
        roleLabel: roles.join(" · "),
        delivery: (resident.profile_id ? "app" : hasEmail ? "email" : "none") as NotificationRecipientOption["delivery"],
      };
    })
    .sort((left, right) => left.fullName.localeCompare(right.fullName, "pt-BR"));

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title="Nova notificação"
        description="Correspondência sigilosa. Escolha a unidade e, em seguida, a pessoa que vai receber. Ninguém mais da unidade recebe a mensagem."
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Dados da notificação</CardTitle>
        </CardHeader>
        <CardContent>
          <UnitNotificationForm
            condoSlug={condoSlug}
            condominiums={audience.condominiums}
            units={audience.units}
            condominiumNamesById={audience.condominiumNamesById}
            recipients={recipients}
          />
        </CardContent>
      </Card>

      <Button variant="outline" asChild>
        <Link href={`/app/${condoSlug}/notifications`}>Voltar</Link>
      </Button>
    </div>
  );
}
