-- Proprietário, morador e responsável podem valer juntos na mesma pessoa.
-- Não troca o tipo só porque a pessoa também mora ou é a responsável.

alter table public.residents
  add column if not exists is_responsible boolean not null default false;

update public.residents
set is_responsible = true
where type = 'responsible'
  and is_responsible = false;
