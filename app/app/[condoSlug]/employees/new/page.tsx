import Link from "next/link";
import { requireResidentEmployeeScope } from "@/lib/residents/unit-employees";
import { listUnitsByCondominium } from "@/lib/services/units";
import { ErrorAlert } from "@/components/shared/feedback";
import { PageHeader } from "@/components/shared/page-shell";
import { UnitEmployeeForm } from "@/components/residents/unit-employee-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface NewEmployeePageProps {
  params: Promise<{ condoSlug: string }>;
}

export default async function NewEmployeePage({ params }: NewEmployeePageProps) {
  const { condoSlug } = await params;
  const { access, unitIds } = await requireResidentEmployeeScope(condoSlug);

  if (unitIds.length === 0) {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <ErrorAlert message="Sua conta não está vinculada a uma unidade." />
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
      <PageHeader
        title="Novo funcionário"
        description="O funcionário fica vinculado à sua unidade."
      />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Dados do funcionário</CardTitle>
        </CardHeader>
        <CardContent>
          <UnitEmployeeForm condoSlug={condoSlug} units={units} mode="create" />
        </CardContent>
      </Card>
    </div>
  );
}
