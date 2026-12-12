// Aviso para dono e gerente no topo do Painel (dono, 10/11/2026): a Saipos parou de atualizar. Vem de public.avisos.
// Os "lançamentos pendentes" saíram em 12/12/2026: erros, notas, CMV e nutricionista são tarefas da Rotina,
// e o que ficou sem fazer aparece lá como atrasado.
import { supabase } from './supabase.js';
import { el } from './util.js';

const quando = (iso) => new Date(iso).toLocaleString('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});

// Devolve o bloco de avisos (ou null, se não há nada a avisar). Se a consulta falhar, não mostra nada:
// aviso é ajuda, não pode derrubar a tela.
export async function blocoAvisos(ctx) {
  const { data: a, error } = await supabase.rpc('avisos', { p_unidade: ctx.unidade.codigo });
  if (error || !a?.saipos?.atrasada) return null;
  return el('div', { class: 'avisos' },
    el('p', { class: 'aviso aviso-erro' },
      el('strong', {}, 'A Saipos parou de atualizar. '),
      a.saipos.ultima_ok ? `A última busca que deu certo foi em ${quando(a.saipos.ultima_ok)}.` : 'Nenhuma busca deu certo ainda.',
      ' Os números abaixo podem estar atrasados; avise quem cuida do sistema.'));
}
