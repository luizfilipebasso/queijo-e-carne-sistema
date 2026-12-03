-- Rotina do assistente administrativo (dono, 03/12/2026).
-- 1. Papel novo "administrativo" no vínculo com a unidade: faz os lançamentos e vê os dados da
--    unidade como o gerente (eh_equipe), e tem a aba Rotina. Não recebe incentivo.
-- 2. Tabela rotina_execucoes: cada tarefa da rotina marcada como feita (ou "não se aplica"),
--    com observação e anexos. A lista de tarefas e os dias em que aparecem ficam no site
--    (site/js/rotina-tarefas.js); o banco guarda só o que foi feito, por quem e quando.
-- 3. Bucket privado "rotina" para os anexos (PDF e fotos), uma pasta por unidade.

-- ---------- 1. Papel administrativo ----------
alter table public.pessoa_unidades drop constraint pessoa_unidades_papel_check;
alter table public.pessoa_unidades add constraint pessoa_unidades_papel_check
  check (papel in ('gerente', 'funcionario', 'administrativo'));

create or replace function private.eh_equipe(p_unidade text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.eh_dono() or exists (
    select 1 from public.pessoa_unidades v
    where v.pessoa_id = private.minha_pessoa() and v.unidade = p_unidade and v.ativo
      and v.papel in ('gerente', 'administrativo'))
$$;

-- ---------- 2. Execuções da rotina ----------
create table public.rotina_execucoes (
  id uuid primary key default gen_random_uuid(),
  unidade text not null references public.unidades(codigo),
  tarefa text not null check (tarefa ~ '^[a-z0-9-]{2,40}$'),
  referencia date not null,                 -- dia a que a tarefa se refere (ex.: o dia do caixa)
  sob_demanda boolean not null default false, -- tarefas "quando acontecer" podem ter várias no mesmo dia
  status text not null default 'feita' check (status in ('feita', 'nao_se_aplica')),
  observacao text check (char_length(observacao) <= 2000),
  arquivos jsonb not null default '[]'::jsonb check (jsonb_typeof(arquivos) = 'array'),
  feita_por uuid references public.pessoas(id),
  feita_por_nome text,
  feita_em timestamptz not null default now(),
  constraint nao_se_aplica_com_motivo check (status = 'feita' or coalesce(trim(observacao), '') <> '')
);
create unique index rotina_execucoes_uma_por_dia on public.rotina_execucoes (unidade, tarefa, referencia)
  where not sob_demanda;
create index rotina_execucoes_por_data on public.rotina_execucoes (unidade, referencia desc);

-- Quem fez é sempre quem está logado (não dá para marcar em nome de outra pessoa).
create function private.rotina_quem_fez() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.feita_por := private.minha_pessoa();
  new.feita_por_nome := (select nome from public.pessoas where id = new.feita_por);
  new.feita_em := now();
  return new;
end
$$;
create trigger rotina_quem_fez before insert or update on public.rotina_execucoes
for each row execute function private.rotina_quem_fez();

-- Histórico (tabela alteracoes, a mesma dos lançamentos): marcou, mudou ou desfez.
create function private.rotina_historico() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_linha public.rotina_execucoes := coalesce(new, old);
begin
  insert into public.alteracoes (por, por_nome, unidade, tabela, referencia, operacao, antes, depois)
  values ((select auth.uid()), (select nome from public.pessoas where user_id = (select auth.uid())),
    v_linha.unidade, 'rotina_execucoes', v_linha.tarefa || ' ' || v_linha.referencia,
    case tg_op when 'INSERT' then 'incluiu' when 'UPDATE' then 'alterou' else 'apagou' end,
    case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end
$$;
create trigger rotina_historico after insert or update or delete on public.rotina_execucoes
for each row execute function private.rotina_historico();
revoke all on function private.rotina_quem_fez(), private.rotina_historico() from public, anon, authenticated;

alter table public.rotina_execucoes enable row level security;
create policy "rotina: equipe da unidade vê" on public.rotina_execucoes for select to authenticated
using (private.eh_equipe(unidade));
create policy "rotina: equipe da unidade marca" on public.rotina_execucoes for insert to authenticated
with check (private.eh_equipe(unidade));
create policy "rotina: equipe da unidade corrige" on public.rotina_execucoes for update to authenticated
using (private.eh_equipe(unidade)) with check (private.eh_equipe(unidade));
-- Desfazer: quem marcou, ou o dono.
create policy "rotina: quem marcou ou o dono desfaz" on public.rotina_execucoes for delete to authenticated
using (private.eh_equipe(unidade) and (feita_por = private.minha_pessoa() or private.eh_dono()));
grant select, insert, update, delete on public.rotina_execucoes to authenticated;

-- ---------- 3. Anexos ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rotina', 'rotina', false, 20971520,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);

create policy "rotina: equipe da unidade abre" on storage.objects for select to authenticated
using (bucket_id = 'rotina' and private.eh_equipe((storage.foldername(name))[1]));
create policy "rotina: equipe da unidade envia" on storage.objects for insert to authenticated
with check (bucket_id = 'rotina' and private.eh_equipe((storage.foldername(name))[1]));
create policy "rotina: equipe da unidade apaga" on storage.objects for delete to authenticated
using (bucket_id = 'rotina' and private.eh_equipe((storage.foldername(name))[1]));
