-- Tela do DRE (dono, 15/12/2026; módulo financeiro, etapa 2). DRE do mês por unidade, no formato da planilha do dono.
-- Fontes automáticas: faturamento e descontos da Saipos; frees, entregadores e vales dos caixas fechados; gastos do cofre.
-- Linhas sem fonte ainda (impostos, salários etc.): o dono digita o valor do mês (dre_valores) até o extrato bancário entrar.
-- dre_contas.fonte diz qual valor automático cai na linha (definido por SQL).
alter table public.dre_contas add column if not exists fonte text
  check (fonte in ('saipos_descontos', 'caixa_frees_pix', 'caixa_frees_dinheiro', 'caixa_entregadores', 'caixa_vales'));

create table public.dre_valores (
  unidade text not null references public.unidades(codigo),
  mes date not null check (extract(day from mes) = 1),
  conta_id bigint not null references public.dre_contas(id),
  valor numeric(12, 2) not null,
  observacao text check (char_length(observacao) <= 300),
  atualizado_por uuid default auth.uid(),
  atualizado_em timestamptz not null default now(),
  primary key (unidade, mes, conta_id)
);
alter table public.dre_valores enable row level security;
create policy "dono ve" on public.dre_valores for select to authenticated using ((select private.eh_dono()));
create policy "dono inclui" on public.dre_valores for insert to authenticated with check ((select private.eh_dono()));
create policy "dono altera" on public.dre_valores for update to authenticated using ((select private.eh_dono())) with check ((select private.eh_dono()));
create policy "dono apaga" on public.dre_valores for delete to authenticated using ((select private.eh_dono()));
grant select, insert, update, delete on public.dre_valores to authenticated;
create trigger registrar_alteracao after insert or update or delete on public.dre_valores
  for each row execute function private.registrar_alteracao();

drop policy "equipe da unidade vê" on public.alteracoes;
create policy "equipe da unidade vê" on public.alteracoes for select to authenticated
using (case when tabela in ('cofre_lancamentos', 'cofre_sangrias', 'dre_contas', 'dre_valores') then (select private.eh_dono())
            else private.eh_equipe(unidade) end);

-- Faturamento do mês para o DRE (sem cancelados; fiado incluído, como no Painel). Só o dono.
create or replace function public.dre_faturamento(p_unidade text, p_mes date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select private.eh_dono()) then raise exception 'Só o dono vê o DRE.'; end if;
  return (
    select jsonb_build_object(
      'pedidos', count(*),
      'total', coalesce(sum(total), 0),
      'itens', coalesce(sum(coalesce(valor_itens, total - coalesce(taxa_entrega, 0) - coalesce(acrescimo, 0) + coalesce(desconto, 0))), 0),
      'entrega', coalesce(sum(taxa_entrega), 0),
      'acrescimo', coalesce(sum(acrescimo), 0),
      'desconto', coalesce(sum(desconto), 0),
      'sem_detalhe', count(*) filter (where valor_itens is null))
    from public.saipos_vendas
    where unidade = p_unidade and not cancelada
      and data >= p_mes and data < (p_mes + interval '1 month')::date);
end $$;
revoke execute on function public.dre_faturamento(text, date) from public, anon;
grant execute on function public.dre_faturamento(text, date) to authenticated;

-- Linhas que recebem valor automático (as contas do plano são cadastradas por SQL, fora deste arquivo).
update public.dre_contas set fonte = 'saipos_descontos' where grupo = 'Custos com Vendas' and nome = 'Descontos';
update public.dre_contas set fonte = 'caixa_entregadores' where grupo = 'Custos com Vendas' and nome = 'Custo com Tele entrega/ Taxa de entrega';
update public.dre_contas set fonte = 'caixa_frees_pix' where grupo = 'Despesas com Pessoas' and nome = 'Free e extras';
update public.dre_contas set fonte = 'caixa_frees_dinheiro' where grupo = 'Despesas com Pessoas' and nome = 'Extras Pagos em Caixa';
update public.dre_contas set fonte = 'caixa_vales' where grupo = 'Despesas com Pessoas' and nome = 'Antecipações';
