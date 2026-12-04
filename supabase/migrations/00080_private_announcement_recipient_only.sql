-- Mensagem com destinatário específico não é mural.
-- Só quem escreveu e quem foi escolhido conseguem ler, inclusive o super admin.
-- Resposta herda o sigilo da mensagem original.

create or replace function public.announcement_is_private(p_announcement_id uuid)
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
      and public.announcement_has_target_profiles(coalesce(a.parent_id, a.id))
  );
$$;

create or replace function public.viewer_can_read_private_announcement(p_announcement_id uuid)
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
      and (
        a.created_by = auth.uid()
        or public.is_announcement_target_profile(coalesce(a.parent_id, a.id), auth.uid())
        or (
          a.parent_id is not null
          and exists (
            select 1
            from public.announcements parent
            where parent.id = a.parent_id
              and parent.created_by = auth.uid()
          )
        )
      )
  );
$$;

grant execute on function public.announcement_is_private(uuid) to authenticated;
grant execute on function public.viewer_can_read_private_announcement(uuid) to authenticated;

drop policy if exists "announcements_select_staff" on public.announcements;

create policy "announcements_select_staff"
on public.announcements
for select
to authenticated
using (
  (
    public.announcement_is_private(id)
    and public.viewer_can_read_private_announcement(id)
  )
  or (
    not public.announcement_is_private(id)
    and (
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
    )
  )
);

drop policy if exists "announcement_target_profiles_select" on public.announcement_target_profiles;

create policy "announcement_target_profiles_select"
on public.announcement_target_profiles
for select
to authenticated
using (
  profile_id = auth.uid()
  or exists (
    select 1
    from public.announcements a
    where a.id = announcement_id
      and (
        a.created_by = auth.uid()
        or public.is_announcement_target_profile(coalesce(a.parent_id, a.id), auth.uid())
      )
  )
);
