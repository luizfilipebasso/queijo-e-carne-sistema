-- Lançamentos passam para a Rotina do administrativo (dono, 12/12/2026); a aba Lançamentos sai do site.
-- - Notas das plataformas: toda segunda. Cada nota fica em notas_quinzena com "inicio" = a segunda-feira
--   (a coluna passou a ser "data da nota"). O Desempenho já faz a média de todas as notas do mês, então
--   outubro e novembro (por quinzena) não mudam e dezembro em diante é a média das segundas.
-- - CMV: dia 5 (2ª quinzena do mês anterior) e dia 20 (1ª quinzena do mês).
-- - Nutricionista: "1º relatório" e "2º relatório" do mês, sem dia fixo.
-- Lançar o dado marca a tarefa da Rotina como feita (como o fechamento do caixa); apagar desmarca.

create or replace function private.lancamento_marca_rotina()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_linha jsonb := to_jsonb(coalesce(new, old));
  v_tarefa text;
  v_ref date;
  v_obs text;
begin
  if tg_table_name = 'notas_quinzena' then
    v_ref := (v_linha->>'inicio')::date;
    if extract(isodow from v_ref) <> 1 then return null; end if; -- notas antigas, por quinzena
    v_tarefa := 'notas-plataformas';
    v_obs := 'Notas lançadas.';
  elsif tg_table_name = 'cmv_quinzena' then
    v_ref := (v_linha->>'inicio')::date;
    v_tarefa := 'cmv';
    v_ref := case when extract(day from v_ref) = 16
      then (date_trunc('month', v_ref) + interval '1 month 4 days')::date
      else (date_trunc('month', v_ref) + interval '19 days')::date end;
    v_obs := 'CMV lançado: ' || replace(coalesce(v_linha->>'cmv_pct', '—'), '.', ',') || '%.';
  else
    v_ref := (v_linha->>'mes')::date;
    v_tarefa := 'nutri-' || (v_linha->>'visita');
    v_obs := 'Relatório lançado: nota ' || replace(coalesce(v_linha->>'nota_pct', '—'), '.', ',') || '%.';
  end if;

  if tg_op = 'DELETE' then
    delete from public.rotina_execucoes
    where unidade = v_linha->>'unidade' and tarefa = v_tarefa and referencia = v_ref and not sob_demanda;
  elsif not exists (
    select 1 from public.rotina_execucoes
    where unidade = v_linha->>'unidade' and tarefa = v_tarefa and referencia = v_ref and not sob_demanda
  ) then
    insert into public.rotina_execucoes (unidade, tarefa, referencia, status, observacao)
    values (v_linha->>'unidade', v_tarefa, v_ref, 'feita', v_obs);
  end if;
  return null;
end
$function$;

create trigger marca_rotina after insert or update or delete on public.notas_quinzena
  for each row execute function private.lancamento_marca_rotina();
create trigger marca_rotina after insert or update or delete on public.cmv_quinzena
  for each row execute function private.lancamento_marca_rotina();
create trigger marca_rotina after insert or update or delete on public.nutri_visitas
  for each row execute function private.lancamento_marca_rotina();

comment on column public.notas_quinzena.inicio is
  'Data da nota. Até novembro/2026: início da quinzena (1 ou 16). Desde dezembro/2026: a segunda-feira em que a nota foi lida.';

-- Notas: até novembro/2026 só dia 1 ou 16 (quinzena); de dezembro em diante, só segunda-feira.
alter table public.notas_quinzena drop constraint notas_quinzena_inicio_check;
alter table public.notas_quinzena add constraint notas_quinzena_inicio_check check (
  case when inicio < date '2026-12-01' then extract(day from inicio) in (1, 16)
       else extract(isodow from inicio) = 1 end);
