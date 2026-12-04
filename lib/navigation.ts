import type { CondoAccess } from "@/lib/auth/types";
import {
  canAccessCategoryNav,
  type PermissionCategoryId,
} from "@/lib/auth/permission-matrix";
import { isCommercialCondominium } from "@/lib/condominiums/commercial";
import { isGeneralCondominium } from "@/lib/condominiums/display";
import { NAV_ITEMS, ROLES, type NavItem } from "@/lib/constants";

export type { NavVisibleContext } from "@/lib/nav-types";

const NAV_CATEGORY_BY_HREF: Partial<Record<string, PermissionCategoryId>> = {
  "": "dashboard",
  "settings/registration-requests": "registration_requests",
  units: "structure",
  residents: "residents",
  vehicles: "vehicles",
  areas: "areas",
  reservations: "reservations",
  announcements: "announcements",
  correspondence: "correspondence",
  occurrences: "occurrences",
  "water-meters": "water_meters",
  notifications: "notifications",
  visitors: "visitors",
  settings: "condo_settings",
  "settings/access-devices": "access_devices",
};

function getManagePermissionForCategory(
  access: CondoAccess,
  category: PermissionCategoryId,
): boolean {
  const { permissions } = access;

  switch (category) {
    case "dashboard":
      return permissions.canViewDashboard;
    case "registration_requests":
      return permissions.canManageRegistrationRequests;
    case "structure":
      return permissions.canManageStructure;
    case "residents":
      return permissions.canManageResidents;
    case "vehicles":
      return permissions.canManageVehicles;
    case "areas":
      return permissions.canManageAreas;
    case "reservations":
      return permissions.canManageReservations || permissions.canApproveReservations;
    case "announcements":
      return permissions.canManageAnnouncements;
    case "correspondence":
      return permissions.canManageCorrespondence;
    case "occurrences":
      return permissions.canManageOccurrences;
    case "water_meters":
      return permissions.canManageWaterMeters;
    case "notifications":
      return permissions.canSendUnitNotifications;
    case "visitors":
      return permissions.canManageVisitorAuthorizations;
    case "members":
      return permissions.canManageMembers;
    case "access_devices":
      return permissions.canManageAccessDevices || permissions.canViewAccessDevices;
    case "condo_settings":
      return permissions.canManageCondo;
    default:
      return false;
  }
}

function hasCategoryNavAccess(access: CondoAccess, category: PermissionCategoryId): boolean {
  const managePermission = getManagePermissionForCategory(access, category);

  if (category === "residents") {
    return (
      canAccessCategoryNav(access, category, managePermission) ||
      access.permissions.canConsultResidents
    );
  }

  if (category === "vehicles") {
    return (
      canAccessCategoryNav(access, category, managePermission) ||
      access.permissions.canConsultVehicles ||
      access.permissions.canViewUnitVehicles
    );
  }

  if (category === "visitors") {
    return (
      canAccessCategoryNav(access, category, managePermission) ||
      access.permissions.canViewVisitorAuthorizations ||
      access.permissions.canConsultVisitorAuthorizations ||
      access.permissions.canRegisterVisitorAuthorizations
    );
  }

  if (category === "announcements") {
    return (
      canAccessCategoryNav(access, category, managePermission) ||
      access.permissions.canSendAnnouncements
    );
  }

  if (category === "notifications") {
    return (
      canAccessCategoryNav(access, category, managePermission) ||
      access.permissions.canViewUnitNotifications ||
      (access.role === ROLES.STAFF && access.permissions.canSendAnnouncements)
    );
  }

  if (category === "water_meters") {
    return (
      canAccessCategoryNav(access, category, managePermission) ||
      access.permissions.canViewWaterMeters
    );
  }

  if (category === "occurrences") {
    if (isGeneralCondominium(access.condominium.slug)) {
      return access.role === ROLES.SUPER_ADMIN || access.role === ROLES.ADMIN;
    }
    return (
      canAccessCategoryNav(access, category, managePermission) ||
      access.permissions.canViewOccurrences ||
      access.permissions.canRegisterOccurrences
    );
  }

  return canAccessCategoryNav(access, category, managePermission);
}

function isNavItemVisible(access: CondoAccess, item: NavItem): boolean {
  if (
    isCommercialCondominium(access.condominium) &&
    (item.href === "areas" || item.href === "reservations")
  ) {
    return false;
  }

  if (!item.visible) {
    return true;
  }

  const category = NAV_CATEGORY_BY_HREF[item.href];
  if (category) {
    return hasCategoryNavAccess(access, category);
  }

  return item.visible({
    permissions: access.permissions,
    role: access.role,
    categoryCrud: access.categoryCrud,
  });
}

export function getVisibleNavItems(access: CondoAccess): NavItem[] {
  const commercial = isCommercialCondominium(access.condominium);

  return NAV_ITEMS.filter((item) => isNavItemVisible(access, item)).map((item) => {
    if (commercial && item.href === "residents") {
      return { ...item, label: "Pessoas" };
    }

    return item;
  });
}
