-- DRE (dono, 15/12/2026): o faturamento da planilha do DRE é separado em produtos, taxa de entrega e acréscimos,
-- e os descontos entram como custo. A Saipos entrega isso em cada venda (total_amount = itens + entrega + acréscimo − desconto);
-- o robô (sincronizar-saipos versão 14) passa a gravar os quatro valores. Vendas antigas: recarregadas pela fila.
alter table public.saipos_vendas
  add column if not exists valor_itens numeric(12,2),
  add column if not exists taxa_entrega numeric(12,2),
  add column if not exists desconto numeric(12,2),
  add column if not exists acrescimo numeric(12,2);
