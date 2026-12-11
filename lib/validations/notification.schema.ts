import { z } from "zod";

export const unitNotificationFormSchema = z.object({
  title: z.string().trim().min(1, "Informe o assunto.").max(200, "Assunto muito longo."),
  body: z.string().trim().min(1, "Informe a mensagem.").max(10000, "Mensagem muito longa."),
  target_condominium_id: z.string().uuid().optional(),
  target_unit_id: z.string().uuid("Selecione a unidade."),
  target_resident_id: z.string().uuid("Selecione o destinatário da unidade."),
  confirm_recipient: z.custom<string>(
    (value) => value === "1",
    "Confirme o destinatário antes de enviar a correspondência sigilosa.",
  ),
});

export function parseUnitNotificationFormData(formData: FormData) {
  return unitNotificationFormSchema.safeParse({
    title: formData.get("title"),
    body: formData.get("body"),
    target_condominium_id: formData.get("target_condominium_id") || undefined,
    target_unit_id: formData.get("target_unit_id"),
    target_resident_id: formData.get("target_resident_id"),
    confirm_recipient: formData.get("confirm_recipient"),
  });
}

export const unitNotificationReplySchema = z.object({
  notification_id: z.string().uuid(),
  body: z.string().trim().min(1, "Informe a resposta.").max(10000, "Resposta muito longa."),
});

export function parseUnitNotificationReplyFormData(formData: FormData) {
  return unitNotificationReplySchema.safeParse({
    notification_id: formData.get("notification_id"),
    body: formData.get("body"),
  });
}

export function getNotificationAttachmentFromForm(formData: FormData): File | null {
  const value = formData.get("attachment");
  return value instanceof File && value.size > 0 ? value : null;
}
