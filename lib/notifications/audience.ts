import { isGeneralCondominium } from "@/lib/condominiums/display";
import { resolveDoormanOperationalPanel } from "@/lib/condominiums/doorman-panel";
import { listUnitsByCondominium, type UnitWithTower } from "@/lib/services/units";
import { serviceOk, type ServiceResult } from "@/lib/services/types";

export type NotificationAudience = {
  units: UnitWithTower[];
  condominiums: Array<{ id: string; name: string; slug: string }>;
  condominiumNamesById: Record<string, string>;
  allowedCondominiumIds: string[];
  /** Bloco com mais de um condomínio: a leitura precisa ignorar o RLS de um único prédio. */
  useAdmin: boolean;
};

export function notificationInAudience(
  notification: { source_condominium_id: string; target_condominium_id: string },
  allowedCondominiumIds: string[],
): boolean {
  return (
    allowedCondominiumIds.includes(notification.source_condominium_id) ||
    allowedCondominiumIds.includes(notification.target_condominium_id)
  );
}

export async function loadNotificationAudience(
  condoSlug: string,
  currentCondominiumId: string,
): Promise<ServiceResult<NotificationAudience>> {
  const panelResult = await resolveDoormanOperationalPanel(condoSlug);
  if (!panelResult.ok) {
    return panelResult;
  }

  if (panelResult.data.mode === "granja") {
    const { panel } = panelResult.data;
    const condominiums = panel.condominiums.filter(
      (condominium) => !isGeneralCondominium(condominium.slug),
    );
    const childIds = condominiums.map((condominium) => condominium.id);

    return serviceOk({
      units: panel.units.filter((unit) => childIds.includes(unit.tower.condominium_id)),
      condominiums,
      condominiumNamesById: panel.condominiumNamesById,
      allowedCondominiumIds: [currentCondominiumId, ...childIds],
      useAdmin: false,
    });
  }

  if (panelResult.data.mode === "block") {
    const { panel } = panelResult.data;
    const condominiums = panel.condominiums;

    return serviceOk({
      units: panel.units,
      condominiums,
      condominiumNamesById: panel.condominiumNamesById,
      allowedCondominiumIds: condominiums.map((condominium) => condominium.id),
      useAdmin: condominiums.length > 1,
    });
  }

  const unitsResult = await listUnitsByCondominium(currentCondominiumId);
  if (!unitsResult.ok) {
    return unitsResult;
  }

  return serviceOk({
    units: unitsResult.data,
    condominiums: [],
    condominiumNamesById: {},
    allowedCondominiumIds: [currentCondominiumId],
    useAdmin: false,
  });
}
