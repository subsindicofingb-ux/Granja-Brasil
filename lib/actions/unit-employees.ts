"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { AuthActionState } from "@/lib/auth/types";
import { RESIDENT_TYPES } from "@/lib/constants";
import { requireResidentEmployeeScope } from "@/lib/residents/unit-employees";
import {
  createResident,
  deleteResident,
  getResidentById,
  updateResident,
} from "@/lib/services/residents";
import {
  formDataHasRemovePhoto,
  resolvePhotoUrl,
  uploadCondoImage,
} from "@/lib/storage/upload-image";

function revalidateEmployeePaths(condoSlug: string, employeeId?: string) {
  revalidatePath(`/app/${condoSlug}`);
  revalidatePath(`/app/${condoSlug}/employees`);
  revalidatePath(`/app/${condoSlug}/units`);
  if (employeeId) {
    revalidatePath(`/app/${condoSlug}/employees/${employeeId}`);
  }
}

function getPhotoFile(formData: FormData): File | null {
  const value = formData.get("photo");
  return value instanceof File && value.size > 0 ? value : null;
}

function readEmployeeFields(formData: FormData) {
  return {
    fullName: String(formData.get("full_name") ?? "").trim(),
    email: String(formData.get("email") ?? "").trim(),
    phone: String(formData.get("phone") ?? "").trim(),
    unitId: String(formData.get("unit_id") ?? "").trim(),
  };
}

export async function createUnitEmployeeAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const fields = readEmployeeFields(formData);
  const { access, unitIds } = await requireResidentEmployeeScope(condoSlug);

  if (!fields.fullName) {
    return { error: "Informe o nome do funcionário." };
  }

  if (!unitIds.includes(fields.unitId)) {
    return { error: "Escolha a unidade em que você mora." };
  }

  const uploadResult = await uploadCondoImage({
    condominiumId: access.condominium.id,
    folder: "residents",
    file: getPhotoFile(formData),
  });

  if (!uploadResult.ok) {
    return { error: uploadResult.error };
  }

  const created = await createResident({
    condominiumId: access.condominium.id,
    unitId: fields.unitId,
    fullName: fields.fullName,
    email: fields.email || null,
    phone: fields.phone || null,
    photoUrl: uploadResult.data,
    type: RESIDENT_TYPES.EMPLOYEE,
    useAdmin: true,
  });

  if (!created.ok) {
    if (/invalid input value for enum|employee/i.test(created.error)) {
      return {
        error:
          "O cadastro de funcionário ainda não está liberado neste condomínio. Peça para aplicar a atualização do banco (tipo funcionário).",
      };
    }

    return { error: created.error };
  }

  revalidateEmployeePaths(condoSlug, created.data.id);
  redirect(`/app/${condoSlug}/employees`);
}

export async function updateUnitEmployeeAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const employeeId = String(formData.get("employee_id") ?? "");
  const fields = readEmployeeFields(formData);
  const { access, unitIds } = await requireResidentEmployeeScope(condoSlug);

  if (!fields.fullName) {
    return { error: "Informe o nome do funcionário." };
  }

  if (!unitIds.includes(fields.unitId)) {
    return { error: "Escolha a unidade em que você mora." };
  }

  const current = await getResidentById(employeeId, {
    condominiumId: access.condominium.id,
    useAdmin: true,
  });

  if (!current.ok) {
    return { error: current.error };
  }

  if (current.data.type !== RESIDENT_TYPES.EMPLOYEE || !unitIds.includes(current.data.unit_id)) {
    return { error: "Você só pode editar funcionários da sua unidade." };
  }

  const uploadResult = await uploadCondoImage({
    condominiumId: access.condominium.id,
    folder: "residents",
    file: getPhotoFile(formData),
  });

  if (!uploadResult.ok) {
    return { error: uploadResult.error };
  }

  const photoUrl = resolvePhotoUrl(
    uploadResult.data,
    current.data.photo_url,
    formDataHasRemovePhoto(formData),
  );

  const updated = await updateResident({
    residentId: employeeId,
    condominiumId: access.condominium.id,
    unitId: fields.unitId,
    fullName: fields.fullName,
    email: fields.email || null,
    phone: fields.phone || null,
    photoUrl,
    type: RESIDENT_TYPES.EMPLOYEE,
    useAdmin: true,
  });

  if (!updated.ok) {
    return { error: updated.error };
  }

  revalidateEmployeePaths(condoSlug, employeeId);
  return { success: "Funcionário atualizado." };
}

export async function deleteUnitEmployeeAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const condoSlug = String(formData.get("condo_slug") ?? "");
  const employeeId = String(formData.get("employee_id") ?? "");
  const { access, unitIds } = await requireResidentEmployeeScope(condoSlug);

  const current = await getResidentById(employeeId, {
    condominiumId: access.condominium.id,
    useAdmin: true,
  });

  if (!current.ok) {
    return { error: current.error };
  }

  if (current.data.type !== RESIDENT_TYPES.EMPLOYEE || !unitIds.includes(current.data.unit_id)) {
    return { error: "Você só pode excluir funcionários da sua unidade." };
  }

  const removed = await deleteResident({
    residentId: employeeId,
    condominiumId: access.condominium.id,
    useAdmin: true,
  });

  if (!removed.ok) {
    return { error: removed.error };
  }

  revalidateEmployeePaths(condoSlug);
  redirect(`/app/${condoSlug}/employees`);
}
