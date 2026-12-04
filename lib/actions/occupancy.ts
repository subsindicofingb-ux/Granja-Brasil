"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCondoAccess } from "@/lib/auth/access";
import type { AuthActionState } from "@/lib/auth/types";
import { ROLES } from "@/lib/constants";
import { isGeneralCondominium } from "@/lib/condominiums/display";
import { loadDoormanBlockPanelData } from "@/lib/condominiums/doorman-block-data";
import { isUnitOccupantType } from "@/lib/occupancy/occupant";
import { getResidentById } from "@/lib/services/residents";
import { closeOccupantHistory, type OccupancyChoice } from "@/lib/services/occupancy";

function revalidateOccupancyPaths(condoSlug: string, unitId: string, residentId?: string) {
  revalidatePath(`/app/${condoSlug}`);
  revalidatePath(`/app/${condoSlug}/residents`);
  revalidatePath(`/app/${condoSlug}/units/${unitId}`);
  revalidatePath(`/app/${condoSlug}/reservations`);
  revalidatePath(`/app/${condoSlug}/vehicles`);
  revalidatePath(`/app/${condoSlug}/announcements`);
  if (residentId) {
    revalidatePath(`/app/${condoSlug}/residents/${residentId}`);
  }
}

export async function endUnitOccupancyAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const residentId = String(formData.get("resident_id") ?? "");
  const choice = String(formData.get("occupancy_choice") ?? "");

  if (choice !== "archive" && choice !== "purge") {
    return {
      error: "Escolha se o cadastro e o histórico serão apagados ou guardados para a administração.",
    };
  }

  const access = await requireCondoAccess(condoSlug);

  if (access.role !== ROLES.SYNDIC && access.role !== ROLES.SUPER_ADMIN) {
    return { error: "Somente o síndico ou a Granja podem encerrar a ocupação." };
  }

  if (!access.permissions.canManageResidents) {
    return { error: "Sem permissão para encerrar a ocupação." };
  }

  const isGeneralCondo = isGeneralCondominium(condoSlug);
  const blockPanelResult = !isGeneralCondo ? await loadDoormanBlockPanelData(condoSlug) : null;
  const blockPanel = blockPanelResult?.ok ? blockPanelResult.data : null;

  const residentResult = await getResidentById(residentId, {
    condominiumId: blockPanel || isGeneralCondo ? undefined : access.condominium.id,
  });

  if (!residentResult.ok) {
    return { error: residentResult.error };
  }

  const resident = residentResult.data;
  const residentCondominiumId = resident.unit.tower.condominium_id;

  if (
    blockPanel &&
    !blockPanel.condominiums.some((condominium) => condominium.id === residentCondominiumId)
  ) {
    return { error: "Morador inválido para este bloco." };
  }

  if (!isUnitOccupantType(resident.type)) {
    return { error: "Encerrar ocupação vale para proprietário e inquilino." };
  }

  const result = await closeOccupantHistory({
    resident,
    choice: choice as OccupancyChoice,
    removeFromUnit: true,
  });

  if (!result.ok) {
    return { error: result.error };
  }

  revalidateOccupancyPaths(condoSlug, resident.unit_id, choice === "archive" ? resident.id : undefined);
  redirect(`/app/${condoSlug}/units/${resident.unit_id}`);
}
