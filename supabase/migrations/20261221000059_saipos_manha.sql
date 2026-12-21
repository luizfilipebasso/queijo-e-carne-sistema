-- Buscas do dia anterior de hora em hora das 7h às 12h de Brasília (10:00 a 15:00 UTC), nas duas unidades
-- (dono, 21/12/2026). Substitui a busca única das 9h30 (migração 20261219000056); a das 6h continua.
-- Motivo: desde 10/12/2026 a API de dados da Saipos entrega os pedidos com 3 a 8 horas de atraso
-- (em 19/12, às 6h só tinham chegado 126 dos 178 pedidos). Assim o dia anterior completa assim que a Saipos liberar.
select cron.unschedule('saipos-agendar-930');
select cron.schedule('saipos-agendar-manha', '0 10-15 * * *',
  $$ select private.agendar_dias(array[(now() at time zone 'America/Sao_Paulo')::date - 1]) $$);
