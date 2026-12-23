-- DRE: balanço de estoque e consumo da equipe, como na planilha antiga (dono, 22/12/2026).
-- Balanço = estoque do começo do mês − estoque do fim (cmv_quinzena). Consumo da equipe = valor fixo por mês (parametros,
-- chave dre_lanches_equipe, só no banco) que sai dos custos variáveis e entra em Lanches Equipe: não muda o lucro.
alter table public.dre_contas drop constraint dre_contas_fonte_check, add constraint dre_contas_fonte_check check (fonte in
  ('saipos_descontos', 'caixa_frees_pix', 'caixa_frees_dinheiro', 'caixa_entregadores', 'caixa_vales', 'balanco_estoque', 'consumo_equipe_menos', 'consumo_equipe'));
insert into public.dre_contas (grupo, nome, ordem, fonte) values
  ('Custos Variáveis', 'Consumo Funcionários', 71, 'consumo_equipe_menos'),
  ('Custos Variáveis', 'Balanço de estoque', 72, 'balanco_estoque');
update public.dre_contas set fonte = 'consumo_equipe' where grupo = 'Despesas com Pessoas' and nome = 'Lanches Equipe';
-- Os parâmetros do DRE só o dono lê.
alter policy "quem é da unidade vê" on public.parametros using (private.pode_ver(unidade) and chave not like 'dre\_%');
