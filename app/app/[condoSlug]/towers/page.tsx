import Link from "next/link";
import { Plus } from "lucide-react";
import { requireCondoAccess } from "@/lib/auth/access";
import { resolveDoormanOperationalPanel } from "@/lib/condominiums/doorman-panel";
import { towerNameInBlock } from "@/lib/residents/labels";
import { listTowersByCondominium } from "@/lib/services/towers";
import { ErrorAlert } from "@/components/shared/feedback";
import { EmptyState, PageHeader } from "@/components/shared/page-shell";
import {
  MobileRecordCard,
  MobileRecordRow,
  ResponsiveRecords,
} from "@/components/shared/responsive-records";
import { Button } from "@/components/ui/button";
import { Suspense } from "react";
import { TableSkeleton } from "@/components/shared/loading-skeleton";

interface TowersPageProps {
  params: Promise<{ condoSlug: string }>;
}

async function TowersContent({ condoSlug }: { condoSlug: string }) {
  const access = await requireCondoAccess(condoSlug);
  const panelResult = await resolveDoormanOperationalPanel(condoSlug);

  if (!panelResult.ok) {
    return <ErrorAlert message={panelResult.error} />;
  }

  const blockPanel = panelResult.data.mode === "block" ? panelResult.data.panel : null;
  let towers: Array<{ id: string; name: string; floors: number | null; condoSlug: string }>;

  if (blockPanel) {
    const slugById = Object.fromEntries(
      blockPanel.condominiums.map((condominium) => [condominium.id, condominium.slug]),
    );
    towers = blockPanel.towers.map((tower) => ({
      id: tower.id,
      floors: tower.floors,
      condoSlug: slugById[tower.condominium_id] ?? condoSlug,
      name: towerNameInBlock(
        tower.name,
        blockPanel.condominiumNamesById[tower.condominium_id] ?? tower.name,
      ),
    }));
  } else {
    const result = await listTowersByCondominium(access.condominium.id);
    if (!result.ok) {
      return <ErrorAlert message={result.error} />;
    }

    towers = result.data.map((tower) => ({
      id: tower.id,
      name: tower.name,
      floors: tower.floors,
      condoSlug,
    }));
  }

  if (towers.length === 0) {
    return (
      <EmptyState
        title="Nenhuma torre cadastrada"
        description="Comece cadastrando a primeira torre ou bloco deste condomínio."
        action={
          access.permissions.canManageStructure ? (
            <Button asChild>
              <Link href={`/app/${condoSlug}/towers/new`}>
                <Plus className="h-4 w-4" />
                Nova torre
              </Link>
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <ResponsiveRecords
      mobile={towers.map((tower) => (
        <MobileRecordCard key={tower.id}>
          <p className="min-w-0 text-base font-semibold leading-snug">{tower.name}</p>
          <MobileRecordRow label="Andares">{tower.floors}</MobileRecordRow>
          <Button className="mt-1 w-full min-h-11" variant="outline" asChild>
            <Link href={`/app/${tower.condoSlug}/towers/${tower.id}`}>
              {access.permissions.canManageStructure ? "Editar" : "Detalhes"}
            </Link>
          </Button>
        </MobileRecordCard>
      ))}
      desktop={
        <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40">
              <tr>
                <th className="px-4 py-3 text-left font-medium">Nome</th>
                <th className="px-4 py-3 text-left font-medium">Andares</th>
                <th className="px-4 py-3 text-right font-medium">Ações</th>
              </tr>
            </thead>
            <tbody>
              {towers.map((tower) => (
                <tr key={tower.id} className="border-b last:border-0">
                  <td className="px-4 py-3 font-medium">{tower.name}</td>
                  <td className="px-4 py-3 text-muted-foreground">{tower.floors}</td>
                  <td className="px-4 py-3 text-right">
                    <Button variant="ghost" size="sm" asChild>
                      <Link href={`/app/${tower.condoSlug}/towers/${tower.id}`}>
                        {access.permissions.canManageStructure ? "Editar" : "Detalhes"}
                      </Link>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      }
    />
  );
}

async function TowersHeader({ condoSlug }: { condoSlug: string }) {
  const access = await requireCondoAccess(condoSlug);

  return (
    <PageHeader
      title="Torres"
      description="Gerencie as torres ou blocos do condomínio."
      action={
        access.permissions.canManageStructure ? (
          <Button asChild>
            <Link href={`/app/${condoSlug}/towers/new`}>
              <Plus className="h-4 w-4" />
              Nova torre
            </Link>
          </Button>
        ) : undefined
      }
    />
  );
}

export default async function TowersPage({ params }: TowersPageProps) {
  const { condoSlug } = await params;

  return (
    <div className="space-y-6">
      <Suspense fallback={<div className="h-16 animate-pulse rounded-lg bg-muted" />}>
        <TowersHeader condoSlug={condoSlug} />
      </Suspense>

      <Suspense fallback={<TableSkeleton rows={4} cols={3} />}>
        <TowersContent condoSlug={condoSlug} />
      </Suspense>
    </div>
  );
}
