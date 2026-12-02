"use client";

import { useActionState } from "react";
import { releaseOrphanSignupAction } from "@/lib/actions/registration-requests";
import { getMemberRoleLabel } from "@/lib/auth/member-roles";
import { isGeneralCondominium } from "@/lib/condominiums/display";
import { ROLES, type Role } from "@/lib/constants";
import type { OrphanSignupAccount, PublicCondominiumOption } from "@/lib/services/registration-requests";
import { FormAlert } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { formatDateTime } from "@/lib/utils";

interface OrphanSignupReleaseListProps {
  condoSlug: string;
  accounts: OrphanSignupAccount[];
  condominiums: PublicCondominiumOption[];
  assignableRoles: Role[];
}

export function OrphanSignupReleaseList({
  condoSlug,
  accounts,
  condominiums,
  assignableRoles,
}: OrphanSignupReleaseListProps) {
  if (accounts.length === 0) {
    return null;
  }

  const buildings = condominiums.filter((condo) => !isGeneralCondominium(condo.slug));
  const roles = assignableRoles.filter((role) => role !== ROLES.SUPER_ADMIN);

  return (
    <section className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4">
      <h2 className="text-base font-semibold text-amber-950">
        Contas criadas sem solicitação ({accounts.length})
      </h2>
      <p className="text-sm text-amber-950">
        A pessoa já criou a conta, mas o e-mail de liberação não foi enviado. Escolha o condomínio
        e a função para liberar o acesso e avisar, sem pedir um novo cadastro.
      </p>
      {buildings.length === 0 && (
        <p className="text-sm text-amber-950">
          Não foi possível carregar os condomínios para liberar estas contas.
        </p>
      )}
      {accounts.map((account) => (
        <OrphanSignupReleaseForm
          key={account.profileId}
          condoSlug={condoSlug}
          account={account}
          condominiums={buildings}
          assignableRoles={roles.length > 0 ? roles : [ROLES.SYNDIC]}
        />
      ))}
    </section>
  );
}

function OrphanSignupReleaseForm({
  condoSlug,
  account,
  condominiums,
  assignableRoles,
}: {
  condoSlug: string;
  account: OrphanSignupAccount;
  condominiums: PublicCondominiumOption[];
  assignableRoles: Role[];
}) {
  const [state, formAction, pending] = useActionState(releaseOrphanSignupAction, {});
  const defaultRole = assignableRoles.includes(ROLES.SYNDIC) ? ROLES.SYNDIC : assignableRoles[0];

  return (
    <form action={formAction} className="space-y-3 rounded-lg border bg-card p-3 text-sm">
      <input type="hidden" name="condo_slug" value={condoSlug} />
      <input type="hidden" name="profile_id" value={account.profileId} />

      <div>
        <p className="font-medium">{account.fullName}</p>
        <p className="text-muted-foreground">{account.email || "E-mail não encontrado"}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          Conta criada em {formatDateTime(account.createdAt)}
        </p>
      </div>

      <FormAlert error={state.error} success={state.success} />

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`condominium_${account.profileId}`}>Condomínio</Label>
          <select
            id={`condominium_${account.profileId}`}
            name="condominium_id"
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
            defaultValue=""
            required
            disabled={condominiums.length === 0 || pending}
          >
            <option value="" disabled>
              Selecione o condomínio
            </option>
            {condominiums.map((condo) => (
              <option key={condo.id} value={condo.id}>
                {condo.name}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-2">
          <Label htmlFor={`role_${account.profileId}`}>Função</Label>
          <select
            id={`role_${account.profileId}`}
            name="role"
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
            defaultValue={defaultRole}
            required
            disabled={pending}
          >
            {assignableRoles.map((role) => (
              <option key={role} value={role}>
                {getMemberRoleLabel(role)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <Button
        type="submit"
        className="bg-amber-500 text-amber-950 hover:bg-amber-400"
        disabled={pending || condominiums.length === 0 || !account.email}
      >
        {pending ? "Enviando..." : "Liberar e avisar por e-mail"}
      </Button>
    </form>
  );
}
