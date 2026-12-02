-- Aviso sem destinatário fica só no condomínio de origem.
-- A Granja não replica o mural em todos os condomínios.
-- Síndico de outro condomínio só vê aviso da Granja quando o destino é o condomínio dele.

create or replace function public.is_announcement_visible_to_profile(p_announcement_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select exists (
    select 1
    from public.announcements a
    where a.id = p_announcement_id
      and public.is_announcement_visible_to_members(
        a.publication_status,
        a.published_at,
        a.expires_at
      )
      and not (
        (
          public.is_condo_doorman(a.condominium_id)
          or public.is_block_doorman(a.condominium_id)
        )
        and public.is_announcement_syndic_resident_private(a.id)
        and a.created_by is distinct from auth.uid()
        and not public.is_announcement_target_profile(a.id, auth.uid())
      )
      and (
        a.created_by = auth.uid()
        or public.is_announcement_target_profile(a.id, auth.uid())
        or (
          a.parent_id is not null
          and exists (
            select 1
            from public.announcements parent
            where parent.id = a.parent_id
              and parent.created_by = auth.uid()
          )
        )
        or (
          not a.staff_only
          and not public.announcement_has_target_profiles(a.id)
          and a.target_condominium_id is not null
          and coalesce(a.target_condominium_staff_only, true) = false
          and exists (
            select 1
            from public.memberships m
            where m.profile_id = auth.uid()
              and m.condominium_id = a.target_condominium_id
              and m.role = 'resident'
          )
        )
        or (
          not a.staff_only
          and not public.announcement_has_target_profiles(a.id)
          and a.target_condominium_id is null
          and exists (
            select 1
            from public.memberships m
            where m.profile_id = auth.uid()
              and m.condominium_id = a.condominium_id
              and m.role = 'resident'
          )
        )
      )
  );
$$;

drop policy if exists "announcements_select_staff" on public.announcements;

create policy "announcements_select_staff"
on public.announcements
for select
to authenticated
using (
  (
    staff_only = true
    and created_by = auth.uid()
  )
  or (
    public.is_condo_staff(condominium_id)
    and not public.is_condo_doorman(condominium_id)
    and not public.is_block_doorman(condominium_id)
  )
  or (
    public.granja_condominium_id() is not null
    and condominium_id = public.granja_condominium_id()
    and target_profile_id is null
    and target_condominium_id is not null
    and exists (
      select 1
      from public.memberships m
      where m.profile_id = auth.uid()
        and public.is_condo_staff(m.condominium_id)
        and m.condominium_id = target_condominium_id
        and m.condominium_id <> public.granja_condominium_id()
    )
  )
);
