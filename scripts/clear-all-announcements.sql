-- Apaga todos os avisos de todos os condomínios para um teste limpo.
-- Respostas, leituras e destinatários saem junto.
-- Não mexe em moradores, unidades, encomendas nem notificações de unidade.

begin;

delete from public.announcements
where parent_id is not null;

delete from public.announcements;

commit;

select count(*) as avisos_restantes from public.announcements;
