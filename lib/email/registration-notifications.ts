import { createAdminClient } from "@/lib/supabase/admin";
import { buildEmailLayout, textToHtmlParagraphs } from "@/lib/email/format";
import { getResidentTypeLabel } from "@/lib/residents/labels";
import { isEmailConfigured, sendEmail } from "@/lib/email/send-email";
import {
  getCondominiumsInDoormanBlock,
  getDoormanBlockForCondominium,
} from "@/lib/condominiums/doorman-blocks";
import { formatCondominiumDisplayName, isGeneralCondominium } from "@/lib/condominiums/display";
import { getGranjaCondoSlug, REGISTRATION_PROFILE_TYPES, type Role } from "@/lib/constants";
import { getMemberRoleLabel } from "@/lib/auth/member-roles";
import { readAuthSignupName } from "@/lib/services/registration-requests";
import {
  getRegistrationProfileTypeLabel,
  REGISTRATION_REQUEST_STATUS_LABELS,
} from "@/lib/registrations/labels";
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
  const profileLabel =
    event.profileType === "resident" ? residentTypeLabel : getRegistrationProfileTypeLabel(event.profileType);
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

const FIRST_APP_LOGIN_FLAG = "first_app_login_notified_at";

function readJoinedCondominium(
  value: { name: string; slug: string } | { name: string; slug: string }[] | null,
): { name: string; slug: string } | null {
  if (!value) {
    return null;
  }

  return Array.isArray(value) ? (value[0] ?? null) : value;
}

/** Avisa a Granja uma única vez, quando a conta entra no app pela primeira vez. */
export async function sendFirstAppLoginNotification(profileId: string): Promise<boolean> {
  if (!isEmailConfigured()) {
    logRegistrationEmailFailure("first-login", "E-mail não configurado (RESEND_API_KEY).");
    return false;
  }

  try {
    const admin = createAdminClient();
    const { data, error } = await admin.auth.admin.getUserById(profileId);

    if (error || !data.user?.email) {
      logRegistrationEmailFailure("first-login", error?.message ?? `Usuário ${profileId} sem e-mail.`);
      return false;
    }

    const user = data.user;
    const accountEmail = user.email?.trim().toLowerCase();
    if (!accountEmail) {
      logRegistrationEmailFailure("first-login", `Usuário ${profileId} sem e-mail.`);
      return false;
    }
    const metadata = user.user_metadata ?? {};
    if (metadata[FIRST_APP_LOGIN_FLAG]) {
      return false;
    }

    const { data: superAdminRows } = await admin
      .from("memberships")
      .select("id")
      .eq("profile_id", profileId)
      .eq("role", "super_admin")
      .limit(1);

    const stamp = new Date().toISOString();
    const { error: markError } = await admin.auth.admin.updateUserById(profileId, {
      user_metadata: {
        ...metadata,
        [FIRST_APP_LOGIN_FLAG]: superAdminRows?.length ? stamp : stamp,
      },
    });

    if (markError) {
      logRegistrationEmailFailure("first-login", markError.message);
      return false;
    }

    if (superAdminRows?.length) {
      return false;
    }

    const refreshed = await admin.auth.admin.getUserById(profileId);
    if (refreshed.data.user?.user_metadata?.[FIRST_APP_LOGIN_FLAG] !== stamp) {
      return false;
    }

    const [{ data: profile }, { data: membershipRows }, { data: requestRows }] = await Promise.all([
      admin.from("profiles").select("full_name").eq("id", profileId).maybeSingle(),
      admin
        .from("memberships")
        .select("role, condominium:condominiums(name, slug)")
        .eq("profile_id", profileId),
      admin
        .from("registration_requests")
        .select("status, profile_type, condominium:condominiums(name, slug)")
        .eq("profile_id", profileId)
        .order("created_at", { ascending: false })
        .limit(5),
    ]);

    const fullName =
      profile?.full_name?.trim() ||
      readAuthSignupName(metadata, "") ||
      accountEmail.split("@")[0] ||
      "Usuário";

    const membershipLines = (membershipRows ?? [])
      .map((row) => {
        const condominium = readJoinedCondominium(
          row.condominium as { name: string; slug: string } | { name: string; slug: string }[] | null,
        );
        if (!condominium) {
          return null;
        }

        const name = formatCondominiumDisplayName(condominium.name, condominium.slug);
        return `${name} — ${getMemberRoleLabel(row.role as Role)}`;
      })
      .filter((line): line is string => Boolean(line));

    const requestLines = (requestRows ?? [])
      .map((row) => {
        const condominium = readJoinedCondominium(
          row.condominium as { name: string; slug: string } | { name: string; slug: string }[] | null,
        );
        const condoName = condominium
          ? formatCondominiumDisplayName(condominium.name, condominium.slug)
          : "Condomínio";
        const statusLabel =
          REGISTRATION_REQUEST_STATUS_LABELS[
            row.status as keyof typeof REGISTRATION_REQUEST_STATUS_LABELS
          ] ?? row.status;

        return `${condoName} — ${getRegistrationProfileTypeLabel(row.profile_type)} — ${statusLabel}`;
      });

    const accessSummary =
      membershipLines.length > 0
        ? membershipLines.map((line) => `- ${line}`).join("\n")
        : "Ainda sem vínculo com condomínio.";
    const requestSummary =
      requestLines.length > 0
        ? requestLines.map((line) => `- ${line}`).join("\n")
        : "Nenhuma solicitação de cadastro encontrada.";

    const text = [
      "Olá,",
      "",
      `${fullName} entrou no Granja Brasil pela primeira vez.`,
      "",
      `E-mail: ${accountEmail}`,
      "",
      "Condomínios:",
      accessSummary,
      "",
      "Cadastros:",
      requestSummary,
      "",
      "Acompanhe os novos acessos nas solicitações de cadastro.",
    ].join("\n");

    const subject = `Primeiro acesso — ${fullName}`;
    const link = `${getSiteUrl()}/app/${getGranjaCondoSlug()}/settings/registration-requests`;
    const recipients = (await getGranjaReleaseEmails()).filter(
      (email) => email.toLowerCase() !== accountEmail,
    );

    if (recipients.length === 0) {
      logRegistrationEmailFailure("first-login", `Nenhum super admin para o primeiro acesso de ${accountEmail}.`);
      return false;
    }

    let sent = false;

    for (const email of recipients) {
      const result = await sendEmail({
        to: [email],
        subject,
        text,
        html: buildEmailLayout({
          preview: subject,
          title: "Primeiro acesso",
          bodyHtml: textToHtmlParagraphs(text),
          actionLabel: "Ver cadastros",
          actionUrl: link,
        }),
        tags: [{ name: "category", value: "first-app-login" }],
      });

      if (!result.ok) {
        logRegistrationEmailFailure("first-login", `${email}: ${result.error}`);
      }

      sent = sent || result.ok;
    }

    return sent;
  } catch (error) {
    logRegistrationEmailFailure(
      "first-login",
      error instanceof Error ? error.message : "Falha ao avisar o primeiro acesso.",
    );
    return false;
  }
}
