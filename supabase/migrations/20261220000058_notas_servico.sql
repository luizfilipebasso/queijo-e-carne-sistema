-- Notas de serviço (NFS-e) lidas do Gmail do dono (módulo financeiro, passo 3; dono, 20/12/2026).
-- Um programa do Google Apps Script na conta do dono procura os e-mails de nota uma vez por dia e manda para a
-- Edge Function receber-notas, que lê cada e-mail com a IA e grava aqui. Só o dono vê (regras eh_dono).
-- - notas_emails: cada e-mail já lido (para não ler duas vezes), com o resultado.
-- - notas_servico: uma linha por nota (prestador + número); o segundo e-mail da mesma nota (ex.: o da prefeitura)
--   só completa o que faltava.
-- - notas_regras: o que o dono escolheu para um prestador e um tomador (unidade ou "não é da empresa"),
--   aplicado sozinho às próximas notas.

create table public.notas_servico (
  id bigint generated always as identity primary key,
  cnpj_prestador text not null default '' check (cnpj_prestador ~ '^[0-9]{0,14}$'),
  prestador text not null default '' check (char_length(prestador) <= 200),
  numero text not null default '' check (char_length(numero) <= 40),
  emitida_em date,
  valor numeric(12, 2) check (valor is null or valor >= 0),
  tomador text not null default '' check (char_length(tomador) <= 200),
  cnpj_tomador text not null default '' check (cnpj_tomador ~ '^[0-9]{0,14}$'),
  descricao text not null default '' check (char_length(descricao) <= 500),
  link text check (link is null or char_length(link) <= 1000),
  unidade text references public.unidades(codigo),
  situacao text not null default 'a_conferir' check (situacao in ('a_conferir', 'ok', 'ignorada')),
  duvida text check (duvida is null or char_length(duvida) <= 300),
  gmail_id text not null,
  criada_em timestamptz not null default now(),
  alterada_em timestamptz not null default now()
);
-- A mesma nota (prestador + número) só existe uma vez.
create unique index notas_servico_unica on public.notas_servico (cnpj_prestador, numero) where cnpj_prestador <> '' and numero <> '';
create index notas_servico_emitida on public.notas_servico (emitida_em);

create table public.notas_emails (
  gmail_id text primary key check (char_length(gmail_id) between 1 and 40),
  recebido_em timestamptz,
  remetente text,
  assunto text,
  resultado text not null check (resultado in ('nota', 'repetida', 'nao_e_nota', 'erro')),
  nota_id bigint references public.notas_servico(id) on delete set null,
  lido_em timestamptz not null default now()
);

create table public.notas_regras (
  cnpj_prestador text not null,
  tomador_chave text not null,
  unidade text references public.unidades(codigo),
  ignorar boolean not null default false,
  check (ignorar or unidade is not null),
  primary key (cnpj_prestador, tomador_chave)
);

alter table public.notas_servico enable row level security;
alter table public.notas_emails enable row level security;
alter table public.notas_regras enable row level security;
create policy "dono ve" on public.notas_servico for select to authenticated using ((select private.eh_dono()));
create policy "dono altera" on public.notas_servico for update to authenticated using ((select private.eh_dono())) with check ((select private.eh_dono()));
create policy "dono ve" on public.notas_emails for select to authenticated using ((select private.eh_dono()));
create policy "dono ve" on public.notas_regras for select to authenticated using ((select private.eh_dono()));
create policy "dono inclui" on public.notas_regras for insert to authenticated with check ((select private.eh_dono()));
create policy "dono altera" on public.notas_regras for update to authenticated using ((select private.eh_dono())) with check ((select private.eh_dono()));
create policy "dono apaga" on public.notas_regras for delete to authenticated using ((select private.eh_dono()));
grant select, update on public.notas_servico to authenticated;
grant select on public.notas_emails to authenticated;
grant select, insert, update, delete on public.notas_regras to authenticated;

create function private.notas_marcar_alterada() returns trigger
language plpgsql set search_path = ''
as $$ begin new.alterada_em := now(); return new; end $$;
create trigger notas_servico_alterada before update on public.notas_servico
  for each row execute function private.notas_marcar_alterada();

-- ---------- Chave que autoriza o programa do Gmail a chamar a Edge Function ----------
-- Gerada aqui dentro e guardada no cofre (Vault); nunca aparece em arquivo nem no chat.
-- O dono copia o valor no painel do Supabase (Vault, "notas_gmail_chave") para o programa do Google.
select vault.create_secret(
  encode(extensions.gen_random_bytes(32), 'hex'),
  'notas_gmail_chave',
  'Autoriza o programa do Gmail do dono a enviar notas para a Edge Function receber-notas'
);

create function public.notas_chave_valida(p_chave text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name = 'notas_gmail_chave' and decrypted_secret = p_chave
  )
$$;
revoke all on function public.notas_chave_valida(text) from public, anon, authenticated;
grant execute on function public.notas_chave_valida(text) to service_role;
