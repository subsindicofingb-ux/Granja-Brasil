import Link from "next/link";
import { redirect } from "next/navigation";
import { requireCondoPermission } from "@/lib/auth/access";
import { loadNotificationAudience } from "@/lib/notifications/audience";
import { UnitNotificationForm } from "@/components/notifications/unit-notification-form";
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
  const severalTowers = audience.condominiums.length > 1 || new Set(audience.units.map((unit) => unit.tower.id)).size > 1;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title="Nova notificação"
        description={
          severalTowers
            ? "Escolha a unidade em qualquer torre. A mensagem vai ao responsável, ou ao inquilino ou proprietário."
            : "Notifique uma unidade do condomínio. A mensagem vai ao responsável, ou ao inquilino ou proprietário."
        }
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
          />
        </CardContent>
      </Card>

      <Button variant="outline" asChild>
        <Link href={`/app/${condoSlug}/notifications`}>Voltar</Link>
      </Button>
    </div>
  );
}
