-- Portaria não lê o mural do condomínio nem avisos gerais da Granja.
-- Continua vendo o que ela mesma enviou e o que foi dirigido ao perfil dela.
-- "mancas" entra no mesmo bloco de Manacás e Mangabeiras.

create or replace function public.condominium_doorman_block_id(p_condominium_id uuid)
returns text
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select case
    when c.slug ilike '%jacaranda%' or c.slug ilike '%jequitiba%'
      or c.name ilike '%jacarand%' or c.name ilike '%jequitib%'
      then 'jacarandas-jequitibas'
    when c.slug ilike '%manca%' or c.slug ilike '%mangabeira%'
      or c.name ilike '%manac%' or c.name ilike '%mangabeir%'
      then 'manacas-mangabeiras'
    when c.slug ilike '%cambuca%' or c.slug ilike '%jabuticabeira%'
      or c.name ilike '%cambuc%' or c.name ilike '%jabuticabeir%'
      then 'cambucas-jabuticabeiras'
    when c.slug ilike '%bouganvil%' or c.slug ilike '%acacia%' or c.slug ilike '%cerejeira%'
      or c.name ilike '%bouganvil%' or c.name ilike '%acácia%' or c.name ilike '%acacia%'
      or c.name ilike '%cerejeir%'
      then 'bouganville-acacias-cerejeiras'
    else null
  end
  from public.condominiums c
  where c.id = p_condominium_id;
$$;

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
          and (
            (
              a.condominium_id is distinct from public.granja_condominium_id()
              and exists (
                select 1
                from public.memberships m
                where m.profile_id = auth.uid()
                  and m.condominium_id = a.condominium_id
                  and m.role = 'resident'
              )
            )
            or (
              a.condominium_id = public.granja_condominium_id()
              and exists (
                select 1
                from public.memberships m
                where m.profile_id = auth.uid()
                  and m.condominium_id is distinct from public.granja_condominium_id()
                  and m.role = 'resident'
              )
            )
          )
        )
      )
  );
$$;
