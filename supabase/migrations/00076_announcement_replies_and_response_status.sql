-- Morador vê a resposta do síndico na própria conversa.
-- Mensagens particulares ficam com pendência até serem respondidas ou dispensadas.

alter table public.announcements
  add column if not exists response_status text;

alter table public.announcements
  drop constraint if exists announcements_response_status_check;

alter table public.announcements
  add constraint announcements_response_status_check
  check (response_status is null or response_status in ('open', 'answered', 'dismissed'));

update public.announcements as root
set response_status = case
  when exists (
    select 1
    from public.announcements as reply
    where reply.parent_id = root.id
      and reply.created_by is distinct from root.created_by
  ) then 'answered'
  else 'open'
end
where root.parent_id is null
  and root.staff_only = true
  and root.response_status is null;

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
        (
          a.staff_only
          and a.created_by = auth.uid()
        )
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
          and public.announcement_has_target_profiles(a.id)
          and public.is_announcement_target_profile(a.id, auth.uid())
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
              and m.role in ('resident', 'doorman')
          )
        )
        or (
          not a.staff_only
          and not public.announcement_has_target_profiles(a.id)
          and a.target_condominium_id is null
          and (
            (
              a.condominium_id is distinct from public.granja_condominium_id()
              and exists (
                select 1
                from public.memberships m
                where m.profile_id = auth.uid()
                  and m.condominium_id = a.condominium_id
                  and m.role in ('resident', 'doorman')
              )
            )
            or (
              a.condominium_id = public.granja_condominium_id()
              and exists (
                select 1
                from public.memberships m
                where m.profile_id = auth.uid()
                  and m.condominium_id is distinct from public.granja_condominium_id()
                  and m.role in ('resident', 'doorman')
              )
            )
          )
        )
      )
  );
$$;
