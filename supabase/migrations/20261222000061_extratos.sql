-- Extratos do banco (dono, 22/12/2026; financeiro, passos 1 e 2): o dono envia o arquivo OFX de cada conta na aba
-- Financeiro › Extratos; o navegador lê o arquivo e grava as linhas aqui (sem repetir: cada linha do banco tem um
-- código próprio, o FITID). Cada linha fica pendente até o dono dizer o que é:
--   sem_nota  = pagamento sem nota fiscal, com a conta do DRE (acontece bastante, dono 22/12/2026);
--   ignorar   = não entra no DRE (transferência entre contas próprias, recebimento de vendas, já lançado pelo caixa...);
--   nota      = ligada a uma nota fiscal (vem na etapa da conciliação).
-- O que o dono escolhe vira regra pelo favorecido (extrato_regras) e é sugerido da próxima vez.
-- Por enquanto só o dono vê e grava (eh_dono), como o resto do financeiro.

create table public.extrato_contas (
  id bigint generated always as identity primary key,
  unidade text not null references public.unidades(codigo),
  banco text not null check (char_length(banco) between 1 and 10),
  agencia text not null default '' check (char_length(agencia) <= 20),
  conta text not null check (char_length(conta) between 1 and 40),
  nome text not null check (char_length(trim(nome)) between 1 and 60),
  saldo numeric(14, 2),
  saldo_em date,
  criada_em timestamptz not null default now(),
  unique (banco, agencia, conta)
);

create table public.extrato_importacoes (
  id bigint generated always as identity primary key,
  conta_id bigint not null references public.extrato_contas(id) on delete cascade,
  arquivo text not null check (char_length(arquivo) between 1 and 200),
  inicio date,
  fim date,
  linhas integer not null default 0,
  novas integer not null default 0,
  importado_por uuid default auth.uid(),
  importado_em timestamptz not null default now()
);

create table public.extrato_lancamentos (
  id bigint generated always as identity primary key,
  conta_id bigint not null references public.extrato_contas(id) on delete cascade,
  unidade text not null references public.unidades(codigo),
  fitid text not null check (char_length(fitid) between 1 and 120),
  data date not null,
  valor numeric(14, 2) not null,
  tipo text check (char_length(tipo) <= 20),
  descricao text not null default '' check (char_length(descricao) <= 300),
  chave text not null default '' check (char_length(chave) <= 300),
  situacao text not null default 'pendente' check (situacao in ('pendente', 'sem_nota', 'ignorar', 'nota')),
  dre_conta_id bigint references public.dre_contas(id),
  motivo text check (char_length(motivo) <= 60),
  observacao text check (char_length(observacao) <= 300),
  classificado_por uuid,
  classificado_em timestamptz,
  importacao_id bigint references public.extrato_importacoes(id) on delete set null,
  criado_em timestamptz not null default now(),
  unique (conta_id, fitid),
  constraint extrato_sem_nota_com_conta check (situacao <> 'sem_nota' or dre_conta_id is not null),
  constraint extrato_ignorar_com_motivo check (situacao <> 'ignorar' or motivo is not null)
);
create index extrato_lancamentos_unidade_data on public.extrato_lancamentos (unidade, data);

-- Regra por favorecido (a descrição do extrato sem números): o que sugerir da próxima vez.
create table public.extrato_regras (
  unidade text not null references public.unidades(codigo),
  chave text not null check (char_length(chave) between 1 and 300),
  situacao text not null check (situacao in ('sem_nota', 'ignorar')),
  dre_conta_id bigint references public.dre_contas(id),
  motivo text check (char_length(motivo) <= 60),
  atualizada_em timestamptz not null default now(),
  primary key (unidade, chave),
  constraint regra_sem_nota_com_conta check (situacao <> 'sem_nota' or dre_conta_id is not null)
);

do $$
declare t text;
begin
  foreach t in array array['extrato_contas', 'extrato_importacoes', 'extrato_lancamentos', 'extrato_regras'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "dono ve" on public.%I for select to authenticated using ((select private.eh_dono()))', t);
    execute format('create policy "dono inclui" on public.%I for insert to authenticated with check ((select private.eh_dono()))', t);
    execute format('create policy "dono altera" on public.%I for update to authenticated using ((select private.eh_dono())) with check ((select private.eh_dono()))', t);
    execute format('create policy "dono apaga" on public.%I for delete to authenticated using ((select private.eh_dono()))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
grant usage on sequence public.extrato_contas_id_seq, public.extrato_importacoes_id_seq, public.extrato_lancamentos_id_seq to authenticated;

-- Quem classificou e quando: sempre o login de quem gravou.
create or replace function private.extrato_classificado()
 returns trigger
 language plpgsql
 set search_path to ''
as $$
begin
  if new.situacao is distinct from old.situacao or new.dre_conta_id is distinct from old.dre_conta_id or new.motivo is distinct from old.motivo then
    new.classificado_por := case when new.situacao = 'pendente' then null else (select auth.uid()) end;
    new.classificado_em := case when new.situacao = 'pendente' then null else now() end;
  end if;
  return new;
end
$$;
create trigger extrato_classificado before update on public.extrato_lancamentos
  for each row execute function private.extrato_classificado();
