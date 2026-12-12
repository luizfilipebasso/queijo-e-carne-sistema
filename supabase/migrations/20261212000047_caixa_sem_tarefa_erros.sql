-- "Lançar os erros do dia" e "Conferir consumos e vales" deixaram de ser tarefas separadas (dono, 12/12/2026):
-- fazem parte do "Fechar o caixa". O fechamento continua gravando os erros em erros_diarios,
-- mas não marca mais a tarefa "lancar-erros" (as marcações antigas ficam no histórico).
create or replace function private.caixa_depois()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_linha public.caixa_fechamentos := coalesce(new, old);
  v_fechou boolean := tg_op <> 'DELETE' and new.status = 'fechado' and (tg_op = 'INSERT' or old.status <> 'fechado');
  v_abriu boolean := (tg_op = 'UPDATE' and old.status = 'fechado' and new.status <> 'fechado')
                     or (tg_op = 'DELETE' and old.status = 'fechado');
  v_erros jsonb;
begin
  insert into public.alteracoes (por, por_nome, unidade, tabela, referencia, operacao, antes, depois)
  values ((select auth.uid()), (select nome from public.pessoas where user_id = (select auth.uid())),
    v_linha.unidade, 'caixa_fechamentos', v_linha.dia::text,
    case when v_fechou then 'fechou' when v_abriu then 'reabriu'
         when tg_op = 'INSERT' then 'incluiu' when tg_op = 'UPDATE' then 'alterou' else 'apagou' end,
    case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);

  if v_fechou and not exists (
    select 1 from public.rotina_execucoes
    where unidade = v_linha.unidade and tarefa = 'fechar-caixa' and referencia = v_linha.dia and not sob_demanda
  ) then
    insert into public.rotina_execucoes (unidade, tarefa, referencia, status, observacao)
    values (v_linha.unidade, 'fechar-caixa', v_linha.dia, 'feita',
      case when new.resultado < 0 then 'Faltou R$ ' || replace(to_char(-new.resultado, 'FM9999990.00'), '.', ',')
           when new.resultado > 0 then 'Sobrou R$ ' || replace(to_char(new.resultado, 'FM9999990.00'), '.', ',')
           else 'Fechou certinho' end);
  elsif v_abriu then
    delete from public.rotina_execucoes
    where unidade = v_linha.unidade and tarefa = 'fechar-caixa' and referencia = v_linha.dia and not sob_demanda;
  end if;

  v_erros := case when tg_op <> 'DELETE' then new.valores -> 'erros' end;
  if v_fechou and v_erros is not null then
    if jsonb_typeof(v_erros) <> 'array' or exists (
      select 1 from jsonb_array_elements(v_erros) e
      where coalesce(e->>'setor', '') not in ('cozinha', 'atendimento', 'geral')
         or jsonb_typeof(e->'valor') <> 'number' or (e->>'valor')::numeric < 0
    ) then
      raise exception 'Erros do caixa inválidos: cada erro precisa de setor (cozinha ou atendimento) e valor maior ou igual a zero.';
    end if;
    insert into public.erros_diarios (unidade, data, erros_cozinha, custo_cozinha, erros_atendimento, custo_atendimento, erros_gerais, custo_geral)
    select v_linha.unidade, v_linha.dia,
      count(*) filter (where e->>'setor' = 'cozinha'), coalesce(sum((e->>'valor')::numeric) filter (where e->>'setor' = 'cozinha'), 0),
      count(*) filter (where e->>'setor' = 'atendimento'), coalesce(sum((e->>'valor')::numeric) filter (where e->>'setor' = 'atendimento'), 0),
      count(*) filter (where e->>'setor' = 'geral'), coalesce(sum((e->>'valor')::numeric) filter (where e->>'setor' = 'geral'), 0)
    from jsonb_array_elements(v_erros) e
    on conflict (unidade, data) do update set
      erros_cozinha = excluded.erros_cozinha, custo_cozinha = excluded.custo_cozinha,
      erros_atendimento = excluded.erros_atendimento, custo_atendimento = excluded.custo_atendimento,
      erros_gerais = excluded.erros_gerais, custo_geral = excluded.custo_geral;
  end if;
  return null;
end
$function$;
