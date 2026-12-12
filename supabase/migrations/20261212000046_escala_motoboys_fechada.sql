-- Escala dos motoboys: respostas encerradas por enquanto (dono, 12/12/2026).
-- A página pública site/escala.html mostra "Respostas encerradas" e o banco deixa de aceitar envios.
-- As respostas já recebidas continuam na tabela escalas_motoboys (nada é apagado).
-- Para reabrir: grant execute on function public.escala_motoboy_salvar(uuid, text, text, date, smallint[], date[]) to anon, authenticated;
revoke execute on function public.escala_motoboy_salvar(uuid, text, text, date, smallint[], date[]) from anon, authenticated, public;
