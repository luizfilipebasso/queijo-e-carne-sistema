// Aba Financeiro (dono; 15/12/2026): o módulo financeiro inteiro numa aba só (pedido do dono).
// Partes: Cofre (cofre.js) e DRE (dre.js). As próximas etapas (extratos do banco, notas) entram aqui como novas partes.
import { el } from './util.js';
import { telaCofre } from './cofre.js';
import { telaDre } from './dre.js';

const PARTES = [['dre', 'DRE'], ['cofre', 'Cofre']];
let parte = 'dre';

export function telaFinanceiro(conteudo, ctx) {
  const alvo = el('div');
  const desenhar = (p) => {
    parte = p;
    botoes.forEach((b) => b.classList.toggle('active', b.dataset.sub === p));
    alvo.replaceChildren();
    if (p === 'cofre') telaCofre(alvo, ctx);
    else telaDre(alvo, ctx);
  };
  const botoes = PARTES.map(([id, rotulo]) => el('button', { type: 'button', 'data-sub': id, onclick: () => desenhar(id) }, rotulo));
  conteudo.append(el('div', { class: 'et-subtabs', role: 'tablist', 'aria-label': 'Partes do financeiro' }, botoes), alvo);
  desenhar(parte);
}
