-- Número do pedido na Saipos (sale_number), o que aparece na tela da Saipos e no cupom (dono, 12/12/2026):
-- para achar na Saipos os consumos a atribuir. O robô (sincronizar-saipos versão 13) grava daqui em diante.
alter table public.saipos_vendas add column numero integer;
alter table public.consumos_fiado add column numero integer;
comment on column public.saipos_vendas.numero is 'Número do pedido na Saipos (sale_number), o que aparece na tela e no cupom.';
comment on column public.consumos_fiado.numero is 'Número do pedido na Saipos (sale_number).';
