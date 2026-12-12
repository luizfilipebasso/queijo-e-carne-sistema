-- Variáveis da folha (dono, 12/12/2026): faltas, atrasos, atestados, feriados trabalhados e observações
-- que o assistente administrativo registra ao longo do mês, em Rotina › Variáveis da folha.
-- O texto para o contador junta isso com a quebra de caixa, os vales do caixa e os consumos no fiado.
-- Anexo (foto ou PDF do atestado): bucket privado "rotina", pasta da unidade (regras do bucket já existentes).
create table public.folha_registros (
  id bigint generated always as identity primary key,
  unidade text not null references public.unidades(codigo),
  pessoa_id uuid references public.pessoas(id),
  tipo text not null check (tipo in ('falta', 'atraso', 'atestado', 'feriado', 'observacao')),
  data date not null,
  ate date,
  minutos integer,
  observacao text check (char_length(observacao) <= 500),
  anexo text check (anexo like unidade || '/%' and anexo not like '%..%'),
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now(),
  check (pessoa_id is not null or tipo = 'observacao'),
  check (ate is null or (ate >= data and ate - data <= 60)),
  constraint folha_registros_atraso_minutos check (tipo <> 'atraso' or coalesce(minutos between 1 and 600, false)),
  check (tipo <> 'observacao' or coalesce(char_length(trim(observacao)), 0) > 0)
);
create index folha_registros_unidade_data on public.folha_registros (unidade, data);

alter table public.folha_registros enable row level security;
create policy "equipe ve" on public.folha_registros for select to authenticated
  using ((select private.eh_equipe(unidade)));
create policy "equipe inclui" on public.folha_registros for insert to authenticated
  with check ((select private.eh_equipe(unidade)));
create policy "equipe apaga" on public.folha_registros for delete to authenticated
  using ((select private.eh_equipe(unidade)));
grant select, insert, delete on public.folha_registros to authenticated;
grant usage on sequence public.folha_registros_id_seq to authenticated;

create trigger registrar_alteracao after insert or update or delete on public.folha_registros
  for each row execute function private.registrar_alteracao();
