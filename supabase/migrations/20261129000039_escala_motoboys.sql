-- Escala dos motoboys (dono, 29/11/2026): página pública site/escala.html, sem login.
-- Cada motoboy informa unidade, nome, desde quando trabalha, dias fixos da semana e folgas.
-- Cada celular gera um código aleatório (token) e guarda no navegador; quem tem o código lê e
-- muda só a própria resposta. Ninguém lê a tabela pela API: as respostas são lidas pelo dono
-- direto no banco, para montar a escala dando prioridade aos mais antigos.

create table public.escalas_motoboys (
  token uuid primary key,
  unidade text not null check (unidade in ('SM', 'SP')),
  nome text not null check (char_length(btrim(nome)) between 1 and 60),
  inicio date not null check (extract(day from inicio) = 1),   -- mês em que começou (dia 1)
  dias smallint[] not null check (cardinality(dias) between 1 and 7 and dias <@ array[0,1,2,3,4,5,6]::smallint[]),  -- 0 = domingo
  folgas date[] not null default '{}' check (cardinality(folgas) <= 200),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

alter table public.escalas_motoboys enable row level security;
revoke all on public.escalas_motoboys from anon, authenticated;

-- Lê a resposta deste celular (ou nada, se ainda não respondeu).
create function public.escala_motoboy_ler(p_token uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('unidade', unidade, 'nome', nome, 'inicio', to_char(inicio, 'YYYY-MM'),
                            'dias', dias, 'folgas', folgas)
  from public.escalas_motoboys where token = p_token
$$;

-- Grava (ou atualiza) a resposta deste celular. Folgas de meses que já passaram são descartadas.
create function public.escala_motoboy_salvar(p_token uuid, p_unidade text, p_nome text, p_inicio date,
                                             p_dias smallint[], p_folgas date[]) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if p_token is null then raise exception 'Código do celular ausente.'; end if;
  if p_inicio is null or p_inicio > v_hoje or p_inicio < date '1990-01-01' then
    raise exception 'Data de início inválida.';
  end if;
  if not exists (select 1 from public.escalas_motoboys where token = p_token)
     and (select count(*) from public.escalas_motoboys) >= 500 then
    raise exception 'Limite de respostas atingido. Avise o responsável.';
  end if;

  insert into public.escalas_motoboys as e (token, unidade, nome, inicio, dias, folgas)
  values (p_token, p_unidade, btrim(p_nome), date_trunc('month', p_inicio)::date,
          (select coalesce(array_agg(distinct d order by d), '{}') from unnest(p_dias) d),
          (select coalesce(array_agg(distinct f order by f), '{}') from unnest(p_folgas) f
            where f >= date_trunc('month', v_hoje)::date and f < v_hoje + 400))
  on conflict (token) do update
    set unidade = excluded.unidade, nome = excluded.nome, inicio = excluded.inicio,
        dias = excluded.dias, folgas = excluded.folgas, atualizado_em = now();
end
$$;

revoke all on function public.escala_motoboy_ler(uuid),
  public.escala_motoboy_salvar(uuid, text, text, date, smallint[], date[]) from public;
grant execute on function public.escala_motoboy_ler(uuid),
  public.escala_motoboy_salvar(uuid, text, text, date, smallint[], date[]) to anon, authenticated;
