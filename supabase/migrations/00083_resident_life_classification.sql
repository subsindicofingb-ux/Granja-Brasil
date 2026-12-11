-- Condição do morador: parentesco, nascimento e marcas que mudam ao longo da vida
-- (criança, idoso, PCD). Pode ser alterada no cadastro a qualquer momento.

alter table public.residents
  add column if not exists birth_date date,
  add column if not exists relationship text,
  add column if not exists lives_in_unit boolean not null default true,
  add column if not exists conditions text[] not null default '{}';

alter table public.residents
  drop constraint if exists residents_relationship_known;

alter table public.residents
  add constraint residents_relationship_known
  check (
    relationship is null
    or relationship in ('spouse', 'child', 'parent', 'sibling', 'grandchild', 'other')
  );

alter table public.residents
  drop constraint if exists residents_conditions_known;

alter table public.residents
  add constraint residents_conditions_known
  check (
    conditions <@ array[
      'child',
      'elderly',
      'wheelchair',
      'visual',
      'hearing',
      'intellectual',
      'other'
    ]::text[]
  );
