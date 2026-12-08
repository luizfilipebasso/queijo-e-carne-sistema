-- Férias da equipe (usadas na divisão da quebra de caixa).
-- Quem está de férias no dia da falta fica de fora da divisão daquele dia.
create table public.ferias (
  id bigint generated always as identity primary key,
  unidade text not null references public.unidades(codigo),
  pessoa_id uuid not null references public.pessoas(id),
  inicio date not null,
  fim date not null,
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now(),
  check (fim >= inicio and fim - inicio <= 60)
);
create index ferias_unidade_inicio on public.ferias (unidade, inicio);

alter table public.ferias enable row level security;
create policy "equipe ve" on public.ferias for select to authenticated
  using ((select private.eh_equipe(unidade)));
create policy "equipe inclui" on public.ferias for insert to authenticated
  with check ((select private.eh_equipe(unidade)));
create policy "equipe apaga" on public.ferias for delete to authenticated
  using ((select private.eh_equipe(unidade)));
grant select, insert, delete on public.ferias to authenticated;

create trigger registrar_alteracao after insert or update or delete on public.ferias
  for each row execute function private.registrar_alteracao();
