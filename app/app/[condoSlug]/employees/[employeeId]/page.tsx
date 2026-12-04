import Link from "next/link";
import { notFound } from "next/navigation";
import { RESIDENT_TYPES } from "@/lib/constants";
import { requireResidentEmployeeScope } from "@/lib/residents/unit-employees";
import { getResidentById } from "@/lib/services/residents";
import { listUnitsByCondominium } from "@/lib/services/units";
import { ErrorAlert } from "@/components/shared/feedback";
import { PageHeader } from "@/components/shared/page-shell";
import { UnitEmployeeDeleteButton } from "@/components/residents/unit-employee-delete-button";
import { UnitEmployeeForm } from "@/components/residents/unit-employee-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface EditEmployeePageProps {
  params: Promise<{ condoSlug: string; employeeId: string }>;
}

export default async function EditEmployeePage({ params }: EditEmployeePageProps) {
  const { condoSlug, employeeId } = await params;
  const { access, unitIds } = await requireResidentEmployeeScope(condoSlug);

  const employeeResult = await getResidentById(employeeId, {
    condominiumId: access.condominium.id,
    useAdmin: true,
  });

  if (!employeeResult.ok) {
    notFound();
  }

  const employee = employeeResult.data;
  if (employee.type !== RESIDENT_TYPES.EMPLOYEE || !unitIds.includes(employee.unit_id)) {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <ErrorAlert message="Você só pode editar funcionários da sua unidade." />
        <Button variant="outline" asChild>
          <Link href={`/app/${condoSlug}/employees`}>Voltar</Link>
        </Button>
      </div>
    );
  }

  const unitsResult = await listUnitsByCondominium(access.condominium.id);
  if (!unitsResult.ok) {
    return <ErrorAlert message={unitsResult.error} />;
  }

  const units = unitsResult.data.filter((unit) => unitIds.includes(unit.id));

  return (
    <div className="mx-auto max-w-lg space-y-6">
      <PageHeader title="Editar funcionário" description={employee.full_name} />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Dados do funcionário</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <UnitEmployeeForm
            condoSlug={condoSlug}
            units={units}
            mode="edit"
            employeeId={employee.id}
            defaultValues={{
              unitId: employee.unit_id,
              fullName: employee.full_name,
              email: employee.email,
              phone: employee.phone,
              photoUrl: employee.photo_url,
            }}
          />
          <UnitEmployeeDeleteButton
            condoSlug={condoSlug}
            employeeId={employee.id}
            employeeName={employee.full_name}
          />
        </CardContent>
      </Card>
    </div>
  );
}
