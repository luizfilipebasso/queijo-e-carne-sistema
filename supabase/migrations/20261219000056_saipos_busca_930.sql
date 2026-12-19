-- Segunda busca do dia anterior às 9h30 de Brasília (12:30 UTC), nas duas unidades (dono, 19/12/2026).
-- Motivo: em 18/12/2026 a Saipos só entregou os pedidos de depois da meia-noite à tarde do dia seguinte;
-- a busca das 6h veio sem 27 pedidos (R$ 1.774) e o fechamento do caixa ficou com uma "sobra" falsa.
select cron.schedule('saipos-agendar-930', '30 12 * * *',
  $$ select private.agendar_dias(array[(now() at time zone 'America/Sao_Paulo')::date - 1]) $$);
