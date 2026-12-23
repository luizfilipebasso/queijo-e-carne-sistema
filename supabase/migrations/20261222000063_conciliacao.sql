-- Conciliação (dono, 22/12/2026; financeiro, passo 5): liga cada pagamento do extrato às notas que ele pagou.
-- nota_pagamentos: um pagamento pode quitar várias notas, e uma nota pode ter vários pagamentos (parcelas).
--   Com lancamento_id = pago pelo banco. Sem ele = "paga de outro jeito" (dinheiro, cartão, descontada no repasse...), com a forma.
-- fornecedor_regras: conta do DRE de cada fornecedor e como ele aparece no extrato, para sugerir da próxima vez.
-- Só o dono vê e grava (eh_dono), como o resto do financeiro.
create table public.nota_pagamentos (
  id bigint generated always as identity primary key,
  unidade text not null references public.unidades(codigo),
  lancamento_id bigint references public.extrato_lancamentos(id) on delete cascade,
  nota_compra text references public.notas_compra(chave) on delete cascade,
  nota_servico bigint references public.notas_servico(id) on delete cascade,
  parcela text not null default '' check (char_length(parcela) <= 5),
  valor numeric(14, 2) not null check (valor > 0),
  forma text check (char_length(forma) between 1 and 60),
  pago_em date not null,
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now(),
  constraint uma_nota check (num_nonnulls(nota_compra, nota_servico) = 1),
  constraint banco_ou_outra_forma check ((lancamento_id is null) = (forma is not null))
);
create index nota_pagamentos_lancamento on public.nota_pagamentos (lancamento_id);
create index nota_pagamentos_compra on public.nota_pagamentos (nota_compra);
create index nota_pagamentos_servico on public.nota_pagamentos (nota_servico);
create index nota_pagamentos_unidade on public.nota_pagamentos (unidade);

create table public.fornecedor_regras (
  unidade text not null references public.unidades(codigo),
  cnpj text not null check (cnpj ~ '^[0-9]{1,14}$'),
  chave text not null default '' check (char_length(chave) <= 300),
  dre_conta_id bigint not null references public.dre_contas(id),
  atualizada_em timestamptz not null default now(),
  primary key (unidade, cnpj, chave)
);

do $$
declare t text;
begin
  foreach t in array array['nota_pagamentos', 'fornecedor_regras'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "dono ve" on public.%I for select to authenticated using ((select private.eh_dono()))', t);
    execute format('create policy "dono inclui" on public.%I for insert to authenticated with check ((select private.eh_dono()))', t);
    execute format('create policy "dono altera" on public.%I for update to authenticated using ((select private.eh_dono())) with check ((select private.eh_dono()))', t);
    execute format('create policy "dono apaga" on public.%I for delete to authenticated using ((select private.eh_dono()))', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Pagamento ligado a nota também precisa da conta do DRE.
alter table public.extrato_lancamentos
  add constraint extrato_nota_com_conta check (situacao <> 'nota' or dre_conta_id is not null);

-- "Desfazer": quando a linha deixa de ser "nota", as ligações somem e as notas voltam a ficar em aberto.
create function private.extrato_desligar_notas() returns trigger
language plpgsql set search_path = ''
as $$
begin
  delete from public.nota_pagamentos where lancamento_id = new.id;
  return null;
end $$;
create trigger extrato_desligar_notas after update on public.extrato_lancamentos
  for each row when (old.situacao = 'nota' and new.situacao <> 'nota') execute function private.extrato_desligar_notas();

-- Liga um pagamento pendente a uma ou mais notas, tudo ou nada.
-- p_itens: [{"tipo": "compra"|"servico", "id": chave ou id, "parcela": "1", "valor": 100.00}]
create function public.conciliar(p_lancamento bigint, p_conta_dre bigint, p_itens jsonb, p_observacao text default null) returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  l public.extrato_lancamentos; i jsonb; v_cnpj text; v_total numeric; v_pago numeric;
begin
  if not private.eh_dono() then raise exception 'Só o dono faz a conciliação.'; end if;
  select * into l from public.extrato_lancamentos where id = p_lancamento for update;
  if l.id is null then raise exception 'Linha do extrato não encontrada.'; end if;
  if l.situacao <> 'pendente' then raise exception 'Esta linha já foi classificada. Use "Desfazer" antes.'; end if;
  if l.valor >= 0 then raise exception 'Só saídas da conta podem ser ligadas a notas.'; end if;
  if jsonb_array_length(coalesce(p_itens, '[]')) = 0 then raise exception 'Escolha pelo menos uma nota.'; end if;

  for i in select * from jsonb_array_elements(p_itens) loop
    v_cnpj := null; v_total := null;
    if i->>'tipo' = 'compra' then
      select n.cnpj_emitente, greatest(n.valor, (select sum((d->>'valor')::numeric) from jsonb_array_elements(n.duplicatas) d))
        into v_cnpj, v_total from public.notas_compra n
        where n.chave = i->>'id' and n.unidade = l.unidade and n.situacao = 'autorizada';
    else
      select n.cnpj_prestador, n.valor into v_cnpj, v_total from public.notas_servico n
        where n.id = (i->>'id')::bigint and n.unidade = l.unidade and n.situacao = 'ok';
    end if;
    if v_total is null then raise exception 'Nota não encontrada nesta unidade.'; end if;
    insert into public.nota_pagamentos (unidade, lancamento_id, nota_compra, nota_servico, parcela, valor, pago_em)
    values (l.unidade, l.id, case when i->>'tipo' = 'compra' then i->>'id' end,
            case when i->>'tipo' <> 'compra' then (i->>'id')::bigint end, coalesce(i->>'parcela', ''), (i->>'valor')::numeric, l.data);
    select sum(p.valor) into v_pago from public.nota_pagamentos p
      where case when i->>'tipo' = 'compra' then p.nota_compra = i->>'id' else p.nota_servico = (i->>'id')::bigint end;
    if v_pago > v_total + 0.01 then raise exception 'Esta nota já está paga.'; end if;
    if v_cnpj ~ '^[0-9]+$' then
      insert into public.fornecedor_regras (unidade, cnpj, chave, dre_conta_id) values (l.unidade, v_cnpj, l.chave, p_conta_dre)
      on conflict (unidade, cnpj, chave) do update set dre_conta_id = excluded.dre_conta_id, atualizada_em = now();
    end if;
  end loop;

  update public.extrato_lancamentos
     set situacao = 'nota', dre_conta_id = p_conta_dre, motivo = null, observacao = nullif(trim(p_observacao), '')
   where id = l.id;
end $$;
revoke all on function public.conciliar(bigint, bigint, jsonb, text) from public, anon;
grant execute on function public.conciliar(bigint, bigint, jsonb, text) to authenticated;
