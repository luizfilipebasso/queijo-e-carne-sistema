-- Documentos obrigatórios (dono, 13/12/2026): aba "Documentos" para o dono e o assistente administrativo.
-- Cada documento da unidade tem categoria, arquivo(s) digitalizado(s), data de realização, data de vencimento,
-- empresa/contato e observação. Faltando 10 dias ou menos para vencer (ou vencido), aparece na Rotina do
-- assistente até a data de vencimento ser atualizada (o site faz a conta; aqui só os dados).
-- Os arquivos ficam no bucket privado "rotina", pasta <unidade>/documentos/ (regras do bucket: eh_equipe).
-- Só a equipe da unidade (dono, gerente, administrativo) lê e escreve; funcionário não vê.

create table public.documentos (
  id uuid primary key default gen_random_uuid(),
  unidade text not null references public.unidades (codigo),
  categoria text not null check (categoria in
    ('Vigilância Sanitária', 'Prefeitura', 'Bombeiros', 'Empresa', 'Funcionários', 'Outros')),
  nome text not null check (length(trim(nome)) between 1 and 80),
  realizado_em date,
  vencimento date,
  contato text check (length(contato) <= 300),
  observacao text check (length(observacao) <= 2000),
  -- [{caminho, nome, enviado_em}], do mais antigo para o mais novo (a cópia vigente é a última).
  arquivos jsonb not null default '[]' check (jsonb_typeof(arquivos) = 'array'),
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid default auth.uid() references auth.users (id) on delete set null,
  unique (unidade, nome)
);
create index documentos_vencimento on public.documentos (unidade, vencimento);
create index documentos_atualizado_por on public.documentos (atualizado_por);

create trigger carimbar_alteracao before insert or update on public.documentos
for each row execute function private.carimbar_alteracao();

alter table public.documentos enable row level security;
create policy "equipe da unidade vê" on public.documentos for select to authenticated using (private.eh_equipe(unidade));
create policy "equipe da unidade inclui" on public.documentos for insert to authenticated with check (private.eh_equipe(unidade));
create policy "equipe da unidade altera" on public.documentos for update to authenticated
using (private.eh_equipe(unidade)) with check (private.eh_equipe(unidade));
create policy "equipe da unidade apaga" on public.documentos for delete to authenticated using (private.eh_equipe(unidade));

-- Lista inicial (levantada com o dono em 03/12/2026), sem datas: o assistente preenche e anexa as cópias.
insert into public.documentos (unidade, categoria, nome)
select u.codigo, d.categoria, d.nome
from public.unidades u
cross join (values
  ('Vigilância Sanitária', 'Limpeza da caixa d''água'),
  ('Vigilância Sanitária', 'Limpeza da caixa de gordura'),
  ('Vigilância Sanitária', 'Dedetização'),
  ('Vigilância Sanitária', 'Limpeza do ar-condicionado'),
  ('Vigilância Sanitária', 'Certificado de Boas Práticas'),
  ('Vigilância Sanitária', 'Manual de Boas Práticas'),
  ('Prefeitura', 'Alvará de funcionamento'),
  ('Bombeiros', 'Alvará dos Bombeiros'),
  ('Bombeiros', 'Croqui / planta'),
  ('Bombeiros', 'Validade dos extintores'),
  ('Bombeiros', 'Curso de bombeiros (equipe)'),
  ('Empresa', 'Cartão CNPJ'),
  ('Empresa', 'Inscrição estadual'),
  ('Empresa', 'Contrato social'),
  ('Funcionários', 'Exames periódicos (relatório da medicina do trabalho)'),
  ('Funcionários', 'Exame de manipuladores de alimentos')
) as d(categoria, nome);
