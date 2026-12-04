import Link from "next/link";
import Image from "next/image";
import { Plus } from "lucide-react";
import { listUnitEmployeesForResident } from "@/lib/residents/unit-employees";
import { formatUnitWithTower } from "@/lib/residents/labels";
import { toProtectedUploadSrc } from "@/lib/storage/condo-upload-path";
import { ErrorAlert } from "@/components/shared/feedback";
import { EmptyState, PageHeader } from "@/components/shared/page-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

interface EmployeesPageProps {
  params: Promise<{ condoSlug: string }>;
}

export default async function EmployeesPage({ params }: EmployeesPageProps) {
  const { condoSlug } = await params;
  const listed = await listUnitEmployeesForResident(condoSlug);

  if (!listed.ok) {
    return <ErrorAlert message={listed.error} />;
  }

  const { employees, unitIds } = listed.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Funcionários"
        description="Cadastre, edite ou exclua os funcionários da sua unidade."
        action={
          unitIds.length > 0 ? (
            <Button asChild>
              <Link href={`/app/${condoSlug}/employees/new`}>
                <Plus className="h-4 w-4" />
                Cadastrar funcionário
              </Link>
            </Button>
          ) : null
        }
      />

      {unitIds.length === 0 ? (
        <EmptyState
          title="Nenhuma unidade vinculada"
          description="Sua conta ainda não está ligada a uma unidade. O condomínio precisa aprovar o cadastro."
        />
      ) : employees.length === 0 ? (
        <EmptyState
          title="Nenhum funcionário"
          description="Cadastre diarista, caseiro ou outro funcionário da sua unidade."
          action={
            <Button asChild>
              <Link href={`/app/${condoSlug}/employees/new`}>Cadastrar funcionário</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {employees.map((employee) => (
            <Card key={employee.id}>
              <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border bg-muted">
                    {employee.photo_url ? (
                      <Image
                        src={toProtectedUploadSrc(employee.photo_url)}
                        alt={employee.full_name}
                        fill
                        className="object-cover"
                        unoptimized
                      />
                    ) : (
                      <span className="flex h-full items-center justify-center text-xs text-muted-foreground">
                        Sem foto
                      </span>
                    )}
                  </div>
                  <div>
                  <p className="font-medium">{employee.full_name}</p>
                  <p className="text-sm text-muted-foreground">
                    {formatUnitWithTower(employee.unit)}
                    {employee.phone ? ` · ${employee.phone}` : ""}
                    {employee.email ? ` · ${employee.email}` : ""}
                  </p>
                  </div>
                </div>
                <Button variant="outline" asChild>
                  <Link href={`/app/${condoSlug}/employees/${employee.id}`}>Editar</Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
