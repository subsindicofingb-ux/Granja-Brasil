"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireCondoPermission } from "@/lib/auth/access";
import { canAssignMemberRole, getMemberRoleLabel } from "@/lib/auth/member-roles";
import { isSuperAdmin } from "@/lib/auth/session";
import type { AuthActionState } from "@/lib/auth/types";
import { ROLES, type Role } from "@/lib/constants";
import { formatCondominiumDisplayName, isGeneralCondominium } from "@/lib/condominiums/display";
import { sendRegistrationApprovedNotification } from "@/lib/email/registration-notifications";
import { isEmailConfigured } from "@/lib/email/send-email";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  notifyRegistrationApprovedEvent,
  notifyRegistrationRequestEvent,
} from "@/lib/registrations/notifications";
import { parseAccessDeviceIdsFromFormData } from "@/lib/access-devices/form";
import {
  approveRegistrationRequest,
  readAuthSignupName,
  rejectRegistrationRequest,
} from "@/lib/services/registration-requests";
import {
  listActiveAccessDevicesForCondominium,
} from "@/lib/services/resident-access-grants";
import { formatRegistrationUnitLabel } from "@/lib/registrations/profile-type";
import { reviewRegistrationRequestSchema } from "@/lib/validations/registration.schema";

function revalidateRegistrationPaths(condoSlug: string) {
  revalidatePath(`/app/${condoSlug}`);
  revalidatePath(`/app/${condoSlug}/settings`);
  revalidatePath(`/app/${condoSlug}/settings/registration-requests`);
  revalidatePath("/app");
}

export async function reviewRegistrationRequestAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const requestCondoSlug = String(
    formData.get("request_condominium_slug") ?? formData.get("condo_slug") ?? "",
  ).trim();

  const access = await requireCondoPermission(
    requestCondoSlug,
    (ctx) => ctx.permissions.canManageRegistrationRequests,
    { redirectTo: `/app/${requestCondoSlug}/settings/registration-requests` },
  );

  const parsed = reviewRegistrationRequestSchema.safeParse({
    request_id: formData.get("request_id"),
    action: formData.get("action"),
    review_notes: formData.get("review_notes") ?? "",
    unit_id: formData.get("unit_id") || undefined,
    resident_type: formData.get("resident_type") || undefined,
    mark_as_unit_responsible: formData.get("mark_as_unit_responsible") === "on",
    membership_role: formData.get("membership_role") || undefined,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }

  const {
    request_id,
    action,
    review_notes,
    unit_id,
    resident_type,
    mark_as_unit_responsible,
    membership_role,
  } = parsed.data;

  if (
    action === "approve" &&
    membership_role &&
    !canAssignMemberRole(access.role, membership_role as Role)
  ) {
    return { error: "Você não pode atribuir esta função ao usuário." };
  }

  const accessDeviceIds = parseAccessDeviceIdsFromFormData(formData);

  const result =
    action === "approve"
      ? await approveRegistrationRequest({
          requestId: request_id,
          condominiumId: access.condominium.id,
          reviewerProfileId: access.profile.id,
          unitId: unit_id,
          reviewNotes: review_notes,
          residentType: resident_type,
          markAsUnitResponsible: mark_as_unit_responsible,
          accessDeviceIds,
          membershipRole: membership_role as Role | undefined,
        })
      : await rejectRegistrationRequest({
          requestId: request_id,
          condominiumId: access.condominium.id,
          reviewerProfileId: access.profile.id,
          reviewNotes: review_notes,
        });

  if (!result.ok) {
    return { error: result.error ?? "Não foi possível analisar a solicitação." };
  }

  if (action === "approve") {
    const request = result.data;
    const unitLabel = formatRegistrationUnitLabel({
      profileType: request.profile_type,
      unitNumber: request.unit_number,
      unitKind: request.unit_kind,
      condominiumSlug: request.condominium?.slug ?? requestCondoSlug,
    });

    let accessDeviceNames: string[] = [];

    if (accessDeviceIds.length > 0) {
      const devicesResult = await listActiveAccessDevicesForCondominium(access.condominium.id);
      if (devicesResult.ok) {
        accessDeviceNames = devicesResult.data
          .filter((device) => accessDeviceIds.includes(device.id))
          .map((device) => device.display_name);
      }
    }

    after(async () => {
      try {
        await notifyRegistrationApprovedEvent({
          type: "registration_request_approved",
          condominiumId: access.condominium.id,
          condominiumName: request.condominium?.name ?? access.condominium.name,
          fullName: request.full_name,
          email: request.email,
          unitLabel,
          accessDeviceNames,
        });
      } catch (error) {
        console.error("[email:registration-approved]", error);
      }
    });
  }

  revalidateRegistrationPaths(requestCondoSlug);

  return {
    success:
      action === "approve"
        ? "Cadastro aprovado. O usuário já pode acessar o condomínio."
        : "Solicitação recusada.",
  };
}

export async function releaseOrphanSignupAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "").trim();
  const profileId = String(formData.get("profile_id") ?? "").trim();
  const condominiumId = String(formData.get("condominium_id") ?? "").trim();
  const role = String(formData.get("role") ?? "") as Role;

  const access = await requireCondoPermission(
    condoSlug,
    (ctx) => ctx.permissions.canManageRegistrationRequests,
    { redirectTo: `/app/${condoSlug}/settings/registration-requests` },
  );

  if (!(await isSuperAdmin()) || access.role !== ROLES.SUPER_ADMIN) {
    return { error: "Somente a administração da Granja pode liberar esta conta." };
  }

  if (!profileId || !condominiumId || !role) {
    return { error: "Escolha o condomínio e a função antes de liberar." };
  }

  if (role === ROLES.SUPER_ADMIN || !canAssignMemberRole(access.role, role)) {
    return { error: "Você não pode atribuir esta função." };
  }

  const admin = createAdminClient();
  const { data: condominium, error: condominiumError } = await admin
    .from("condominiums")
    .select("id, name, slug")
    .eq("id", condominiumId)
    .maybeSingle();

  if (condominiumError || !condominium) {
    return { error: "Condomínio não encontrado." };
  }

  if (isGeneralCondominium(condominium.slug)) {
    return { error: "Escolha o condomínio do bloco, por exemplo o Bromélias." };
  }

  const [{ data: userResult, error: userError }, { data: profile }] = await Promise.all([
    admin.auth.admin.getUserById(profileId),
    admin.from("profiles").select("full_name").eq("id", profileId).maybeSingle(),
  ]);
  const email = userResult.user?.email?.trim().toLowerCase() ?? "";
  const fullName =
    readAuthSignupName(userResult.user?.user_metadata, profile?.full_name ?? "") ||
    email.split("@")[0] ||
    "Usuário";

  if (userError || !email) {
    return { error: "Não foi possível localizar o e-mail desta conta." };
  }

  if (fullName && profile?.full_name?.trim() !== fullName) {
    await admin.from("profiles").update({ full_name: fullName }).eq("id", profileId);
  }

  if (!isEmailConfigured()) {
    return { error: "O e-mail não está configurado. O acesso não foi alterado." };
  }

  const { error: confirmError } = await admin.auth.admin.updateUserById(profileId, {
    email_confirm: true,
  });

  if (confirmError) {
    return { error: "Não foi possível confirmar o e-mail desta conta." };
  }

  const condominiumName = formatCondominiumDisplayName(condominium.name, condominium.slug);
  const sent = await sendRegistrationApprovedNotification({
    type: "registration_request_approved",
    condominiumId: condominium.id,
    condominiumName,
    fullName,
    email,
    unitLabel: getMemberRoleLabel(role),
  });

  if (!sent) {
    return { error: "O e-mail não saiu. A conta continua na lista. Tente novamente." };
  }

  const { data: existingMembership, error: membershipLookupError } = await admin
    .from("memberships")
    .select("id, role")
    .eq("profile_id", profileId)
    .eq("condominium_id", condominium.id)
    .maybeSingle();

  if (membershipLookupError) {
    return {
      error: "O e-mail foi enviado, mas não foi possível verificar o vínculo. Tente novamente.",
    };
  }

  if (!existingMembership) {
    const { error: insertError } = await admin.from("memberships").insert({
      profile_id: profileId,
      condominium_id: condominium.id,
      role,
    });

    if (insertError && insertError.code !== "23505") {
      return {
        error: "O e-mail foi enviado, mas o acesso não foi gravado. Tente novamente.",
      };
    }
  } else if (existingMembership.role !== role) {
    const { error: updateError } = await admin
      .from("memberships")
      .update({ role })
      .eq("id", existingMembership.id);

    if (updateError) {
      return { error: "O e-mail foi enviado, mas a função não foi atualizada." };
    }
  }

  revalidateRegistrationPaths(condoSlug);
  revalidatePath(`/app/${condominium.slug}`);

  return {
    success: `Acesso liberado. Enviamos o e-mail para ${email}. A pessoa entra com a senha do cadastro.`,
  };
}

export async function notifyNewRegistrationRequest(input: {
  requestId: string;
  condominiumId: string;
  condominiumName: string;
  fullName: string;
  email: string;
  unitLabel: string;
  profileType: import("@/lib/constants").RegistrationProfileType;
  residentType: "owner" | "tenant" | "dependent" | "responsible";
  source?: "doorman" | "signup";
  fulfilledImmediately?: boolean;
  accessDeviceNames?: string[];
}) {
  await notifyRegistrationRequestEvent({
    type: "registration_request_created",
    requestId: input.requestId,
    condominiumId: input.condominiumId,
    condominiumName: input.condominiumName,
    fullName: input.fullName,
    email: input.email,
    unitLabel: input.unitLabel,
    profileType: input.profileType,
    residentType: input.residentType,
    source: input.source,
    fulfilledImmediately: input.fulfilledImmediately,
    accessDeviceNames: input.accessDeviceNames,
  });
}
