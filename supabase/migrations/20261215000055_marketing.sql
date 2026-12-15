-- Módulo de marketing, esqueleto (dono, 15/12/2026; plano no Google Doc "Resumos: módulos financeiro e marketing").
-- Por enquanto só o dono vê e lança (o assistente de marketing ganha acesso depois). Tudo por unidade.
-- mkt_posts: planejamento (reels, posts, stories, campanhas), com frente, status e link do material.
-- mkt_datas: datas comemorativas (unidade nula = as duas), camada mensal ou grande (pede material com antecedência).
-- mkt_materiais: banco de imagens e vídeos (os arquivos ficam no Google Drive; aqui só o link, por unidade, data e tipo).
-- mkt_gastos e mkt_orcamentos: gasto por frente (online e offline) e orçamento do mês por frente.
create table public.mkt_posts (
  id bigint generated always as identity primary key,
  unidade text not null references public.unidades(codigo),
  data date not null,
  tipo text not null check (tipo in ('reels', 'post', 'story', 'campanha', 'acao')),
  frente text not null check (char_length(frente) between 1 and 40),
  titulo text not null check (char_length(trim(titulo)) between 1 and 200),
  status text not null default 'ideia' check (status in ('ideia', 'producao', 'agendado', 'publicado', 'cancelado')),
  material_id bigint,
  observacao text check (char_length(observacao) <= 1000),
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now()
);
create index mkt_posts_unidade_data on public.mkt_posts (unidade, data);

create table public.mkt_datas (
  id bigint generated always as identity primary key,
  unidade text references public.unidades(codigo),
  dia date not null,
  nome text not null check (char_length(trim(nome)) between 1 and 80),
  camada text not null default 'mensal' check (camada in ('mensal', 'grande')),
  observacao text check (char_length(observacao) <= 500)
);
create index mkt_datas_dia on public.mkt_datas (dia);

create table public.mkt_materiais (
  id bigint generated always as identity primary key,
  unidade text not null references public.unidades(codigo),
  data date not null,
  tipo text not null check (tipo in ('foto', 'video', 'arte', 'outro')),
  titulo text not null check (char_length(trim(titulo)) between 1 and 200),
  link text not null check (link ~ '^https://' and char_length(link) <= 500),
  criado_em timestamptz not null default now()
);
alter table public.mkt_posts add constraint mkt_posts_material foreign key (material_id) references public.mkt_materiais(id) on delete set null;

create table public.mkt_gastos (
  id bigint generated always as identity primary key,
  unidade text not null references public.unidades(codigo),
  data date not null,
  frente text not null check (char_length(frente) between 1 and 40),
  descricao text not null check (char_length(trim(descricao)) between 1 and 200),
  valor numeric(12, 2) not null check (valor > 0),
  criado_em timestamptz not null default now()
);
create index mkt_gastos_unidade_data on public.mkt_gastos (unidade, data);

create table public.mkt_orcamentos (
  unidade text not null references public.unidades(codigo),
  mes date not null check (extract(day from mes) = 1),
  frente text not null check (char_length(frente) between 1 and 40),
  valor numeric(12, 2) not null check (valor >= 0),
  primary key (unidade, mes, frente)
);

do $$
declare t text;
begin
  foreach t in array array['mkt_posts', 'mkt_datas', 'mkt_materiais', 'mkt_gastos', 'mkt_orcamentos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "dono ve" on public.%I for select to authenticated using ((select private.eh_dono()))', t);
    execute format('create policy "dono inclui" on public.%I for insert to authenticated with check ((select private.eh_dono()))', t);
    execute format('create policy "dono altera" on public.%I for update to authenticated using ((select private.eh_dono())) with check ((select private.eh_dono()))', t);
    execute format('create policy "dono apaga" on public.%I for delete to authenticated using ((select private.eh_dono()))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
grant usage on sequence public.mkt_posts_id_seq, public.mkt_datas_id_seq, public.mkt_materiais_id_seq, public.mkt_gastos_id_seq to authenticated;

-- Datas comemorativas iniciais (as duas unidades). O dono inclui as outras pela tela.
insert into public.mkt_datas (unidade, dia, nome, camada) values
  (null, '2027-01-01', 'Ano-Novo', 'mensal'),
  (null, '2027-02-09', 'Carnaval', 'grande'),
  (null, '2027-03-15', 'Dia do Consumidor', 'mensal'),
  (null, '2027-03-28', 'Páscoa', 'mensal'),
  (null, '2027-05-09', 'Dia das Mães', 'grande'),
  (null, '2027-05-28', 'Dia do Hambúrguer', 'grande'),
  (null, '2027-06-12', 'Dia dos Namorados', 'grande'),
  (null, '2027-08-08', 'Dia dos Pais', 'grande'),
  (null, '2027-09-15', 'Dia do Cliente', 'mensal'),
  (null, '2027-10-12', 'Dia das Crianças', 'mensal'),
  (null, '2027-10-31', 'Halloween', 'mensal'),
  (null, '2027-11-26', 'Black Friday', 'grande'),
  (null, '2026-12-25', 'Natal', 'mensal'),
  (null, '2026-12-31', 'Véspera de Ano-Novo', 'mensal');
