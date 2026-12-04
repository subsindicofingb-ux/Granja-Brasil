-- Troca de proprietário ou inquilino.
-- O histórico guardado fica oculto para quem ocupa a unidade depois.
-- Execute este arquivo inteiro no SQL Editor do Supabase.

alter table public.residents
  add column if not exists occupancy_ended_at timestamptz;

alter table public.reservations
  add column if not exists archived_at timestamptz;

alter table public.vehicles
  add column if not exists archived_at timestamptz;

comment on column public.residents.occupancy_ended_at is
  'Preenchido quando a ocupação de proprietário ou inquilino é encerrada e o cadastro fica só para a administração.';

comment on column public.reservations.archived_at is
  'Ocupação encerrada. Moradores atuais não veem. A administração ainda vê.';

comment on column public.vehicles.archived_at is
  'Ocupação encerrada. O próximo ocupante não vê este veículo.';

-- O e-mail e o telefone da ocupação encerrada podem ser usados de novo na mesma unidade.
drop index if exists public.residents_unique_email_per_unit_idx;
create unique index residents_unique_email_per_unit_idx
  on public.residents (unit_id, lower(trim(email)))
  where occupancy_ended_at is null
    and email is not null
    and char_length(trim(email)) > 0;

drop index if exists public.residents_unique_phone_per_unit_idx;
create unique index residents_unique_phone_per_unit_idx
  on public.residents (unit_id, regexp_replace(phone, '\D', '', 'g'))
  where occupancy_ended_at is null
    and phone is not null
    and char_length(regexp_replace(phone, '\D', '', 'g')) > 0;

create or replace function public.owns_unit(p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.residents r
    where r.unit_id = p_unit_id
      and r.profile_id = auth.uid()
      and r.occupancy_ended_at is null
  );
$$;

create or replace function public.shares_unit_with_auth_user(p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.residents r
    where r.unit_id = p_unit_id
      and r.profile_id = auth.uid()
      and r.occupancy_ended_at is null
  );
$$;

drop policy if exists "reservations_select" on public.reservations;
create policy "reservations_select"
on public.reservations
for select
to authenticated
using (
  public.is_condo_staff(public.condominium_id_for_common_area(common_area_id))
  or public.is_condo_doorman(public.condominium_id_for_common_area(common_area_id))
  or public.is_condo_employee(public.condominium_id_for_common_area(common_area_id))
  or (
    archived_at is null
    and public.is_condo_member(public.condominium_id_for_common_area(common_area_id))
    and public.owns_unit(unit_id)
  )
  or (
    archived_at is null
    and public.can_use_granja_shared_common_areas()
    and public.is_granja_common_area(common_area_id)
    and public.owns_unit(unit_id)
  )
);

drop policy if exists "vehicles_select" on public.vehicles;
create policy "vehicles_select"
on public.vehicles
for select
to authenticated
using (
  public.is_condo_staff(condominium_id)
  or (
    public.is_condo_doorman(condominium_id)
    and status = 'approved'
  )
  or (
    public.is_condo_employee(condominium_id)
    and status = 'approved'
  )
  or (
    archived_at is null
    and public.shares_unit_with_auth_user(unit_id)
  )
);

drop policy if exists "residents_select" on public.residents;
create policy "residents_select"
on public.residents
for select
to authenticated
using (
  public.is_condo_staff(public.condominium_id_for_unit(unit_id))
  or public.is_block_staff(public.condominium_id_for_unit(unit_id))
  or public.is_condo_doorman(public.condominium_id_for_unit(unit_id))
  or public.is_block_doorman(public.condominium_id_for_unit(unit_id))
  or public.is_condo_employee(public.condominium_id_for_unit(unit_id))
  or (
    occupancy_ended_at is null
    and public.shares_unit_with_auth_user(unit_id)
  )
  or profile_id = auth.uid()
);
