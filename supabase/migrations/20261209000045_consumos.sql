-- Consumos da equipe no fiado da Saipos (dono, 08/12/2026). Rotina › Consumos.
-- O robô da Saipos grava cada venda com pagamento FIADO, com o cliente da venda (só id e nome, sem telefone).
-- Só dono, gerente e administrativo da unidade leem: funcionário não vê o consumo dos colegas.
create table public.consumos_fiado (
  unidade text not null references public.unidades(codigo),
  id_sale bigint not null,
  data date not null,
  cliente_id bigint,              -- id_customer da Saipos; null = "Consumidor não identificado"
  cliente_nome text,
  valor_func numeric(10,2) not null default 0,   -- soma dos pagamentos FIADO FUNCIONARIOS
  valor_ent numeric(10,2) not null default 0,    -- soma dos pagamentos FIADO ENTREGADORES
  partes_func numeric(10,2)[] not null default '{}', -- cada pagamento FIADO FUNCIONARIOS (ajuda a dividir comandas gerais)
  cancelada boolean not null default false,
  sincronizado_em timestamptz not null default now(),
  primary key (unidade, id_sale)
);
create index consumos_fiado_data on public.consumos_fiado (unidade, data);
alter table public.consumos_fiado enable row level security;
create policy "equipe ve" on public.consumos_fiado for select to authenticated
  using ((select private.eh_equipe(unidade)));
grant select on public.consumos_fiado to authenticated;

-- De quem é cada cadastro de cliente da Saipos: um funcionário, ou uma comanda geral (cada venda é dividida à mão).
create table public.consumo_clientes (
  unidade text not null references public.unidades(codigo),
  cliente_id bigint not null,
  pessoa_id uuid references public.pessoas(id),
  geral boolean not null default false,
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now(),
  primary key (unidade, cliente_id),
  check ((pessoa_id is not null) <> geral)
);
alter table public.consumo_clientes enable row level security;
create policy "equipe ve" on public.consumo_clientes for select to authenticated
  using ((select private.eh_equipe(unidade)));
create policy "equipe inclui" on public.consumo_clientes for insert to authenticated
  with check ((select private.eh_equipe(unidade)));
create policy "equipe altera" on public.consumo_clientes for update to authenticated
  using ((select private.eh_equipe(unidade))) with check ((select private.eh_equipe(unidade)));
create policy "equipe apaga" on public.consumo_clientes for delete to authenticated
  using ((select private.eh_equipe(unidade)));
grant select, insert, update, delete on public.consumo_clientes to authenticated;
create trigger registrar_alteracao after insert or update or delete on public.consumo_clientes
  for each row execute function private.registrar_alteracao();

-- Venda de comanda geral (ou sem cliente) dividida entre funcionários.
create table public.consumo_atribuicoes (
  id bigint generated always as identity primary key,
  unidade text not null references public.unidades(codigo),
  id_sale bigint not null,
  pessoa_id uuid not null references public.pessoas(id),
  valor numeric(10,2) not null check (valor > 0 and valor < 10000),
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now()
);
create index consumo_atribuicoes_venda on public.consumo_atribuicoes (unidade, id_sale);
alter table public.consumo_atribuicoes enable row level security;
create policy "equipe ve" on public.consumo_atribuicoes for select to authenticated
  using ((select private.eh_equipe(unidade)));
create policy "equipe inclui" on public.consumo_atribuicoes for insert to authenticated
  with check ((select private.eh_equipe(unidade)));
create policy "equipe apaga" on public.consumo_atribuicoes for delete to authenticated
  using ((select private.eh_equipe(unidade)));
grant select, insert, delete on public.consumo_atribuicoes to authenticated;
create trigger registrar_alteracao after insert or update or delete on public.consumo_atribuicoes
  for each row execute function private.registrar_alteracao();

-- O histórico (alteracoes.referencia) também entende venda e cliente da Saipos.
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
    coalesce(v_linha->>'data', v_linha->>'inicio', v_linha->>'mes', 'venda ' || (v_linha->>'id_sale'), 'cliente ' || (v_linha->>'cliente_id'))
      || coalesce(' visita ' || (v_linha->>'visita'), ''),
    case tg_op when 'INSERT' then 'incluiu' when 'UPDATE' then 'alterou' else 'apagou' end, v_antes, v_depois);
  return null;
end
$function$;
