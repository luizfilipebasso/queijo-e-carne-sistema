-- Mês do DRE da nota de compra (dono, 22/12/2026): fornecedores emitem no fim do mês e entregam no mês seguinte; a compra conta no mês em
-- que chegou, junto com o estoque. Vazio = mês da emissão.
alter table public.notas_compra add column dre_mes date check (extract(day from dre_mes) = 1);
grant update (dre_mes) on public.notas_compra to authenticated;
