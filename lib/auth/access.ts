import { redirect } from "next/navigation";
import type { Role } from "@/lib/constants";
import { isCommercialCondominium } from "@/lib/condominiums/commercial";
import { formatCondominiumDisplayName } from "@/lib/condominiums/display";
import { getDoormanBlockForCondominium } from "@/lib/condominiums/doorman-blocks";
import {
  appendMissingDoormanBlockEntries,
  groupAccessibleCondominiums,
  findMembershipForCondoSlug,
  membershipKeepsOwnCondominium,
} from "@/lib/auth/membership-groups";
import { setActiveCondoSlug } from "@/lib/auth/active-condo";
import { ensureProfile, getAuthUser, requireSession, isSuperAdmin } from "@/lib/auth/session";
import {
  PENDING_APPROVAL_PATH,
  userHasAppAccess,
} from "@/lib/auth/pending-approval";
import {
  applyPermissionMatrix,
  getAllCategoryCrudForRole,
} from "@/lib/auth/permission-matrix";
import {
  buildCondoAccess,
  type CondoAccess,
  type CondoSummary,
  type MembershipWithCondo,
} from "@/lib/auth/types";
import type { Profile } from "@/types";
import { loadPermissionMatrix } from "@/lib/services/permission-matrix";
import { ROLES } from "@/lib/constants";
import { isProfileUnitResponsible } from "@/lib/services/notifications";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";

type MembershipRow = {
  id: string;
  role: Role;
  condominium: {
    id: string;
    name: string;
    slug: string;
    is_commercial?: boolean | null;
  } | null;
};

export async function getUserMemberships(): Promise<MembershipWithCondo[]> {
  const user = await getAuthUser();
  if (!user || !isSupabaseConfigured()) {
    return [];
  }

  await ensureProfile(user);

  try {
    const supabase = await createClient();

    const { data, error } = await supabase
      .from("memberships")
      .select(
        `
      id,
      role,
      condominium:condominiums (
        id,
        name,
        slug,
        is_commercial
      )
    `,
      )
      .eq("profile_id", user.id)
      .order("created_at", { ascending: true });

    if (error || !data) {
      return [];
    }

    return (data as MembershipRow[])
      .filter((row): row is MembershipRow & { condominium: NonNullable<MembershipRow["condominium"]> } =>
        Boolean(row.condominium),
      )
      .map((row) => ({
        id: row.id,
        role: row.role,
        condominium: {
          id: row.condominium.id,
          slug: row.condominium.slug,
          name: formatCondominiumDisplayName(row.condominium.name, row.condominium.slug),
          isCommercial: isCommercialCondominium({
            name: row.condominium.name,
            slug: row.condominium.slug,
            isCommercial: row.condominium.is_commercial,
          }),
        },
      }));
  } catch {
    return [];
  }
}

type CondominiumCatalogRow = {
  id: string;
  name: string;
  slug: string;
  is_commercial?: boolean | null;
};

async function loadCondominiumCatalogForSuperAdmin(): Promise<CondominiumCatalogRow[]> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("condominiums")
      .select("id, name, slug, is_commercial")
      .order("name");

    if (!error && data) {
      return data;
    }
  } catch {
    // Service role indisponível — tenta leitura via sessão autenticada.
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("condominiums")
      .select("id, name, slug, is_commercial")
      .order("name");

    if (!error && data) {
      return data;
    }
  } catch {
    return [];
  }

  return [];
}

export async function getAccessibleCondominiums(): Promise<MembershipWithCondo[]> {
  const memberships = await getUserMemberships();
  const superAdmin = await isSuperAdmin();

  if (!superAdmin) {
    return groupAccessibleCondominiums(memberships);
  }

  const condominiums = await loadCondominiumCatalogForSuperAdmin();
  if (condominiums.length === 0) {
    return groupAccessibleCondominiums(memberships);
  }

  const bySlug = new Map<string, MembershipWithCondo>();

  for (const membership of memberships) {
    bySlug.set(membership.condominium.slug, membership);
  }

  for (const condominium of condominiums) {
    if (!bySlug.has(condominium.slug)) {
      bySlug.set(condominium.slug, {
        id: `super-admin-${condominium.id}`,
        role: "super_admin",
        condominium: {
          id: condominium.id,
          slug: condominium.slug,
          name: formatCondominiumDisplayName(condominium.name, condominium.slug),
          isCommercial: isCommercialCondominium({
            name: condominium.name,
            slug: condominium.slug,
            isCommercial: condominium.is_commercial,
          }),
        },
      });
    }
  }

  const grouped = groupAccessibleCondominiums(Array.from(bySlug.values()));

  return appendMissingDoormanBlockEntries(grouped, condominiums, "super_admin");
}

async function resolveEffectiveAccess(input: {
  membershipId: string | null;
  role: Role;
  condominium: CondoSummary;
  profile: Profile;
  email: string;
}): Promise<CondoAccess> {
  const matrix = await loadPermissionMatrix();
  const permissions = applyPermissionMatrix(input.role, matrix);
  const categoryCrud = getAllCategoryCrudForRole(input.role, matrix);

  return buildCondoAccess({
    ...input,
    permissions,
    categoryCrud,
  });
}

async function enrichCondoAccess(access: CondoAccess): Promise<CondoAccess> {
  if (access.role !== ROLES.RESIDENT) {
    return access;
  }

  const isResponsible = await isProfileUnitResponsible({
    profileId: access.profile.id,
    condominiumId: access.condominium.id,
  });

  if (!isResponsible) {
    return access;
  }

  return {
    ...access,
    permissions: {
      ...access.permissions,
      canViewUnitNotifications: true,
    },
  };
}

export async function getCondoAccess(slug: string): Promise<CondoAccess | null> {
  const session = await getSessionForAccess();
  if (!session) {
    return null;
  }

  const { user, profile } = session;
  const memberships = await getUserMemberships();
  let targetBlock = getDoormanBlockForCondominium({ slug, name: slug });

  if (!targetBlock) {
    try {
      const supabase = await createClient();
      const { data: condominium } = await supabase
        .from("condominiums")
        .select("slug, name")
        .eq("slug", slug)
        .maybeSingle();

      if (condominium) {
        targetBlock = getDoormanBlockForCondominium(condominium);
      }
    } catch {
      // Ignora falha ao resolver bloco do condomínio alvo.
    }
  }

  const membership = findMembershipForCondoSlug(memberships, slug, targetBlock);

  if (membership) {
    const displayCondominium =
      targetBlock &&
      !membershipKeepsOwnCondominium(membership.role) &&
      getDoormanBlockForCondominium(membership.condominium)
        ? { ...membership.condominium, name: targetBlock.label }
        : membership.condominium;

    return enrichCondoAccess(
      await resolveEffectiveAccess({
        membershipId: membership.id,
        role: membership.role,
        condominium: displayCondominium,
        profile,
        email: user.email ?? "",
      }),
    );
  }

  const superAdmin = await isSuperAdmin();
  if (!superAdmin) {
    return null;
  }

  try {
    const supabase = await createClient();
      const { data: condominium } = await supabase
        .from("condominiums")
        .select("id, name, slug, is_commercial")
        .eq("slug", slug)
        .maybeSingle();

    if (!condominium) {
      return null;
    }

    return enrichCondoAccess(
      await resolveEffectiveAccess({
        membershipId: null,
        role: "super_admin",
        condominium: {
          id: condominium.id,
          slug: condominium.slug,
          name: formatCondominiumDisplayName(condominium.name, condominium.slug),
          isCommercial: isCommercialCondominium({
            name: condominium.name,
            slug: condominium.slug,
            isCommercial: condominium.is_commercial,
          }),
        },
        profile,
        email: user.email ?? "",
      }),
    );
  } catch {
    return null;
  }
}

export async function requireCondoAccess(slug: string): Promise<CondoAccess> {
  const superAdmin = await isSuperAdmin();

  if (!superAdmin) {
    const supabase = await createClient();
    if (!(await userHasAppAccess(supabase))) {
      redirect(PENDING_APPROVAL_PATH);
    }
  }

  const access = await getCondoAccess(slug);
  if (!access) {
    redirect("/app");
  }

  await setActiveCondoSlug(slug);
  return access;
}

export async function requireCondoPermission(
  slug: string,
  check: (access: CondoAccess) => boolean,
  options?: { redirectTo?: string },
): Promise<CondoAccess> {
  const access = await requireCondoAccess(slug);

  if (!check(access)) {
    redirect(options?.redirectTo ?? `/app/${slug}`);
  }

  return access;
}

async function getSessionForAccess() {
  const user = await getAuthUser();
  if (!user) {
    return null;
  }

  const profile = await ensureProfile(user);
  return { user, profile };
}

export async function requireSessionWithMemberships() {
  const session = await requireSession();
  const memberships = await getUserMemberships();

  return { session, memberships };
}
