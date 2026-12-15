-- Caixa cofre (dono, 15/12/2026): primeira etapa do módulo financeiro.
-- O cofre guarda as sangrias do caixa do expediente e paga compras, prestadores e outros custos.
-- Por enquanto só o dono vê e lança (o gerente de produção ganha acesso depois).
--
-- dre_contas: plano de contas do DRE (as linhas de custo e despesa). Os nomes ficam só no banco
-- (alguns são nomes de fornecedores); cadastrados por SQL a partir da planilha do DRE do dono.
create table public.dre_contas (
  id bigint generated always as identity primary key,
  grupo text not null check (char_length(grupo) between 1 and 80),
  nome text not null check (char_length(nome) between 1 and 80),
  ordem integer not null default 0,
  ativo boolean not null default true,
  unique (grupo, nome)
);
alter table public.dre_contas enable row level security;
create policy "dono ve" on public.dre_contas for select to authenticated using ((select private.eh_dono()));
create policy "dono escreve" on public.dre_contas for all to authenticated
  using ((select private.eh_dono())) with check ((select private.eh_dono()));
grant select, insert, update, delete on public.dre_contas to authenticated;

-- Lançamentos do cofre: saída (gasto, com conta do DRE) ou entrada (saldo inicial, aporte etc.).
-- As sangrias não são lançadas aqui: vêm dos caixas fechados e são conferidas em cofre_sangrias.
create table public.cofre_lancamentos (
  id bigint generated always as identity primary key,
  unidade text not null references public.unidades(codigo),
  data date not null,
  tipo text not null check (tipo in ('saida', 'entrada')),
  descricao text not null check (char_length(trim(descricao)) between 1 and 200),
  valor numeric(12, 2) not null check (valor > 0),
  conta_id bigint references public.dre_contas(id),
  comprovante text check (comprovante like unidade || '/%' and comprovante not like '%..%'),
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now(),
  constraint cofre_saida_com_conta check (tipo <> 'saida' or conta_id is not null)
);
create index cofre_lancamentos_unidade_data on public.cofre_lancamentos (unidade, data);

-- Conferência das sangrias: para cada caixa fechado com sangria, quem recebe no cofre informa o valor recebido.
-- "esperado" é a soma das sangrias do caixa naquele momento (guardada para mostrar a diferença depois).
create table public.cofre_sangrias (
  unidade text not null references public.unidades(codigo),
  dia date not null,
  esperado numeric(12, 2) not null check (esperado >= 0),
  recebido numeric(12, 2) not null check (recebido >= 0),
  observacao text check (char_length(observacao) <= 300),
  conferido_por uuid default auth.uid(),
  conferido_em timestamptz not null default now(),
  primary key (unidade, dia)
);

do $$
declare t text;
begin
  foreach t in array array['cofre_lancamentos', 'cofre_sangrias'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "dono ve" on public.%I for select to authenticated using ((select private.eh_dono()))', t);
    execute format('create policy "dono inclui" on public.%I for insert to authenticated with check ((select private.eh_dono()))', t);
    execute format('create policy "dono altera" on public.%I for update to authenticated using ((select private.eh_dono())) with check ((select private.eh_dono()))', t);
    execute format('create policy "dono apaga" on public.%I for delete to authenticated using ((select private.eh_dono()))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create trigger registrar_alteracao after insert or update or delete on public.%I for each row execute function private.registrar_alteracao()', t);
  end loop;
end $$;
grant usage on sequence public.cofre_lancamentos_id_seq to authenticated;

-- O histórico do cofre (e do plano de contas) só o dono lê; o resto do histórico continua igual.
drop policy "equipe da unidade vê" on public.alteracoes;
create policy "equipe da unidade vê" on public.alteracoes for select to authenticated
using (case when tabela in ('cofre_lancamentos', 'cofre_sangrias', 'dre_contas') then (select private.eh_dono())
            else private.eh_equipe(unidade) end);

-- Referência do histórico: as sangrias conferidas usam o dia do caixa.
create or replace function private.registrar_alteracao()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_antes jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) - 'atualizado_em' - 'atualizado_por' end;
  v_depois jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) - 'atualizado_em' - 'atualizado_por' end;
  v_linha jsonb := coalesce(v_depois, v_antes);
begin
  if tg_op = 'UPDATE' and v_antes = v_depois then return null; end if;
  insert into public.alteracoes (por, por_nome, unidade, tabela, referencia, operacao, antes, depois)
  values ((select auth.uid()), (select nome from public.pessoas where user_id = (select auth.uid())),
    v_linha->>'unidade', tg_table_name,
    coalesce(v_linha->>'data', v_linha->>'dia', v_linha->>'inicio', v_linha->>'mes', 'venda ' || (v_linha->>'id_sale'), 'cliente ' || (v_linha->>'cliente_id'), 'conta ' || (v_linha->>'id'))
      || coalesce(' visita ' || (v_linha->>'visita'), ''),
    case tg_op when 'INSERT' then 'incluiu' when 'UPDATE' then 'alterou' else 'apagou' end, v_antes, v_depois);
  return null;
end
$function$;
