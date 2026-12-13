-- Documentos nominais (dono, 13/12/2026): exames de manipuladores, exames periódicos e certificados por pessoa
-- (NR23, boas práticas) guardam a validade de cada funcionário. O vencimento do documento é o mais próximo deles,
-- e a Rotina avisa por pessoa, 10 dias antes. A IA (ler-validade-documento) lê os nomes e as datas do arquivo.
alter table public.documentos add column pessoas jsonb not null default '[]' check (jsonb_typeof(pessoas) = 'array' and jsonb_array_length(pessoas) <= 100);
comment on column public.documentos.pessoas is 'Documento nominal (exames, cursos): [{nome, realizado_em, vencimento}] por funcionário. O vencimento do documento é o mais próximo deles.';
