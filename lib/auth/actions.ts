"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import type { Role } from "@/lib/constants";
import { REGISTRATION_PROFILE_TYPES, RESIDENT_TYPES, ROLES, type ResidentType } from "@/lib/constants";
import { clearActiveCondoSlug } from "@/lib/auth/active-condo";
import { clearPendingPasswordReset, setPendingPasswordReset } from "@/lib/auth/password-reset";
import { requireCondoAccess } from "@/lib/auth/access";
import { resolveSafeAppRedirect } from "@/lib/auth/condo-access-guard";
import { buildTabSessionRedirect } from "@/lib/auth/session-tab";
import { linkExistingResidentAccess } from "@/lib/auth/link-existing-resident";
import { cleanupOrphanResidentMemberships } from "@/lib/auth/membership-cleanup";
import { SIGNUP_SUCCESS_PATH } from "@/lib/auth/signup-success";
import { getSignupEmailValidationError } from "@/lib/auth/email-validation";
import { canAssignMemberRole, getMemberRoleLabel, isGranjaOnlyMemberRole } from "@/lib/auth/member-roles";
import { formatCondominiumDisplayName, isGeneralCondominium } from "@/lib/condominiums/display";
import { canCreateInCategory, canDeleteInCategory } from "@/lib/auth/permission-matrix";
import { ensureProfile, getAuthUser, isSuperAdmin } from "@/lib/auth/session";
import type { AuthActionState } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured, getSupabaseServiceRoleKey } from "@/lib/supabase/env";
import { getSignupClientMetadata } from "@/lib/legal/client-metadata";
import { notifyNewRegistrationRequest } from "@/lib/actions/registration-requests";
import { recordSignupLegalAcceptances } from "@/lib/services/legal-acceptances";
import {
  createRegistrationRequestAsAdmin,
  listPublicCondominiums,
} from "@/lib/services/registration-requests";
import { isEmailConfigured } from "@/lib/email/send-email";
import { sendPasswordResetEmail } from "@/lib/email/password-reset";
import { sendFirstAppLoginNotification } from "@/lib/email/registration-notifications";
import { sendSignupConfirmationEmail } from "@/lib/email/signup-confirmation";
import { registrationPreQualificationSchema } from "@/lib/validations/registration.schema";
import type { RegistrationProfileType } from "@/lib/constants";
import { formatRegistrationUnitLabel, requiresRegistrationUnit } from "@/lib/registrations/profile-type";
import type { RegistrationRequestRecord } from "@/lib/registrations/types";
import { uploadCondoImage } from "@/lib/storage/upload-image";
import { assertUniqueRegistrationContactInUnit } from "@/lib/residents/contact-uniqueness";
import {
  buildAuthCallbackUrl,
  buildEmailConfirmCallbackUrl,
  buildPasswordRecoveryCallbackUrl,
  resolveSiteUrl,
} from "@/lib/auth/site-url";
import {
  formatPasswordPolicyError,
  getPasswordPolicyError,
} from "@/lib/auth/password-policy";
import { headers } from "next/headers";

function formatAuthError(message: unknown): string {
  const policyError = formatPasswordPolicyError(message);
  if (policyError) {
    return policyError;
  }

  const text = message instanceof Error ? message.message : String(message);
  const lower = text.toLowerCase();

  if (text.includes("NEXT_REDIRECT")) {
    return "";
  }

  if (text.includes("Unexpected token '<'") || text.includes("is not valid JSON")) {
    return "URL ou chave do Supabase inválida na Vercel. NEXT_PUBLIC_SUPABASE_URL deve ser https://SEU-REF.supabase.co e NEXT_PUBLIC_SUPABASE_ANON_KEY deve ser a chave anon/public do projeto.";
  }

  if (lower.includes("fetch failed") || lower.includes("failed to fetch") || lower.includes("network")) {
    return "Não foi possível conectar ao Supabase. Verifique: (1) o projeto Supabase não está pausado, (2) NEXT_PUBLIC_SUPABASE_URL está correto (https://xxx.supabase.co), (3) fez redeploy na Vercel após salvar as variáveis, (4) prefira a URL de produção do site (não preview protegida).";
  }

  if (
    lower.includes("email not provided") ||
    lower.includes("e-mail não informado") ||
    lower.includes("email address is invalid")
  ) {
    return "Informe um e-mail válido.";
  }

  if (
    lower.includes("user already registered") ||
    lower.includes("already been registered") ||
    lower.includes("já está cadastrado")
  ) {
    return "Este e-mail já possui cadastro. Faça login ou use outro e-mail.";
  }

  if (lower.includes("email not found") || lower.includes("e-mail não foi encontrado")) {
    return "Não foi possível criar a conta com este e-mail. Tente outro endereço ou faça login se já tiver cadastro.";
  }

  return text;
}

const PASSWORD_RESET_SUCCESS_MESSAGE =
  "Se existir uma conta com este e-mail, enviamos um link para redefinir a senha. Verifique a caixa de entrada e o spam.";

function formatPasswordResetError(message: unknown): string {
  const text = message instanceof Error ? message.message : String(message);
  return formatAuthError(text);
}

function getPasswordResetRedirectUrl(preferredOrigin?: string | null): string {
  return `${resolveSiteUrl(preferredOrigin)}/reset-password`;
}

export async function confirmPasswordRecoverySessionAction(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  if (!isSupabaseConfigured()) {
    return { ok: false, error: "Supabase não configurado." };
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { ok: false, error: "Sessão de recuperação não encontrada." };
    }

    await setPendingPasswordReset();
    return { ok: true };
  } catch {
    return { ok: false, error: "Não foi possível confirmar a sessão de recuperação." };
  }
}

async function findAuthUserByEmail(
  admin: ReturnType<typeof createAdminClient>,
  email: string,
) {
  const { data, error } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });

  if (error) {
    throw error;
  }

  return (
    data.users.find((user) => user.email?.toLowerCase() === email.toLowerCase()) ?? null
  );
}

export async function signInAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const redirectTo = String(formData.get("redirect") ?? "/app");

  if (!email || !password) {
    return { error: "Informe e-mail e senha." };
  }

  if (!isSupabaseConfigured()) {
    return {
      error:
        "Supabase não configurado. Defina NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY na Vercel.",
    };
  }

  let supabase;
  try {
    supabase = await createClient();
  } catch {
    return { error: "Não foi possível conectar ao Supabase. Verifique as variáveis de ambiente." };
  }

  let isFirstAppLogin = false;
  try {
    const existingUser = await findAuthUserByEmail(createAdminClient(), email);
    isFirstAppLogin = Boolean(existingUser && !existingUser.last_sign_in_at);
  } catch {
    isFirstAppLogin = false;
  }

  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      return { error: "Credenciais inválidas. Verifique e-mail e senha." };
    }

    if (data.user) {
      await ensureProfile(data.user);
      await linkExistingResidentAccess(supabase);
      await cleanupOrphanResidentMemberships(data.user.id);

      if (isFirstAppLogin) {
        const profileId = data.user.id;
        after(async () => {
          try {
            await sendFirstAppLoginNotification(profileId);
          } catch (notificationError) {
            console.error("[email:first-login]", notificationError);
          }
        });
      }
    }

    await clearPendingPasswordReset();
    revalidatePath("/", "layout");

    const safeRedirect = await resolveSafeAppRedirect(
      supabase,
      redirectTo.startsWith("/") ? redirectTo : "/app",
    );

    return { redirectTo: buildTabSessionRedirect(safeRedirect) };
  } catch (err) {
    return { error: formatAuthError(err) };
  }
}

export async function requestPasswordResetAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();

  if (!email) {
    return { error: "Informe o e-mail." };
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Informe um e-mail válido." };
  }

  if (!isSupabaseConfigured()) {
    return {
      error:
        "Supabase não configurado. Defina NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY na Vercel.",
    };
  }

  const preferredOrigin = String(formData.get("site_url") ?? "").trim() || null;
  const redirectTo = getPasswordResetRedirectUrl(preferredOrigin);

  try {
    if (!getSupabaseServiceRoleKey()) {
      const supabase = await createClient();
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });

      if (error) {
        const lower = error.message.toLowerCase();
        if (
          lower.includes("not found") ||
          lower.includes("não encontrado")
        ) {
          return { success: PASSWORD_RESET_SUCCESS_MESSAGE };
        }

        return { error: formatPasswordResetError(error.message) };
      }

      return { success: PASSWORD_RESET_SUCCESS_MESSAGE };
    }

    const admin = createAdminClient();
    const existingUser = await findAuthUserByEmail(admin, email);

    if (!existingUser?.email) {
      return { success: PASSWORD_RESET_SUCCESS_MESSAGE };
    }

    const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
      type: "recovery",
      email: existingUser.email,
      options: { redirectTo },
    });

    if (linkError) {
      return { error: formatPasswordResetError(linkError.message) };
    }

    const hashedToken = linkData.properties?.hashed_token;
    const recoveryLink = hashedToken
      ? buildPasswordRecoveryCallbackUrl(hashedToken, preferredOrigin)
      : linkData.properties?.action_link;

    if (recoveryLink && isEmailConfigured()) {
      const sent = await sendPasswordResetEmail({
        to: existingUser.email,
        recoveryLink,
      });

      if (sent.ok) {
        return { success: PASSWORD_RESET_SUCCESS_MESSAGE };
      }
    }

    const supabase = await createClient();
    const { error } = await supabase.auth.resetPasswordForEmail(existingUser.email, {
      redirectTo,
    });

    if (error) {
      const lower = error.message.toLowerCase();
      if (lower.includes("not found") || lower.includes("não encontrado")) {
        return { success: PASSWORD_RESET_SUCCESS_MESSAGE };
      }

      if (recoveryLink) {
        return {
          error:
            "Conta encontrada, mas não foi possível enviar o e-mail. Configure RESEND_API_KEY ou o SMTP do Supabase.",
        };
      }

      return { error: formatPasswordResetError(error.message) };
    }

    return { success: PASSWORD_RESET_SUCCESS_MESSAGE };
  } catch (err) {
    return { error: formatPasswordResetError(err) };
  }
}

export async function updatePasswordAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const password = String(formData.get("password") ?? "");
  const confirmPassword = String(formData.get("confirm_password") ?? "");

  if (!password) {
    return { error: "Informe a nova senha." };
  }

  const passwordPolicyError = getPasswordPolicyError(password);
  if (passwordPolicyError) {
    return { error: passwordPolicyError };
  }

  if (password !== confirmPassword) {
    return { error: "As senhas não coincidem." };
  }

  if (!isSupabaseConfigured()) {
    return {
      error:
        "Supabase não configurado. Defina NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY na Vercel.",
    };
  }

  let supabase;

  try {
    supabase = await createClient();
  } catch {
    return { error: "Não foi possível conectar ao Supabase. Verifique as variáveis de ambiente." };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      error: "Link expirado ou inválido. Solicite uma nova redefinição em Esqueci a senha.",
    };
  }

  try {
    const { error } = await supabase.auth.updateUser({ password });

    if (error) {
      return { error: formatAuthError(error.message) };
    }

    await clearPendingPasswordReset();
    // Mantém a sessão e entra no app — evita segundo login e o loop
    // causado por signOut em paralelo com o formulário.
    return { redirectTo: buildTabSessionRedirect("/app") };
  } catch (err) {
    const formatted = formatAuthError(err);
    if (!formatted) {
      return { redirectTo: buildTabSessionRedirect("/app") };
    }

    return { error: formatted };
  }
}

export async function signInWithGoogleAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const redirectTo = String(formData.get("redirect") ?? "/app");
  const preferredOrigin = String(formData.get("site_url") ?? "").trim() || null;
  const safeNext =
    redirectTo.startsWith("/") && !redirectTo.startsWith("//") ? redirectTo : "/app";

  if (!isSupabaseConfigured()) {
    return {
      error:
        "Supabase não configurado. Defina NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY na Vercel.",
    };
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: buildAuthCallbackUrl(safeNext, preferredOrigin),
        queryParams: {
          prompt: "select_account",
        },
      },
    });

    if (error) {
      return { error: formatAuthError(error.message) };
    }

    if (!data.url) {
      return { error: "Não foi possível iniciar o login com Google." };
    }

    return { redirectTo: data.url };
  } catch (err) {
    return { error: formatAuthError(err) };
  }
}

export async function signUpAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const authMode = String(formData.get("auth_mode") ?? "password");
  const isGoogleSignUp = authMode === "google";
  let fullName = String(formData.get("full_name") ?? "").trim();
  let email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const condominiumId = String(formData.get("condominium_id") ?? "").trim();
  const condominiumSlug = String(formData.get("condominium_slug") ?? "").trim();
  const signupRole = String(formData.get("profile_type") ?? "").trim();
  const profileType =
    signupRole === RESIDENT_TYPES.OWNER || signupRole === RESIDENT_TYPES.TENANT
      ? REGISTRATION_PROFILE_TYPES.RESIDENT
      : signupRole;
  const signupResidentType: ResidentType | undefined =
    signupRole === RESIDENT_TYPES.OWNER
      ? RESIDENT_TYPES.OWNER
      : signupRole === RESIDENT_TYPES.TENANT
        ? RESIDENT_TYPES.TENANT
        : signupRole === REGISTRATION_PROFILE_TYPES.RESIDENT
          ? RESIDENT_TYPES.DEPENDENT
          : undefined;
  const unitId = String(formData.get("unit_id") ?? "").trim();
  const unitNumber = String(formData.get("unit_number") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim();
  const acceptedTermsOfUse = formData.get("accepted_terms_of_use") === "1";
  const acceptedPrivacyPolicy = formData.get("accepted_privacy_policy") === "1";

  function getSignupPhotoFile(): File | null {
    const value = formData.get("photo");
    return value instanceof File && value.size > 0 ? value : null;
  }

  if (!acceptedTermsOfUse || !acceptedPrivacyPolicy) {
    return {
      error: "Leia os termos de uso e de privacidade até o final e marque as duas opções.",
    };
  }

  if (!fullName && !isGoogleSignUp) {
    return { error: "Informe o nome completo." };
  }

  if (!isGoogleSignUp) {
    const emailError = getSignupEmailValidationError(email);
    if (emailError) {
      return { error: emailError };
    }

    if (!password) {
      return { error: "Informe a senha." };
    }

    const passwordPolicyError = getPasswordPolicyError(password);
    if (passwordPolicyError) {
      return { error: passwordPolicyError };
    }
  }

  const preQualification = registrationPreQualificationSchema.safeParse({
    condominium_id: condominiumId,
    condominium_slug: condominiumSlug,
    profile_type: profileType,
    unit_id: unitId,
    unit_number: unitNumber,
    phone,
  });

  if (!preQualification.success) {
    return { error: preQualification.error.issues[0]?.message ?? "Dados de pré-qualificação inválidos." };
  }

  if (!isSupabaseConfigured()) {
    return {
      error:
        "Supabase não configurado. Defina NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY na Vercel.",
    };
  }

  if (!getSupabaseServiceRoleKey()) {
    return {
      error:
        "Cadastro indisponível: configure SUPABASE_SERVICE_ROLE_KEY na Vercel (Settings → Environment Variables) e faça redeploy.",
    };
  }

  if (
    requiresRegistrationUnit(preQualification.data.profile_type as RegistrationProfileType)
  ) {
    const uniqueCheck = await assertUniqueRegistrationContactInUnit({
      unitId: preQualification.data.unit_id || undefined,
      condominiumId: preQualification.data.condominium_id,
      unitNumber: preQualification.data.unit_number,
      email,
      phone: preQualification.data.phone,
    });

    if (!uniqueCheck.ok) {
      return { error: uniqueCheck.error ?? "E-mail ou telefone já cadastrado nesta unidade." };
    }
  }

  try {
    const admin = createAdminClient();
    let userId = "";
    let createdNewUser = false;

    const discardNewUser = async () => {
      if (!createdNewUser || !userId) {
        return;
      }

      await admin.auth.admin.deleteUser(userId).catch(() => undefined);
    };

    if (isGoogleSignUp) {
      const oauthUser = await getAuthUser();

      if (!oauthUser?.email) {
        return { error: "Entre com Google antes de concluir o cadastro." };
      }

      userId = oauthUser.id;
      email = oauthUser.email.toLowerCase();

      if (!fullName) {
        fullName =
          (oauthUser.user_metadata?.full_name as string | undefined) ??
          (oauthUser.user_metadata?.name as string | undefined) ??
          oauthUser.email.split("@")[0] ??
          "";
      }

      if (!fullName) {
        return { error: "Informe o nome completo." };
      }

      await ensureProfile(oauthUser);
    } else {
      const existingUser = await findAuthUserByEmail(admin, email);

      if (existingUser) {
        const { error: updateError } = await admin.auth.admin.updateUserById(existingUser.id, {
          password,
          user_metadata: { full_name: fullName },
        });

        if (updateError) {
          return {
            error:
              "Este e-mail já possui cadastro. Faça login em /login ou use a opção de recuperar senha.",
          };
        }

        userId = existingUser.id;
      } else {
        const { data: created, error: createError } = await admin.auth.admin.createUser({
          email,
          password,
          email_confirm: false,
          user_metadata: { full_name: fullName },
        });

        if (createError) {
          return { error: formatAuthError(createError.message) };
        }

        if (!created.user) {
          return { error: "Não foi possível criar a conta. Tente novamente." };
        }

        userId = created.user.id;
        createdNewUser = true;

        const requestHeaders = await headers();
        const preferredOrigin = requestHeaders.get("origin");
        const redirectTo = buildAuthCallbackUrl("/login", preferredOrigin, "signup");

        const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
          type: "signup",
          email,
          password,
          options: { redirectTo },
        });

        if (!linkError) {
          const hashedToken = linkData.properties?.hashed_token;
          const confirmLink = hashedToken
            ? buildEmailConfirmCallbackUrl(hashedToken, preferredOrigin)
            : linkData.properties?.action_link;

          if (confirmLink && isEmailConfigured()) {
            await sendSignupConfirmationEmail({
              to: email,
              fullName,
              confirmLink,
            });
          }
        }
      }
    }

    const { error: profileError } = await admin.from("profiles").upsert(
      {
        id: userId,
        full_name: fullName,
      },
      { onConflict: "id" },
    );

    if (profileError) {
      await discardNewUser();
      return { error: formatAuthError(profileError.message) };
    }

    const condos = await listPublicCondominiums();
    const selectedCondo = condos.ok
      ? condos.data?.find((condo) => condo.id === preQualification.data.condominium_id)
      : undefined;

    const uploadResult = await uploadCondoImage({
      condominiumId: preQualification.data.condominium_id,
      folder: "registration-requests",
      file: getSignupPhotoFile(),
    });

    if (!uploadResult.ok) {
      await discardNewUser();
      return { error: uploadResult.error };
    }

    const requestResult = await createRegistrationRequestAsAdmin({
      profileId: userId,
      condominiumId: preQualification.data.condominium_id,
      profileType: preQualification.data.profile_type as RegistrationProfileType,
      fullName,
      email,
      phone: preQualification.data.phone || null,
      photoUrl: uploadResult.data,
      unitId: requiresRegistrationUnit(
        preQualification.data.profile_type as RegistrationProfileType,
      )
        ? preQualification.data.unit_id || undefined
        : undefined,
      unitNumber: requiresRegistrationUnit(
        preQualification.data.profile_type as RegistrationProfileType,
      )
        ? preQualification.data.unit_number || undefined
        : undefined,
      residentType: signupResidentType,
    });

    const pendingAlreadyExists =
      !requestResult.ok &&
      Boolean(requestResult.error?.includes("solicitação pendente"));

    if (!requestResult.ok && !pendingAlreadyExists) {
      await discardNewUser();
      return {
        error:
          requestResult.error ??
          "Não foi possível enviar a solicitação ao condomínio. A conta de teste não foi mantida. Tente o cadastro novamente.",
      };
    }

    const clientMetadata = await getSignupClientMetadata();
    const acceptanceResult = await recordSignupLegalAcceptances({
      profileId: userId,
      registrationRequestId: requestResult.ok ? requestResult.data?.id : null,
      ipAddress: clientMetadata.ipAddress,
      userAgent: clientMetadata.userAgent,
    });

    const profileType = preQualification.data.profile_type as RegistrationProfileType;
    const createdRequest = requestResult.ok ? requestResult.data : null;
    let requestForNotify: Pick<
      RegistrationRequestRecord,
      "id" | "profile_type" | "unit_number" | "unit_kind" | "resident_type"
    > | null = createdRequest
      ? {
          id: createdRequest.id,
          profile_type: createdRequest.profile_type,
          unit_number: createdRequest.unit_number,
          unit_kind: createdRequest.unit_kind,
          resident_type: createdRequest.resident_type,
        }
      : null;

    if (
      !requestForNotify &&
      pendingAlreadyExists &&
      profileType === REGISTRATION_PROFILE_TYPES.SYNDIC
    ) {
      const { data: pendingRow } = await admin
        .from("registration_requests")
        .select("id, resident_type, unit_number, unit_kind")
        .eq("condominium_id", preQualification.data.condominium_id)
        .eq("email", email)
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (pendingRow) {
        requestForNotify = {
          id: pendingRow.id,
          profile_type: profileType,
          unit_number: pendingRow.unit_number,
          unit_kind: pendingRow.unit_kind,
          resident_type: pendingRow.resident_type,
        };
      }
    }

    if (requestForNotify) {
      const unitLabel = formatRegistrationUnitLabel({
        profileType: requestForNotify.profile_type,
        unitNumber: requestForNotify.unit_number,
        unitKind: requestForNotify.unit_kind,
        condominiumSlug: selectedCondo?.slug,
      });

      try {
        await notifyNewRegistrationRequest({
          requestId: requestForNotify.id,
          condominiumId: preQualification.data.condominium_id,
          condominiumName: selectedCondo?.name ?? "condomínio",
          fullName,
          email,
          unitLabel,
          profileType,
          residentType: requestForNotify.resident_type,
          source: "signup",
        });
      } catch (error) {
        console.error("[email:registration-request]", error);
      }
    }

    if (!acceptanceResult.ok) {
      return { error: acceptanceResult.error };
    }

    revalidatePath("/", "layout");

    if (isGoogleSignUp) {
      try {
        const supabase = await createClient();
        await supabase.auth.signOut();
      } catch {
        // Ignora falha ao encerrar sessão OAuth após o pré-cadastro.
      }
    }

    return { redirectTo: SIGNUP_SUCCESS_PATH };
  } catch (err) {
    return { error: formatAuthError(err) };
  }
}

export async function signOutAction() {
  if (isSupabaseConfigured()) {
    try {
      const supabase = await createClient();
      await supabase.auth.signOut();
    } catch {
      // Ignora falha de rede/config ao encerrar sessão local.
    }
  }
  await clearActiveCondoSlug();
  revalidatePath("/", "layout");
  redirect("/login");
}

export async function selectCondominiumAction(slug: string) {
  await requireCondoAccess(slug);
  redirect(`/app/${slug}`);
}

export async function selectCondominiumFormAction(formData: FormData) {
  const slug = String(formData.get("slug") ?? "");
  if (!slug) {
    redirect("/app");
  }
  await selectCondominiumAction(slug);
}

export async function linkAccountToCondominiumsAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const role = String(formData.get("role") ?? ROLES.SYNDIC) as Role;
  const condominiumIds = [
    ...new Set(
      formData
        .getAll("condominium_id")
        .map((value) => String(value).trim())
        .filter(Boolean),
    ),
  ];

  const access = await requireCondoAccess(condoSlug);

  if (access.role !== ROLES.SUPER_ADMIN || !(await isSuperAdmin())) {
    return { error: "Somente a administração da Granja pode vincular vários condomínios." };
  }

  if (!email || condominiumIds.length === 0) {
    return { error: "Informe o e-mail e marque ao menos um condomínio." };
  }

  if ((role !== ROLES.SYNDIC && role !== ROLES.ADMIN) || !canAssignMemberRole(access.role, role)) {
    return { error: "Escolha síndico ou administrador." };
  }

  const admin = createAdminClient();
  const { data: listed, error: listError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });

  if (listError) {
    return { error: "Não foi possível buscar usuários." };
  }

  const targetUser = listed.users.find((user) => user.email?.toLowerCase() === email);

  if (!targetUser) {
    return {
      error: "Este e-mail ainda não tem conta. A pessoa se cadastra uma vez e depois entra em todos os condomínios vinculados.",
    };
  }

  const { data: condominiums, error: condominiumError } = await admin
    .from("condominiums")
    .select("id, name, slug")
    .in("id", condominiumIds);

  if (condominiumError) {
    return { error: "Não foi possível carregar os condomínios." };
  }

  const selected = (condominiums ?? []).filter(
    (condominium) => !isGeneralCondominium(condominium.slug),
  );

  if (selected.length === 0) {
    return { error: "Marque os condomínios que esta pessoa administra." };
  }

  const fullName =
    (targetUser.user_metadata?.full_name as string | undefined)?.trim() ||
    (targetUser.user_metadata?.name as string | undefined)?.trim() ||
    email.split("@")[0] ||
    "Usuário";

  const { error: confirmError } = await admin.auth.admin.updateUserById(targetUser.id, {
    email_confirm: true,
  });

  if (confirmError) {
    return { error: "Não foi possível confirmar o e-mail desta conta." };
  }

  await admin.from("profiles").upsert(
    { id: targetUser.id, full_name: fullName },
    { onConflict: "id" },
  );

  const names: string[] = [];

  for (const condominium of selected) {
    const displayName = formatCondominiumDisplayName(condominium.name, condominium.slug);
    const { data: existingMembership, error: lookupError } = await admin
      .from("memberships")
      .select("id, role")
      .eq("profile_id", targetUser.id)
      .eq("condominium_id", condominium.id)
      .maybeSingle();

    if (lookupError) {
      return { error: `Não foi possível verificar o vínculo em ${displayName}.` };
    }

    if (!existingMembership) {
      const { error: insertError } = await admin.from("memberships").insert({
        profile_id: targetUser.id,
        condominium_id: condominium.id,
        role,
      });

      if (insertError && insertError.code !== "23505") {
        return { error: `Não foi possível vincular ${displayName}.` };
      }
    } else if (existingMembership.role !== role) {
      const { error: updateError } = await admin
        .from("memberships")
        .update({ role })
        .eq("id", existingMembership.id);

      if (updateError) {
        return { error: `Não foi possível atualizar a função em ${displayName}.` };
      }
    }

    names.push(displayName);
    revalidatePath(`/app/${condominium.slug}`);
  }

  revalidatePath("/app");
  revalidatePath(`/app/${condoSlug}/settings`);

  const roleLabel = getMemberRoleLabel(role).toLowerCase();

  return {
    success: `${fullName} é ${roleLabel} de ${names.join(", ")}. O acesso continua o mesmo e-mail e a mesma senha. No app, a troca fica em Trocar condomínio.`,
  };
}

export async function addMembershipAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const role = String(formData.get("role") ?? "") as Role;

  if (!condoSlug || !email || !role) {
    return { error: "Preencha e-mail e papel." };
  }

  const access = await requireCondoAccess(condoSlug);

  if (role === ROLES.SUPER_ADMIN && access.role !== ROLES.SUPER_ADMIN) {
    return { error: "Somente Super Admin pode cadastrar outro Super Admin." };
  }

  if (!canCreateInCategory(access, "members")) {
    return { error: "Sem permissão para cadastrar membros." };
  }

  if (!canAssignMemberRole(access.role, role)) {
    if (isGranjaOnlyMemberRole(role)) {
      return { error: "Síndico e administrador só podem ser cadastrados pela Granja." };
    }

    return { error: "Você não pode vincular este papel." };
  }

  const admin = createAdminClient();
  const { data: listed, error: listError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });

  if (listError) {
    return { error: "Não foi possível buscar usuários." };
  }

  const targetUser = listed.users.find(
    (user) => user.email?.toLowerCase() === email,
  );

  if (!targetUser) {
    return {
      error:
        "Usuário não encontrado. Peça para a pessoa criar conta em /signup antes de vincular.",
    };
  }

  await admin.from("profiles").upsert(
    {
      id: targetUser.id,
      full_name:
        (targetUser.user_metadata?.full_name as string | undefined) ??
        targetUser.email?.split("@")[0] ??
        "Usuário",
    },
    { onConflict: "id" },
  );

  const supabase = await createClient();
  const { error: insertError } = await supabase.from("memberships").insert({
    profile_id: targetUser.id,
    condominium_id: access.condominium.id,
    role,
  });

  if (insertError) {
    if (insertError.code === "23505") {
      return { error: "Este usuário já possui vínculo neste condomínio." };
    }
    return { error: insertError.message };
  }

  if (role === ROLES.STAFF) {
    try {
      await notifyNewRegistrationRequest({
        requestId: `membership:${targetUser.id}`,
        condominiumId: access.condominium.id,
        condominiumName: access.condominium.name,
        fullName:
          (targetUser.user_metadata?.full_name as string | undefined) ??
          targetUser.email?.split("@")[0] ??
          "Funcionário",
        email: targetUser.email ?? email,
        unitLabel: "Sem unidade (funcionário)",
        profileType: "staff",
        residentType: "responsible",
        source: "signup",
      });
    } catch (error) {
      console.error("[email:staff-membership]", error);
    }
  }

  revalidatePath(`/app/${condoSlug}/settings/members`);
  return { success: "Membro vinculado com sucesso." };
}

export async function removeMembershipAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const membershipId = String(formData.get("membership_id") ?? "");

  if (!condoSlug || !membershipId) {
    return { error: "Dados inválidos." };
  }

  const access = await requireCondoAccess(condoSlug);

  if (!canDeleteInCategory(access, "members")) {
    return { error: "Sem permissão para remover membros." };
  }

  const currentUser = await getAuthUser();
  const supabase = await createClient();

  const { data: membership } = await supabase
    .from("memberships")
    .select("id, profile_id, role")
    .eq("id", membershipId)
    .eq("condominium_id", access.condominium.id)
    .maybeSingle();

  if (!membership) {
    return { error: "Vínculo não encontrado." };
  }

  if (
    membership.role === ROLES.SUPER_ADMIN &&
    access.role !== ROLES.SUPER_ADMIN
  ) {
    return { error: "Somente Super Admin pode excluir outro Super Admin." };
  }

  if (
    isGranjaOnlyMemberRole(membership.role as Role) &&
    access.role !== ROLES.SUPER_ADMIN
  ) {
    return { error: "Somente a Granja pode remover síndico ou administrador." };
  }

  if (membership.profile_id === currentUser?.id) {
    return { error: "Você não pode remover o próprio vínculo." };
  }

  if (membership.role === ROLES.RESIDENT) {
    return {
      error:
        "Remova moradores pelo cadastro de moradores. A opção de remover Morador não está disponível aqui.",
    };
  }

  const { error } = await supabase.from("memberships").delete().eq("id", membershipId);

  if (error) {
    return { error: error.message };
  }

  revalidatePath(`/app/${condoSlug}/settings/members`);
  return { success: "Vínculo removido." };
}

export async function linkResidentProfileAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const residentId = String(formData.get("resident_id") ?? "");
  const email = String(formData.get("email") ?? "").trim().toLowerCase();

  if (!condoSlug || !residentId || !email) {
    return { error: "Dados incompletos." };
  }

  const access = await requireCondoAccess(condoSlug);

  if (!access.permissions.canManageResidents) {
    return { error: "Sem permissão para vincular moradores." };
  }

  const admin = createAdminClient();
  const { data: listed } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const targetUser = listed?.users.find((user) => user.email?.toLowerCase() === email);

  if (!targetUser) {
    return { error: "Usuário não encontrado. A pessoa precisa ter conta em /signup." };
  }

  await admin.from("profiles").upsert(
    {
      id: targetUser.id,
      full_name:
        (targetUser.user_metadata?.full_name as string | undefined) ??
        targetUser.email?.split("@")[0] ??
        "Usuário",
    },
    { onConflict: "id" },
  );

  const supabase = await createClient();
  const { error } = await supabase
    .from("residents")
    .update({ profile_id: targetUser.id })
    .eq("id", residentId);

  if (error) {
    return { error: error.message };
  }

  // Garante membership resident se ainda não existir
  const { data: existingMembership } = await supabase
    .from("memberships")
    .select("id")
    .eq("profile_id", targetUser.id)
    .eq("condominium_id", access.condominium.id)
    .maybeSingle();

  if (!existingMembership) {
    await supabase.from("memberships").insert({
      profile_id: targetUser.id,
      condominium_id: access.condominium.id,
      role: "resident",
    });
  }

  revalidatePath(`/app/${condoSlug}/residents`);
  return { success: "Morador vinculado ao usuário." };
}
