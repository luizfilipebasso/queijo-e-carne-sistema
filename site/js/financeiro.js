// Aba Financeiro (dono; 15/12/2026): o módulo financeiro inteiro numa aba só (pedido do dono).
// Partes: DRE (dre.js, pela data da nota), DFC (dfc.js, pelo dia do pagamento; 22/12/2026), Cofre (cofre.js) e Notas de serviço (notas.js, do Gmail; 20/12/2026), Notas de compra (compras.js, da Sefaz pelo notebook do dono; 21/12/2026) , Extratos (extratos.js, OFX do banco; 22/12/2026) e Conciliação (conciliacao.js, extrato × notas; 22/12/2026). As próximas etapas entram aqui como novas partes.
import { el } from './util.js';
import { telaCofre } from './cofre.js';
import { telaDre } from './dre.js';
import { telaDfc } from './dfc.js';
import { telaNotas } from './notas.js';
import { telaCompras } from './compras.js';
import { telaExtratos } from './extratos.js';
import { telaConciliacao } from './conciliacao.js';

const PARTES = [['dre', 'DRE'], ['dfc', 'DFC'], ['cofre', 'Cofre'], ['notas', 'Notas de serviço'], ['compras', 'Notas de compra'], ['extratos', 'Extratos'], ['conciliacao', 'Conciliação']];
let parte = 'dre';

export function telaFinanceiro(conteudo, ctx) {
  const alvo = el('div');
  const desenhar = (p) => {
    parte = p;
    botoes.forEach((b) => b.classList.toggle('active', b.dataset.sub === p));
    alvo.replaceChildren();
    if (p === 'dfc') telaDfc(alvo, ctx);
    else if (p === 'cofre') telaCofre(alvo, ctx);
    else if (p === 'notas') telaNotas(alvo, ctx);
    else if (p === 'compras') telaCompras(alvo, ctx);
    else if (p === 'extratos') telaExtratos(alvo, { ...ctx, irPara: desenhar });
    else if (p === 'conciliacao') telaConciliacao(alvo, ctx);
    else telaDre(alvo, ctx);
  };
  const botoes = PARTES.map(([id, rotulo]) => el('button', { type: 'button', 'data-sub': id, onclick: () => desenhar(id) }, rotulo));
  conteudo.append(el('div', { class: 'et-subtabs', role: 'tablist', 'aria-label': 'Partes do financeiro' }, botoes), alvo);
  desenhar(parte);
}
