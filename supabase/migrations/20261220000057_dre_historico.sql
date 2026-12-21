-- Histórico do DRE (dono, 20/12/2026): os meses da planilha "DRE Queijo e Carne" (SM, mar/2023 a nov/2026), linha por linha,
-- para comparar com os meses do sistema. Divisão de lucro e fundo de reserva ficam de fora (pedido do dono).
-- Os valores são carregados por SQL, fora deste arquivo (nomes de fornecedores e números do negócio não vão para o GitHub).
-- grupo: Faturamento, Impostos e deduções, Custos com Vendas, Custos Variáveis, Gastos Fixos, Despesas com Pessoas,
-- Marketing, Despesas Financeiras, Receitas Não Operacionais, Despesas Não Operacionais. linha: o nome da planilha naquele ano.
create table public.dre_historico (
  unidade text not null references public.unidades(codigo),
  mes date not null check (extract(day from mes) = 1),
  grupo text not null check (grupo in ('Faturamento', 'Impostos e deduções', 'Custos com Vendas', 'Custos Variáveis', 'Gastos Fixos',
    'Despesas com Pessoas', 'Marketing', 'Despesas Financeiras', 'Receitas Não Operacionais', 'Despesas Não Operacionais')),
  linha text not null check (char_length(linha) between 1 and 80),
  ordem int not null,
  valor numeric(12, 2) not null,
  primary key (unidade, mes, grupo, linha)
);
alter table public.dre_historico enable row level security;
create policy "dono ve" on public.dre_historico for select to authenticated using ((select private.eh_dono()));
grant select on public.dre_historico to authenticated;
