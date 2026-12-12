-- Texto do fechamento colado no "Fechar o caixa" (dono, 12/12/2026): a função ler-erros-caixa precisa saber
-- se quem chamou é da equipe da unidade (dono, gerente ou administrativo) antes de gastar a IA.
-- Com o PDF isso vinha das regras do bucket; com o texto, vem daqui.
create or replace function public.sou_equipe(p_unidade text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$ select private.eh_equipe(p_unidade) $function$;

revoke all on function public.sou_equipe(text) from public, anon;
grant execute on function public.sou_equipe(text) to authenticated;
