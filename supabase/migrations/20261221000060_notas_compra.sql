-- Notas de compra (NF-e) emitidas contra os CNPJs da empresa, buscadas na Sefaz (módulo financeiro, passo 4; dono, 21/12/2026).
-- Quem busca é o programa scripts/notas-sefaz.ps1 no notebook do dono, com o certificado A1 instalado no Windows
-- (o certificado nunca vem para o servidor). O programa manda os documentos para a Edge Function receber-nfe
-- (header x-nfe-key = segredo "nfe_chave" do Vault), que grava aqui por public.nfe_gravar. Só o dono vê.
-- - notas_compra: uma linha por nota (chave de 44 dígitos). Primeiro chega o resumo; depois da "ciência da operação"
--   chega o arquivo completo (itens, duplicatas, XML). Cancelamento (evento 110111) marca a nota como cancelada.
-- - sefaz_consultas: última consulta de cada CNPJ (NSU, horário, erro), para a tela mostrar se está em dia.

create table public.notas_compra (
  chave text primary key check (chave ~ '^[0-9]{44}$'),
  unidade text not null references public.unidades(codigo),
  cnpj_emitente text not null default '' check (cnpj_emitente ~ '^[0-9]{0,14}$'),
  emitente text not null default '' check (char_length(emitente) <= 200),
  numero text not null default '' check (char_length(numero) <= 20),
  serie text not null default '' check (char_length(serie) <= 5),
  emitida_em timestamptz,
  valor numeric(14, 2),
  tipo_nf text check (tipo_nf in ('0', '1')),
  natureza text not null default '' check (char_length(natureza) <= 120),
  situacao text not null default 'autorizada' check (situacao in ('autorizada', 'cancelada', 'denegada')),
  completa boolean not null default false,
  itens jsonb not null default '[]',
  duplicatas jsonb not null default '[]',
  eventos jsonb not null default '[]',
  xml text check (xml is null or octet_length(xml) <= 400000),
  ciencia_em timestamptz,
  ciencia_erro text check (ciencia_erro is null or char_length(ciencia_erro) <= 300),
  nsu bigint,
  recebida_em timestamptz not null default now(),
  alterada_em timestamptz not null default now()
);
create index notas_compra_emitida on public.notas_compra (unidade, emitida_em);

create table public.sefaz_consultas (
  cnpj text primary key check (cnpj ~ '^[0-9]{14}$'),
  unidade text not null references public.unidades(codigo),
  ult_nsu text,
  max_nsu text,
  consultado_em timestamptz,
  erro text check (erro is null or char_length(erro) <= 500),
  erro_em timestamptz
);

alter table public.notas_compra enable row level security;
alter table public.sefaz_consultas enable row level security;
create policy "dono ve" on public.notas_compra for select to authenticated using ((select private.eh_dono()));
create policy "dono ve" on public.sefaz_consultas for select to authenticated using ((select private.eh_dono()));
grant select on public.notas_compra, public.sefaz_consultas to authenticated;

create trigger notas_compra_alterada before update on public.notas_compra
  for each row execute function private.notas_marcar_alterada();

-- ---------- gravação dos documentos (só a Edge Function, com a chave de serviço) ----------
create function public.nfe_gravar(p_unidade text, p_docs jsonb) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  d jsonb; t text; ch text; n integer := 0;
  sit text;
begin
  for d in select * from jsonb_array_elements(coalesce(p_docs, '[]')) loop
    t := d->>'tipo'; ch := d->>'chave';
    if ch is null or ch !~ '^[0-9]{44}$' then continue; end if;
    if t = 'resumo' then
      sit := case d->>'situacao' when '3' then 'cancelada' when '2' then 'denegada' else 'autorizada' end;
      insert into public.notas_compra as nc (chave, unidade, cnpj_emitente, emitente, emitida_em, valor, tipo_nf, situacao, nsu)
      values (ch, p_unidade, left(regexp_replace(coalesce(d->>'cnpj_emitente', ''), '\D', '', 'g'), 14), left(coalesce(d->>'emitente', ''), 200),
              nullif(d->>'emissao', '')::timestamptz, nullif(d->>'valor', '')::numeric,
              case when d->>'tipo_nf' in ('0', '1') then d->>'tipo_nf' end, sit, nullif(d->>'nsu', '')::bigint)
      on conflict (chave) do update set
        cnpj_emitente = case when nc.completa or nc.cnpj_emitente <> '' then nc.cnpj_emitente else excluded.cnpj_emitente end,
        emitente = case when nc.completa or nc.emitente <> '' then nc.emitente else excluded.emitente end,
        emitida_em = coalesce(nc.emitida_em, excluded.emitida_em),
        valor = coalesce(nc.valor, excluded.valor),
        tipo_nf = coalesce(nc.tipo_nf, excluded.tipo_nf),
        situacao = case when nc.situacao = 'cancelada' then 'cancelada' else excluded.situacao end,
        nsu = coalesce(nc.nsu, excluded.nsu);
      n := n + 1;
    elsif t = 'completa' then
      insert into public.notas_compra as nc (chave, unidade, cnpj_emitente, emitente, numero, serie, emitida_em, valor, tipo_nf, natureza,
                                             completa, itens, duplicatas, xml, nsu)
      values (ch, p_unidade, left(regexp_replace(coalesce(d->>'cnpj_emitente', ''), '\D', '', 'g'), 14), left(coalesce(d->>'emitente', ''), 200),
              left(coalesce(d->>'numero', ''), 20), left(coalesce(d->>'serie', ''), 5), nullif(d->>'emissao', '')::timestamptz,
              nullif(d->>'valor', '')::numeric, case when d->>'tipo_nf' in ('0', '1') then d->>'tipo_nf' end, left(coalesce(d->>'natureza', ''), 120),
              true, coalesce(d->'itens', '[]'), coalesce(d->'duplicatas', '[]'),
              case when octet_length(d->>'xml') <= 400000 then d->>'xml' end, nullif(d->>'nsu', '')::bigint)
      on conflict (chave) do update set
        cnpj_emitente = excluded.cnpj_emitente, emitente = excluded.emitente, numero = excluded.numero, serie = excluded.serie,
        emitida_em = excluded.emitida_em, valor = excluded.valor, tipo_nf = excluded.tipo_nf, natureza = excluded.natureza,
        completa = true, itens = excluded.itens, duplicatas = excluded.duplicatas, xml = excluded.xml;
      n := n + 1;
    elsif t = 'evento' then
      -- Só os eventos da própria nota (cancelamento, carta de correção, manifestações); os de transporte ficam de fora.
      if coalesce(d->>'evento', '') !~ '^(110|210)[0-9]{3}$' then continue; end if;
      insert into public.notas_compra (chave, unidade) values (ch, p_unidade) on conflict (chave) do nothing;
      update public.notas_compra
         set eventos = eventos || jsonb_build_array(jsonb_build_object('evento', d->>'evento', 'descricao', left(coalesce(d->>'descricao', ''), 100), 'data', d->>'data')),
             situacao = case when d->>'evento' = '110111' then 'cancelada' else situacao end,
             ciencia_em = case when d->>'evento' = '210210' then coalesce(ciencia_em, nullif(d->>'data', '')::timestamptz) else ciencia_em end
       where chave = ch
         and not eventos @> jsonb_build_array(jsonb_build_object('evento', d->>'evento', 'data', d->>'data'));
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.nfe_gravar(text, jsonb) from public, anon, authenticated;
grant execute on function public.nfe_gravar(text, jsonb) to service_role;

-- ---------- chave que autoriza o programa do notebook ----------
-- Gerada aqui e guardada no Vault; o dono copia "nfe_chave" do painel do Supabase para o programa (-ConfigurarChave).
select vault.create_secret(
  encode(extensions.gen_random_bytes(32), 'hex'),
  'nfe_chave',
  'Autoriza o programa do notebook do dono (notas-sefaz.ps1) a enviar notas de compra para a Edge Function receber-nfe'
);

create function public.nfe_chave_valida(p_chave text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'nfe_chave' and decrypted_secret = p_chave)
$$;
revoke all on function public.nfe_chave_valida(text) from public, anon, authenticated;
grant execute on function public.nfe_chave_valida(text) to service_role;
