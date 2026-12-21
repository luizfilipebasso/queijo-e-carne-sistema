// Aba Financeiro (dono; 15/12/2026): o módulo financeiro inteiro numa aba só (pedido do dono).
// Partes: DRE (dre.js), Cofre (cofre.js) e Notas de serviço (notas.js, do Gmail; 20/12/2026) e Notas de compra (compras.js, da Sefaz pelo notebook do dono; 21/12/2026). As próximas etapas (extratos do banco, notas) entram aqui como novas partes.
import { el } from './util.js';
import { telaCofre } from './cofre.js';
import { telaDre } from './dre.js';
import { telaNotas } from './notas.js';
import { telaCompras } from './compras.js';

const PARTES = [['dre', 'DRE'], ['cofre', 'Cofre'], ['notas', 'Notas de serviço'], ['compras', 'Notas de compra']];
let parte = 'dre';

export function telaFinanceiro(conteudo, ctx) {
  const alvo = el('div');
  const desenhar = (p) => {
    parte = p;
    botoes.forEach((b) => b.classList.toggle('active', b.dataset.sub === p));
    alvo.replaceChildren();
    if (p === 'cofre') telaCofre(alvo, ctx);
    else if (p === 'notas') telaNotas(alvo, ctx);
    else if (p === 'compras') telaCompras(alvo, ctx);
    else telaDre(alvo, ctx);
  };
  const botoes = PARTES.map(([id, rotulo]) => el('button', { type: 'button', 'data-sub': id, onclick: () => desenhar(id) }, rotulo));
  conteudo.append(el('div', { class: 'et-subtabs', role: 'tablist', 'aria-label': 'Partes do financeiro' }, botoes), alvo);
  desenhar(parte);
}
