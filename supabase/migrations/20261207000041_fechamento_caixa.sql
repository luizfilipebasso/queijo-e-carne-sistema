-- Fechamento do caixa na Rotina (dono, 07/12/2026). Substitui a planilha do Google.
-- 1. saipos_vendas.pagamentos: as formas de pagamento de cada venda, como a Saipos manda
--    ([{tipo, valor, em}]). Nulo = venda gravada antes desta mudança (recarregar o dia).
-- 2. caixa_fechamentos: um por unidade e dia comercial. O site mostra o que a Saipos diz de cada
--    forma de pagamento e o assistente digita o que conferiu nos portais; o resultado
--    (saídas − entradas) fica gravado. Rascunho pode ser salvo e retomado; depois de fechado,
--    só o dono reabre ou altera. Fechar marca a tarefa "Fechar o caixa" daquele dia na Rotina.

-- ---------- 1. Pagamentos das vendas ----------
alter table public.saipos_vendas add column pagamentos jsonb
  check (pagamentos is null or jsonb_typeof(pagamentos) = 'array');

-- ---------- 2. Fechamentos ----------
create table public.caixa_fechamentos (
  unidade text not null references public.unidades(codigo),
  dia date not null,                                   -- dia comercial do caixa
  status text not null default 'rascunho' check (status in ('rascunho', 'fechado')),
  valores jsonb not null default '{}'::jsonb check (jsonb_typeof(valores) = 'object'),  -- o que foi digitado
  saipos jsonb not null default '{}'::jsonb check (jsonb_typeof(saipos) = 'object'),    -- retrato da Saipos ao salvar
  entradas numeric(12, 2),
  saidas numeric(12, 2),
  resultado numeric(12, 2),                            -- saídas − entradas: positivo sobrou, negativo faltou
  observacao text check (char_length(observacao) <= 2000),
  atualizado_por uuid references public.pessoas(id),
  atualizado_por_nome text,
  atualizado_em timestamptz not null default now(),
  fechado_por uuid references public.pessoas(id),
  fechado_por_nome text,
  fechado_em timestamptz,
  primary key (unidade, dia)
);
create index caixa_fechamentos_por_dia on public.caixa_fechamentos (unidade, dia desc);

-- Quem salvou e quem fechou: sempre quem está logado.
create function private.caixa_quem() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.atualizado_por := private.minha_pessoa();
  new.atualizado_por_nome := (select nome from public.pessoas where id = new.atualizado_por);
  new.atualizado_em := now();
  if new.status = 'fechado' and (tg_op = 'INSERT' or old.status <> 'fechado') then
    new.fechado_por := new.atualizado_por;
    new.fechado_por_nome := new.atualizado_por_nome;
    new.fechado_em := now();
  elsif new.status = 'rascunho' then
    new.fechado_por := null;
    new.fechado_por_nome := null;
    new.fechado_em := null;
  end if;
  return new;
end
$$;
create trigger caixa_quem before insert or update on public.caixa_fechamentos
for each row execute function private.caixa_quem();

-- Histórico (tabela alteracoes) e ligação com a Rotina: fechar marca a tarefa do dia;
-- reabrir desfaz a marcação.
create function private.caixa_depois() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_linha public.caixa_fechamentos := coalesce(new, old);
  v_fechou boolean := tg_op <> 'DELETE' and new.status = 'fechado' and (tg_op = 'INSERT' or old.status <> 'fechado');
  v_abriu boolean := (tg_op = 'UPDATE' and old.status = 'fechado' and new.status <> 'fechado')
                     or (tg_op = 'DELETE' and old.status = 'fechado');
begin
  insert into public.alteracoes (por, por_nome, unidade, tabela, referencia, operacao, antes, depois)
  values ((select auth.uid()), (select nome from public.pessoas where user_id = (select auth.uid())),
    v_linha.unidade, 'caixa_fechamentos', v_linha.dia::text,
    case when v_fechou then 'fechou' when v_abriu then 'reabriu'
         when tg_op = 'INSERT' then 'incluiu' when tg_op = 'UPDATE' then 'alterou' else 'apagou' end,
    case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);

  if v_fechou and not exists (
    select 1 from public.rotina_execucoes
    where unidade = v_linha.unidade and tarefa = 'fechar-caixa' and referencia = v_linha.dia and not sob_demanda
  ) then
    insert into public.rotina_execucoes (unidade, tarefa, referencia, status, observacao)
    values (v_linha.unidade, 'fechar-caixa', v_linha.dia, 'feita',
      case when new.resultado < 0 then 'Faltou R$ ' || replace(to_char(-new.resultado, 'FM9999990.00'), '.', ',')
           when new.resultado > 0 then 'Sobrou R$ ' || replace(to_char(new.resultado, 'FM9999990.00'), '.', ',')
           else 'Fechou certinho' end);
  elsif v_abriu then
    delete from public.rotina_execucoes
    where unidade = v_linha.unidade and tarefa = 'fechar-caixa' and referencia = v_linha.dia and not sob_demanda;
  end if;
  return null;
end
$$;
create trigger caixa_depois after insert or update or delete on public.caixa_fechamentos
for each row execute function private.caixa_depois();
revoke all on function private.caixa_quem(), private.caixa_depois() from public, anon, authenticated;

alter table public.caixa_fechamentos enable row level security;
create policy "caixa: equipe da unidade vê" on public.caixa_fechamentos for select to authenticated
using (private.eh_equipe(unidade));
create policy "caixa: equipe da unidade lança" on public.caixa_fechamentos for insert to authenticated
with check (private.eh_equipe(unidade));
-- Rascunho: a equipe da unidade altera. Fechado: só o dono (para corrigir ou reabrir).
create policy "caixa: rascunho pela equipe, fechado só pelo dono" on public.caixa_fechamentos for update to authenticated
using (private.eh_equipe(unidade) and (status = 'rascunho' or private.eh_dono()))
with check (private.eh_equipe(unidade));
create policy "caixa: só o dono apaga" on public.caixa_fechamentos for delete to authenticated
using (private.eh_dono());
grant select, insert, update, delete on public.caixa_fechamentos to authenticated;
