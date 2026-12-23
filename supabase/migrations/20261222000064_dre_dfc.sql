-- DRE pela data da nota e DFC pela data do pagamento (dono, 22/12/2026).
-- A conta do DRE passa a ficar na nota (entra no DRE mesmo antes de paga); vem do fornecedor (fornecedor_regras) e pode ser trocada
-- numa nota só. dre_fora = a nota não entra no DRE (ex.: comodato).
alter table public.notas_compra add column dre_conta_id bigint references public.dre_contas(id), add column dre_fora boolean not null default false;
alter table public.notas_servico add column dre_conta_id bigint references public.dre_contas(id), add column dre_fora boolean not null default false;
create policy "dono altera a conta" on public.notas_compra for update to authenticated
  using ((select private.eh_dono())) with check ((select private.eh_dono()));
-- A nota em si (valor, data, itens) continua só pelo robô.
revoke insert, update, delete on public.notas_compra from authenticated, anon;
grant update (dre_conta_id, dre_fora) on public.notas_compra to authenticated;

create function private.nota_conta_do_fornecedor() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_cnpj text := to_jsonb(new)->>tg_argv[0];
begin
  if new.dre_conta_id is null and not new.dre_fora and new.unidade is not null and v_cnpj <> '' then
    select r.dre_conta_id into new.dre_conta_id from public.fornecedor_regras r
     where r.unidade = new.unidade and r.cnpj = v_cnpj order by r.atualizada_em desc limit 1;
  end if;
  if tg_table_name = 'notas_compra' and new.dre_conta_id is null and to_jsonb(new)->>'natureza' ~* 'comodato' then new.dre_fora := true; end if;
  return new;
end $$;
create trigger notas_compra_conta before insert or update on public.notas_compra
  for each row execute function private.nota_conta_do_fornecedor('cnpj_emitente');
create trigger notas_servico_conta before insert or update on public.notas_servico
  for each row execute function private.nota_conta_do_fornecedor('cnpj_prestador');
update public.notas_compra set dre_fora = true where natureza ~* 'comodato';

-- Conta de um fornecedor: vale para as notas dele sem conta e para as próximas (p_todas = troca também nas que já têm conta).
-- p_fora = as notas de agora não entram no DRE (não vira regra).
create function public.definir_conta_fornecedor(p_unidade text, p_cnpj text, p_conta bigint, p_fora boolean default false, p_todas boolean default false) returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  if not private.eh_dono() then raise exception 'Só o dono define as contas.'; end if;
  if coalesce(p_cnpj, '') !~ '^[0-9]{1,14}$' then raise exception 'Fornecedor sem CNPJ.'; end if;
  if (p_conta is null) <> p_fora then raise exception 'Escolha a conta do DRE.'; end if;
  if not p_fora then
    insert into public.fornecedor_regras (unidade, cnpj, chave, dre_conta_id, atualizada_em) values (p_unidade, p_cnpj, '', p_conta, clock_timestamp())
    on conflict (unidade, cnpj, chave) do update set dre_conta_id = excluded.dre_conta_id, atualizada_em = excluded.atualizada_em;
  end if;
  update public.notas_compra set dre_conta_id = p_conta, dre_fora = p_fora
   where unidade = p_unidade and cnpj_emitente = p_cnpj and not dre_fora and (dre_conta_id is null or p_todas);
  update public.notas_servico set dre_conta_id = p_conta, dre_fora = p_fora
   where unidade = p_unidade and cnpj_prestador = p_cnpj and not dre_fora and (dre_conta_id is null or p_todas);
end $$;
revoke all on function public.definir_conta_fornecedor(text, text, bigint, boolean, boolean) from public, anon;
grant execute on function public.definir_conta_fornecedor(text, text, bigint, boolean, boolean) to authenticated;

-- Pagamento sem nota: mês de referência no DRE (ex.: salário de novembro pago em dezembro). Empréstimo: só os juros vão para o DRE.
alter table public.extrato_lancamentos add column competencia date, add column juros numeric(14, 2) check (juros >= 0),
  drop constraint extrato_nota_com_conta;
create index extrato_lancamentos_competencia on public.extrato_lancamentos (unidade, competencia);
alter table public.extrato_regras add column meses_antes smallint not null default 0 check (meses_antes between -1 and 3);
alter table public.extrato_contas add column cartao boolean not null default false;

create or replace function private.extrato_classificado() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.situacao is distinct from old.situacao or new.dre_conta_id is distinct from old.dre_conta_id or new.motivo is distinct from old.motivo then
    new.classificado_por := case when new.situacao = 'pendente' then null else (select auth.uid()) end;
    new.classificado_em := case when new.situacao = 'pendente' then null else now() end;
  end if;
  new.competencia := case when new.situacao = 'sem_nota' then date_trunc('month', coalesce(new.competencia, new.data))::date end;
  if new.situacao <> 'ignorar' then new.juros := null; end if;
  return new;
end $$;
update public.extrato_lancamentos set situacao = situacao where situacao = 'sem_nota';

-- Nota paga com dinheiro do cofre: liga ao gasto do cofre, para o DRE não contar a nota e o gasto.
alter table public.nota_pagamentos add column cofre_id bigint references public.cofre_lancamentos(id) on delete cascade,
  add constraint cofre_ou_banco check (cofre_id is null or lancamento_id is null);
create index nota_pagamentos_cofre on public.nota_pagamentos (cofre_id);

create or replace function public.conciliar(p_lancamento bigint, p_conta_dre bigint, p_itens jsonb, p_observacao text default null) returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  l public.extrato_lancamentos; i jsonb; v_cnpj text; v_total numeric; v_pago numeric; v_conta bigint; v_fora boolean; v_linha bigint := p_conta_dre;
begin
  if not private.eh_dono() then raise exception 'Só o dono faz a conciliação.'; end if;
  select * into l from public.extrato_lancamentos where id = p_lancamento for update;
  if l.id is null then raise exception 'Linha do extrato não encontrada.'; end if;
  if l.situacao <> 'pendente' then raise exception 'Esta linha já foi classificada. Use "Desfazer" antes.'; end if;
  if l.valor >= 0 then raise exception 'Só saídas da conta podem ser ligadas a notas.'; end if;
  if jsonb_array_length(coalesce(p_itens, '[]')) = 0 then raise exception 'Escolha pelo menos uma nota.'; end if;

  for i in select * from jsonb_array_elements(p_itens) loop
    v_cnpj := null; v_total := null; v_conta := null; v_fora := false;
    if i->>'tipo' = 'compra' then
      select n.cnpj_emitente, greatest(n.valor, (select sum((d->>'valor')::numeric) from jsonb_array_elements(n.duplicatas) d)), n.dre_conta_id, n.dre_fora
        into v_cnpj, v_total, v_conta, v_fora from public.notas_compra n
        where n.chave = i->>'id' and n.unidade = l.unidade and n.situacao = 'autorizada';
    else
      select n.cnpj_prestador, n.valor, n.dre_conta_id, n.dre_fora into v_cnpj, v_total, v_conta, v_fora from public.notas_servico n
        where n.id = (i->>'id')::bigint and n.unidade = l.unidade and n.situacao = 'ok';
    end if;
    if v_total is null then raise exception 'Nota não encontrada nesta unidade.'; end if;
    -- A conta é a da nota; se ela ainda não tem, fica a escolhida agora.
    if v_conta is null and not v_fora then
      if p_conta_dre is null then raise exception 'Escolha a conta do DRE.'; end if;
      v_conta := p_conta_dre;
      if i->>'tipo' = 'compra' then update public.notas_compra set dre_conta_id = v_conta where chave = i->>'id';
      else update public.notas_servico set dre_conta_id = v_conta where id = (i->>'id')::bigint; end if;
    end if;
    v_linha := coalesce(v_linha, v_conta);
    insert into public.nota_pagamentos (unidade, lancamento_id, nota_compra, nota_servico, parcela, valor, pago_em)
    values (l.unidade, l.id, case when i->>'tipo' = 'compra' then i->>'id' end,
            case when i->>'tipo' <> 'compra' then (i->>'id')::bigint end, coalesce(i->>'parcela', ''), (i->>'valor')::numeric, l.data);
    select sum(p.valor) into v_pago from public.nota_pagamentos p
      where case when i->>'tipo' = 'compra' then p.nota_compra = i->>'id' else p.nota_servico = (i->>'id')::bigint end;
    if v_pago > v_total + 0.01 then raise exception 'Esta nota já está paga.'; end if;
    if v_cnpj ~ '^[0-9]+$' and v_conta is not null then
      insert into public.fornecedor_regras (unidade, cnpj, chave, dre_conta_id) values (l.unidade, v_cnpj, l.chave, v_conta)
      on conflict (unidade, cnpj, chave) do nothing;
    end if;
  end loop;

  update public.extrato_lancamentos
     set situacao = 'nota', dre_conta_id = v_linha, motivo = null, observacao = nullif(trim(p_observacao), '')
   where id = l.id;
end $$;
