import { redirect } from "next/navigation";
import { requireCondoAccess } from "@/lib/auth/access";
import { isCommercialCondominium } from "@/lib/condominiums/commercial";

interface CommercialAreasLayoutProps {
  children: React.ReactNode;
  params: Promise<{ condoSlug: string }>;
}

export default async function CommercialAreasLayout({
  children,
  params,
}: CommercialAreasLayoutProps) {
  const { condoSlug } = await params;
  const access = await requireCondoAccess(condoSlug);

  if (isCommercialCondominium(access.condominium)) {
    redirect(`/app/${condoSlug}`);
  }

  return children;
}
