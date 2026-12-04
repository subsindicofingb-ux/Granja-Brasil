-- Tangará, Palmeiras - Loja e Escola João de Barro são espaços comerciais.
-- Eles não usam as áreas comuns da Granja.
-- O cadastro de pessoas inclui funcionário.

alter type public.resident_type add value if not exists 'employee';

update public.condominiums
set is_commercial = true
where
  name ilike '%tangar%'
  or slug ilike '%tangar%'
  or name ilike '%palmeiras%loja%'
  or slug ilike '%palmeiras%loja%'
  or slug ilike '%palmeiras-loja%'
  or name ilike '%joão de barro%'
  or name ilike '%joao de barro%'
  or slug ilike '%joao%barro%'
  or slug ilike '%escola%barro%';
