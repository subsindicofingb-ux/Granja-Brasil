import type { AnnouncementRecord } from "@/lib/announcements/types";
import { ROLES, type Role } from "@/lib/constants";

export type AnnouncementViewContext = {
  condominiumId: string;
  profileId: string;
  /** Síndico/admin — falso para portaria (não vê conversas privadas síndico↔morador). */
  isStaff: boolean;
  /** Portaria não vê o mural do condomínio: só o que enviou ou o que foi dirigido a ela. */
  hidePrivateConversations?: boolean;
};

export function buildAnnouncementViewContext(input: {
  condominiumId: string;
  profileId: string;
  role: Role;
  canManageAnnouncements: boolean;
}): AnnouncementViewContext {
  return {
    condominiumId: input.condominiumId,
    profileId: input.profileId,
    isStaff: input.canManageAnnouncements && input.role !== ROLES.DOORMAN,
    hidePrivateConversations: input.role === ROLES.DOORMAN,
  };
}

function announcementHasTargetProfiles(
  announcement: Pick<AnnouncementRecord, "target_profile_id">,
  targetProfileIds: string[],
): boolean {
  return Boolean(announcement.target_profile_id) || targetProfileIds.length > 0;
}

/** Aviso dirigido a pessoas escolhidas. Não entra no mural compartilhado. */
export function isDirectMessageAnnouncement(
  announcement: Pick<AnnouncementRecord, "target_profile_id"> & {
    target_profile_ids?: string[];
  },
): boolean {
  return announcementHasTargetProfiles(
    announcement,
    announcement.target_profile_ids ?? [],
  );
}

function announcementTargetsProfile(
  announcement: Pick<AnnouncementRecord, "target_profile_id">,
  targetProfileIds: string[],
  profileId: string,
): boolean {
  if (announcement.target_profile_id === profileId) {
    return true;
  }

  return targetProfileIds.includes(profileId);
}

/**
 * Defesa em profundidade: restringe avisos ao condomínio/contexto atual.
 */
export function isAnnouncementVisibleInContext(
  announcement: Pick<
    AnnouncementRecord,
    | "condominium_id"
    | "target_condominium_id"
    | "target_condominium_staff_only"
    | "target_profile_id"
    | "staff_only"
    | "created_by"
  >,
  context: AnnouncementViewContext,
  granjaCondominiumId: string | null,
  targetProfileIds: string[] = [],
): boolean {
  const isGranjaSource =
    granjaCondominiumId !== null && announcement.condominium_id === granjaCondominiumId;
  const isLocalToContext = announcement.condominium_id === context.condominiumId;
  const isGranjaContext = granjaCondominiumId !== null && context.condominiumId === granjaCondominiumId;
  const addressedToViewer =
    announcement.created_by === context.profileId ||
    announcementTargetsProfile(announcement, targetProfileIds, context.profileId);

  if (context.hidePrivateConversations) {
    return addressedToViewer;
  }

  // Destinatário específico: só quem recebeu e quem escreveu. Nenhuma equipe vê.
  if (announcementHasTargetProfiles(announcement, targetProfileIds)) {
    return addressedToViewer;
  }

  if (announcement.staff_only) {
    if (announcement.created_by === context.profileId) {
      return true;
    }

    if (announcementTargetsProfile(announcement, targetProfileIds, context.profileId)) {
      return true;
    }

    if (!context.isStaff) {
      return false;
    }

    // Morador → Granja: visível só na administração Granja.
    if (isGranjaSource && announcement.target_condominium_id) {
      return isGranjaContext;
    }

    // Morador → síndico local: visível só no condomínio de origem (Granja não vê).
    if (isLocalToContext) {
      return true;
    }

    return false;
  }

  if (announcement.target_condominium_id) {
    const syndicOnly = announcement.target_condominium_staff_only !== false;

    if (!syndicOnly) {
      if (context.condominiumId === announcement.target_condominium_id) {
        return true;
      }

      if (context.isStaff && isGranjaSource && isGranjaContext) {
        return true;
      }

      if (context.isStaff && announcement.target_condominium_id === context.condominiumId) {
        return true;
      }

      return false;
    }

    if (!context.isStaff) {
      return false;
    }

    if (isGranjaSource && isGranjaContext) {
      return true;
    }

    return announcement.target_condominium_id === context.condominiumId;
  }

  if (isLocalToContext) {
    return true;
  }

  return false;
}

export function filterAnnouncementsForContext<T extends Pick<
  AnnouncementRecord,
  | "condominium_id"
  | "target_condominium_id"
  | "target_condominium_staff_only"
  | "target_profile_id"
  | "staff_only"
  | "created_by"
  | "parent_id"
> & { target_profile_ids?: string[] }>(
  announcements: T[],
  context: AnnouncementViewContext,
  granjaCondominiumId: string | null,
): T[] {
  const roots = announcements.filter((announcement) => !announcement.parent_id);

  return roots.filter((announcement) =>
    isAnnouncementVisibleInContext(
      announcement,
      context,
      granjaCondominiumId,
      announcement.target_profile_ids ?? [],
    ),
  );
}
