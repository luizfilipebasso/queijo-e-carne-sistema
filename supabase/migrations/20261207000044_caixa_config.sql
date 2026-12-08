-- Configurações do fechamento de caixa por unidade (dono, 07/12/2026).
-- nomes_cofre: nomes que, numa retirada, querem dizer "sangria que foi para o cofre".
-- Os nomes são dados do negócio: cadastrados por SQL, nunca em arquivo versionado.
create table public.caixa_config (
  unidade text primary key references public.unidades(codigo),
  nomes_cofre text[] not null default '{}'
);
alter table public.caixa_config enable row level security;
create policy "equipe ve" on public.caixa_config for select to authenticated
  using ((select private.eh_equipe(unidade)));
create policy "dono altera" on public.caixa_config for all to authenticated
  using ((select private.eh_dono())) with check ((select private.eh_dono()));
grant select, insert, update, delete on public.caixa_config to authenticated;
