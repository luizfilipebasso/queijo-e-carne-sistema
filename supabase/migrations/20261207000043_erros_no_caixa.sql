-- Erros do dia lançados no fechamento do caixa (dono, 07/12/2026).
-- O caixa guarda a lista em valores.erros = [{setor, descricao, valor}] (descrições só a equipe vê).
-- Ao fechar, os totais por setor vão para erros_diarios (Lançamentos), substituindo o que havia no dia.
-- Caixa sem a chave "erros" (os antigos) não mexe em erros_diarios.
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
    -- A tarefa "Lançar os erros do dia" fica feita.
    if not exists (select 1 from public.rotina_execucoes
                   where unidade = v_linha.unidade and tarefa = 'lancar-erros' and referencia = v_linha.dia and not sob_demanda) then
      insert into public.rotina_execucoes (unidade, tarefa, referencia, status, observacao)
      values (v_linha.unidade, 'lancar-erros', v_linha.dia, 'feita',
        case when jsonb_array_length(v_erros) = 0 then 'Nenhum erro (lançado no fechamento do caixa).'
             when jsonb_array_length(v_erros) = 1 then '1 erro lançado no fechamento do caixa.'
             else jsonb_array_length(v_erros) || ' erros lançados no fechamento do caixa.' end);
    end if;
  end if;
  return null;
end
$function$;
