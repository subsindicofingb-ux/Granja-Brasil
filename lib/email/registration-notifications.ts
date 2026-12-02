import { createAdminClient } from "@/lib/supabase/admin";
import { buildEmailLayout, textToHtmlParagraphs } from "@/lib/email/format";
import { getResidentTypeLabel } from "@/lib/residents/labels";
import { isEmailConfigured, sendEmail } from "@/lib/email/send-email";
import {
  getCondominiumsInDoormanBlock,
  getDoormanBlockForCondominium,
} from "@/lib/condominiums/doorman-blocks";
import { isGeneralCondominium } from "@/lib/condominiums/display";
import { getGranjaCondoSlug, REGISTRATION_PROFILE_TYPES } from "@/lib/constants";
import { getRegistrationProfileTypeLabel } from "@/lib/registrations/labels";
import type { CondominiumRecord } from "@/lib/services/condominiums-admin";
import type { RegistrationRequestNotificationEvent } from "@/lib/registrations/types";
import type { ResidentType } from "@/types";

const SYNDIC_NOTIFICATION_ROLES = ["syndic", "sub_syndic", "admin"] as const;
const GRANJA_STAFF_NOTIFICATION_ROLES = ["super_admin", "admin"] as const;
const CONDO_EMPLOYEE_NOTIFICATION_ROLES = ["syndic", "sub_syndic"] as const;

function getSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

function logRegistrationEmailFailure(context: string, error: string): void {
  console.error(`[email:registration:${context}] ${error}`);
}

function isSyndicReleaseRequest(profileType: string): boolean {
  return profileType === REGISTRATION_PROFILE_TYPES.SYNDIC;
}

async function getCondominiumSlug(condominiumId: string): Promise<string | null> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("condominiums")
      .select("slug")
      .eq("id", condominiumId)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    return data.slug;
  } catch {
    return null;
  }
}

async function getNotificationEmailsForRoles(
  condominiumIds: string[],
  roles: readonly ("super_admin" | "admin" | "syndic" | "sub_syndic")[],
): Promise<string[]> {
  try {
    const admin = createAdminClient();
    const { data: memberships, error } = await admin
      .from("memberships")
      .select("profile_id")
      .in("condominium_id", condominiumIds)
      .in("role", [...roles]);

    if (error || !memberships?.length) {
      return [];
    }

    const emails: string[] = [];

    for (const membership of memberships) {
      const { data, error: userError } = await admin.auth.admin.getUserById(membership.profile_id);
      if (!userError && data.user?.email) {
        emails.push(data.user.email);
      }
    }

    return [...new Set(emails)];
  } catch (error) {
    logRegistrationEmailFailure(
      "recipients",
      error instanceof Error ? error.message : "Falha ao buscar destinatários do condomínio.",
    );
    return [];
  }
}

/** Super admin em qualquer condomínio + admin da Granja. Só eles liberam síndico. */
async function getGranjaReleaseEmails(): Promise<string[]> {
  try {
    const admin = createAdminClient();
    const { data: condominiums, error: condominiumsError } = await admin
      .from("condominiums")
      .select("id, slug");

    if (condominiumsError) {
      logRegistrationEmailFailure("granja-recipients", condominiumsError.message);
    }

    const granjaSlug = getGranjaCondoSlug();
    const granjaIds = (condominiums ?? [])
      .filter((condo) => isGeneralCondominium(condo.slug) || condo.slug === granjaSlug)
      .map((condo) => condo.id);

    const { data: superMemberships, error: superError } = await admin
      .from("memberships")
      .select("profile_id")
      .eq("role", "super_admin");

    if (superError) {
      logRegistrationEmailFailure("granja-recipients", superError.message);
    }

    let granjaProfileIds: string[] = [];
    if (granjaIds.length > 0) {
      const { data: granjaMemberships, error: granjaError } = await admin
        .from("memberships")
        .select("profile_id")
        .in("condominium_id", granjaIds)
        .in("role", ["admin", "super_admin"]);

      if (granjaError) {
        logRegistrationEmailFailure("granja-recipients", granjaError.message);
      }

      granjaProfileIds = (granjaMemberships ?? []).map((row) => row.profile_id);
    }

    const profileIds = [
      ...(superMemberships ?? []).map((row) => row.profile_id),
      ...granjaProfileIds,
    ];

    return getEmailsForProfileIds(profileIds);
  } catch (error) {
    logRegistrationEmailFailure(
      "granja-recipients",
      error instanceof Error ? error.message : "Falha ao buscar destinatários da Granja.",
    );
    return [];
  }
}

async function getEmailsForProfileIds(profileIds: string[]): Promise<string[]> {
  const uniqueIds = [...new Set(profileIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    return [];
  }

  try {
    const admin = createAdminClient();
    const emails: string[] = [];

    for (const profileId of uniqueIds) {
      const { data, error } = await admin.auth.admin.getUserById(profileId);
      if (!error && data.user?.email) {
        emails.push(data.user.email);
      }
    }

    return [...new Set(emails)];
  } catch (error) {
    logRegistrationEmailFailure(
      "recipients",
      error instanceof Error ? error.message : "Falha ao buscar e-mails da Granja.",
    );
    return [];
  }
}

async function getRegistrationNotificationEmails(
  event: RegistrationRequestNotificationEvent,
): Promise<string[]> {
  if (isSyndicReleaseRequest(event.profileType)) {
    return getGranjaReleaseEmails();
  }

  try {
    const admin = createAdminClient();

    const { data: condominium, error: condominiumError } = await admin
      .from("condominiums")
      .select("id, slug, name")
      .eq("id", event.condominiumId)
      .maybeSingle();

    if (condominiumError || !condominium) {
      logRegistrationEmailFailure(
        "recipients",
        condominiumError?.message ??
          `Condomínio ${event.condominiumId} não encontrado para a inscrição de ${event.email}.`,
      );
      return getGranjaReleaseEmails();
    }

    const isGranja = isGeneralCondominium(condominium.slug);
    const isEmployeeSignup = event.profileType === REGISTRATION_PROFILE_TYPES.STAFF;

    let condominiumIds = [event.condominiumId];
    const block = getDoormanBlockForCondominium(condominium);

    if (block && !isGranja) {
      const { data: condominiums, error: condominiumsError } = await admin
        .from("condominiums")
        .select("id, slug, name");

      if (!condominiumsError && condominiums?.length) {
        condominiumIds = getCondominiumsInDoormanBlock(
          block,
          condominiums as CondominiumRecord[],
        ).map((entry) => entry.id);
      }
    }

    if (isGranja) {
      const emails = await getNotificationEmailsForRoles(
        condominiumIds,
        GRANJA_STAFF_NOTIFICATION_ROLES,
      );
      if (emails.length > 0) {
        return emails;
      }

      const { data: allCondos } = await admin.from("condominiums").select("id");
      const granjaEmails = await getNotificationEmailsForRoles(
        (allCondos ?? []).map((row) => row.id),
        GRANJA_STAFF_NOTIFICATION_ROLES,
      );
      return granjaEmails.length > 0 ? granjaEmails : getGranjaReleaseEmails();
    }

    const emails = isEmployeeSignup
      ? await getNotificationEmailsForRoles(condominiumIds, CONDO_EMPLOYEE_NOTIFICATION_ROLES)
      : await getNotificationEmailsForRoles(condominiumIds, SYNDIC_NOTIFICATION_ROLES);

    if (emails.length > 0) {
      return emails;
    }

    logRegistrationEmailFailure(
      "recipients",
      `Nenhum síndico/admin em ${event.condominiumName} para a inscrição de ${event.email}. Encaminhando à Granja.`,
    );
    return getGranjaReleaseEmails();
  } catch (error) {
    logRegistrationEmailFailure(
      "recipients",
      error instanceof Error ? error.message : "Falha ao definir destinatários da inscrição.",
    );
    return getGranjaReleaseEmails();
  }
}

function buildRegistrationEmailBody(input: {
  event: RegistrationRequestNotificationEvent;
  link: string;
}): { subject: string; text: string } {
  const { event } = input;
  const residentTypeLabel = getResidentTypeLabel(event.residentType as ResidentType);
  const profileLabel = getRegistrationProfileTypeLabel(event.profileType);
  const accessLine =
    event.accessDeviceNames && event.accessDeviceNames.length > 0
      ? `Locais de acesso: ${event.accessDeviceNames.join(", ")}`
      : null;

  if (isSyndicReleaseRequest(event.profileType)) {
    const text = [
      `Olá,`,
      ``,
      `Há uma nova inscrição de síndico aguardando liberação da administração no ${event.condominiumName}.`,
      ``,
      `Nome: ${event.fullName}`,
      `E-mail: ${event.email}`,
      `Perfil: ${profileLabel}`,
      ``,
      `Somente a administração da Granja pode liberar este cadastro.`,
      `Acesse o link abaixo para aprovar ou recusar.`,
    ].join("\n");

    return {
      subject: `Nova inscrição de síndico — ${event.condominiumName}`,
      text,
    };
  }

  if (event.source === "doorman") {
    const text = [
      `Olá,`,
      ``,
      event.fulfilledImmediately
        ? `A portaria cadastrou um novo morador no ${event.condominiumName}.`
        : `A portaria enviou uma nova solicitação de cadastro no ${event.condominiumName}.`,
      ``,
      `Nome: ${event.fullName}`,
      `E-mail: ${event.email}`,
      `Unidade: ${event.unitLabel}`,
      `Tipo: ${residentTypeLabel}`,
      accessLine,
      event.fulfilledImmediately
        ? `O acesso facial ControlID já foi liberado nos locais selecionados.`
        : `A solicitação aguarda sua aprovação antes de liberar o ControlID.`,
      ``,
      event.fulfilledImmediately
        ? `Consulte o cadastro no sistema quando precisar.`
        : `Acesse o link abaixo para aprovar ou recusar.`,
    ]
      .filter(Boolean)
      .join("\n");

    return {
      subject: event.fulfilledImmediately
        ? `Novo cadastro pela portaria — ${event.condominiumName}`
        : `Nova solicitação pela portaria — ${event.condominiumName}`,
      text,
    };
  }

  const text = [
    `Olá,`,
    ``,
    `Há uma nova solicitação de cadastro aguardando análise no ${event.condominiumName}.`,
    ``,
    `Nome: ${event.fullName}`,
    `E-mail: ${event.email}`,
    `Unidade: ${event.unitLabel}`,
    `Tipo: ${residentTypeLabel}`,
    accessLine,
    ``,
    `Acesse o sistema para aprovar ou recusar.`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    subject: `Nova solicitação de cadastro — ${event.condominiumName}`,
    text,
  };
}

export async function sendRegistrationRequestNotification(
  event: RegistrationRequestNotificationEvent,
): Promise<boolean> {
  if (!isEmailConfigured()) {
    logRegistrationEmailFailure("config", "E-mail não configurado (RESEND_API_KEY).");
    return false;
  }

  const emails = await getRegistrationNotificationEmails(event);
  if (emails.length === 0) {
    logRegistrationEmailFailure(
      "recipients",
      `Nenhum destinatário para a inscrição de ${event.email} (${event.profileType}) em ${event.condominiumName}.`,
    );
    return false;
  }

  const condoSlug = await getCondominiumSlug(event.condominiumId);
  const linkSlug = condoSlug ?? (isSyndicReleaseRequest(event.profileType) ? getGranjaCondoSlug() : null);
  const link = linkSlug
    ? `${getSiteUrl()}/app/${linkSlug}/settings/registration-requests`
    : getSiteUrl();
  const { subject, text } = buildRegistrationEmailBody({ event, link });
  const syndicRelease = isSyndicReleaseRequest(event.profileType);

  let sent = false;

  for (const email of emails) {
    const result = await sendEmail({
      to: [email],
      subject,
      text,
      html: buildEmailLayout({
        preview: subject,
        title: syndicRelease
          ? "Nova inscrição de síndico"
          : event.source === "doorman"
            ? "Cadastro pela portaria"
            : "Nova solicitação de cadastro",
        bodyHtml: textToHtmlParagraphs(text),
        actionLabel: syndicRelease
          ? "Liberar cadastro"
          : event.fulfilledImmediately
            ? "Abrir painel"
            : "Ver solicitações",
        actionUrl: link,
      }),
      tags: [{ name: "category", value: syndicRelease ? "syndic-registration" : "registration-request" }],
    });

    if (!result.ok) {
      logRegistrationEmailFailure("send", `${email}: ${result.error}`);
    }

    sent = sent || result.ok;
  }

  return sent;
}

export async function sendRegistrationApprovedNotification(
  event: import("@/lib/registrations/types").RegistrationApprovedNotificationEvent,
): Promise<boolean> {
  if (!isEmailConfigured()) {
    return false;
  }

  const recipientEmail = event.email.trim().toLowerCase();
  if (!recipientEmail) {
    return false;
  }

  const condoSlug = await getCondominiumSlug(event.condominiumId);
  const loginLink = `${getSiteUrl()}/login`;
  const appLink = condoSlug ? `${getSiteUrl()}/app/${condoSlug}` : loginLink;

  const accessLine =
    event.accessDeviceNames && event.accessDeviceNames.length > 0
      ? `Seu acesso facial ControlID foi liberado nos locais: ${event.accessDeviceNames.join(", ")}.`
      : "Seu acesso ao painel do condomínio já está liberado.";

  const roleLabels = new Set([
    "Síndico",
    "Administrador",
    "Sub-síndico",
    "Porteiro",
    "Funcionário",
  ]);
  const qualificationLine = roleLabels.has(event.unitLabel)
    ? `Função: ${event.unitLabel}`
    : `Unidade: ${event.unitLabel}`;

  const text = [
    `Olá, ${event.fullName},`,
    ``,
    `Bem-vindo(a) ao ${event.condominiumName}!`,
    ``,
    `Seu cadastro foi aprovado.`,
    qualificationLine,
    accessLine,
    ``,
    `Acesse o sistema com seu e-mail e senha para acompanhar avisos, reservas e demais serviços do condomínio.`,
  ].join("\n");

  const subject = `Bem-vindo(a) ao ${event.condominiumName}`;

  const result = await sendEmail({
    to: [recipientEmail],
    subject,
    text,
    html: buildEmailLayout({
      preview: subject,
      title: "Cadastro aprovado",
      bodyHtml: textToHtmlParagraphs(text),
      actionLabel: "Acessar o condomínio",
      actionUrl: appLink,
    }),
    tags: [{ name: "category", value: "registration-approved" }],
  });

  return result.ok;
}
