import { redirect } from "next/navigation";
import { requireCondoAccess } from "@/lib/auth/access";
import { getResidentUnitIds } from "@/lib/auth/unit-scope";
import { RESIDENT_TYPES, ROLES } from "@/lib/constants";
import { listResidentsByCondominium, type ResidentWithUnit } from "@/lib/services/residents";
import { serviceError, serviceOk, type ServiceResult } from "@/lib/services/types";

export async function requireResidentEmployeeScope(condoSlug: string) {
  const access = await requireCondoAccess(condoSlug);

  if (access.role !== ROLES.RESIDENT) {
    redirect(`/app/${condoSlug}`);
  }

  const unitIds = await getResidentUnitIds(access.profile.id, access.condominium.id);
  return { access, unitIds };
}

export async function listUnitEmployeesForResident(
  condoSlug: string,
): Promise<ServiceResult<{ employees: ResidentWithUnit[]; unitIds: string[] }>> {
  const { access, unitIds } = await requireResidentEmployeeScope(condoSlug);

  if (unitIds.length === 0) {
    return serviceOk({ employees: [], unitIds });
  }

  const listed = await Promise.all(
    unitIds.map((unitId) =>
      listResidentsByCondominium({
        condominiumId: access.condominium.id,
        unitId,
        occupancy: "active",
        useAdmin: true,
      }),
    ),
  );

  const failed = listed.find((result) => !result.ok);
  if (failed && !failed.ok) {
    return serviceError(failed.error);
  }

  const employees = listed
    .flatMap((result) => (result.ok ? result.data : []))
    .filter((resident) => resident.type === RESIDENT_TYPES.EMPLOYEE);

  return serviceOk({ employees, unitIds });
}
