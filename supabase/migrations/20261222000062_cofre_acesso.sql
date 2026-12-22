-- Cofre para o gerente de produção (dono, 22/12/2026; financeiro, passo 7).
-- Quem tem "acesso ao cofre" no vínculo com a unidade (pessoa_unidades.acesso_cofre; só o dono liga) passa a:
--   ver o saldo, as sangrias e todos os lançamentos do cofre da unidade;
--   lançar GASTOS (não entradas), sempre com o comprovante (foto ou PDF) e em nome próprio;
--   conferir as sangrias dos caixas fechados;
--   apagar o que ele mesmo lançou ou conferiu, só no mesmo dia.
-- O dono continua vendo e podendo fazer tudo. O resto do financeiro (DRE, extratos, notas) continua só do dono.

alter table public.pessoa_unidades add column acesso_cofre boolean not null default false;

create or replace function private.pode_cofre(p_unidade text)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $$
  select private.eh_dono() or exists (
    select 1 from public.pessoa_unidades v
    where v.pessoa_id = private.minha_pessoa() and v.unidade = p_unidade and v.ativo and v.acesso_cofre)
$$;

create or replace function private.tem_acesso_cofre()
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $$
  select private.eh_dono() or exists (
    select 1 from public.pessoa_unidades v
    where v.pessoa_id = private.minha_pessoa() and v.ativo and v.acesso_cofre)
$$;

-- Hoje no horário de Brasília (para "apagar só no mesmo dia").
create or replace function private.hoje_brasilia()
 returns date
 language sql
 stable
 set search_path to ''
as $$ select (now() at time zone 'America/Sao_Paulo')::date $$;

-- Lançamentos do cofre
drop policy "dono ve" on public.cofre_lancamentos;
drop policy "dono inclui" on public.cofre_lancamentos;
drop policy "dono apaga" on public.cofre_lancamentos;
create policy "cofre ve" on public.cofre_lancamentos for select to authenticated
  using ((select private.pode_cofre(unidade)));
create policy "cofre inclui" on public.cofre_lancamentos for insert to authenticated
  with check ((select private.eh_dono()) or (
    (select private.pode_cofre(unidade)) and tipo = 'saida' and comprovante is not null
    and criado_por = (select auth.uid())));
create policy "cofre apaga" on public.cofre_lancamentos for delete to authenticated
  using ((select private.eh_dono()) or (
    (select private.pode_cofre(unidade)) and criado_por = (select auth.uid())
    and (criado_em at time zone 'America/Sao_Paulo')::date = (select private.hoje_brasilia())));

-- Conferência das sangrias
drop policy "dono ve" on public.cofre_sangrias;
drop policy "dono inclui" on public.cofre_sangrias;
drop policy "dono apaga" on public.cofre_sangrias;
create policy "cofre ve" on public.cofre_sangrias for select to authenticated
  using ((select private.pode_cofre(unidade)));
create policy "cofre inclui" on public.cofre_sangrias for insert to authenticated
  with check ((select private.eh_dono()) or (
    (select private.pode_cofre(unidade)) and conferido_por = (select auth.uid())));
create policy "cofre apaga" on public.cofre_sangrias for delete to authenticated
  using ((select private.eh_dono()) or (
    (select private.pode_cofre(unidade)) and conferido_por = (select auth.uid())
    and (conferido_em at time zone 'America/Sao_Paulo')::date = (select private.hoje_brasilia())));

-- Plano de contas do DRE: quem tem acesso ao cofre lê (para escolher a conta do gasto); só o dono altera.
drop policy "dono ve" on public.dre_contas;
create policy "cofre ve" on public.dre_contas for select to authenticated
  using ((select private.tem_acesso_cofre()));

-- Sangrias dos caixas fechados, sem abrir o resto do caixa (que tem erros, vales etc.).
create or replace function public.cofre_caixas(p_unidade text)
 returns table (dia date, sangria numeric)
 language sql
 stable security definer
 set search_path to ''
as $$
  select c.dia, round(sum((r->>'valor')::numeric), 2)
  from public.caixa_fechamentos c
  cross join lateral jsonb_array_elements(coalesce(c.valores->'retiradas_lista', '[]'::jsonb)) r
  where private.pode_cofre(p_unidade) and c.unidade = p_unidade and c.status = 'fechado' and r->>'tipo' = 'cofre'
  group by c.dia
  having sum((r->>'valor')::numeric) > 0
  order by c.dia
$$;
revoke all on function public.cofre_caixas(text) from public, anon;
grant execute on function public.cofre_caixas(text) to authenticated;

-- Comprovantes do cofre no bucket "rotina" (pasta <unidade>/cofre/): quem tem acesso ao cofre abre e envia;
-- apaga só o que ele mesmo enviou (o dono e a equipe continuam pelas regras que já existiam).
create policy "cofre: abre comprovante" on storage.objects for select to authenticated
  using (bucket_id = 'rotina' and (storage.foldername(name))[2] = 'cofre' and private.pode_cofre((storage.foldername(name))[1]));
create policy "cofre: envia comprovante" on storage.objects for insert to authenticated
  with check (bucket_id = 'rotina' and (storage.foldername(name))[2] = 'cofre' and private.pode_cofre((storage.foldername(name))[1]));
create policy "cofre: apaga o próprio comprovante" on storage.objects for delete to authenticated
  using (bucket_id = 'rotina' and (storage.foldername(name))[2] = 'cofre' and owner_id = (select auth.uid())::text
    and private.pode_cofre((storage.foldername(name))[1]));
