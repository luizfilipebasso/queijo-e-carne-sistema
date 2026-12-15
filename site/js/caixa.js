// Fechamento do caixa (Rotina; dono, 07/12/2026). Substitui a planilha do Google.
// Para cada dia comercial: o sistema mostra o que a Saipos registrou em cada forma de pagamento
// (saipos_vendas.pagamentos) e o assistente digita o que conferiu nos portais. Resultado =
// saídas − entradas (como na planilha): negativo é falta, que vai para a quebra de caixa.
// Grava em caixa_fechamentos (rascunho ou fechado). Fechar marca a tarefa da Rotina sozinho (banco).
import { supabase } from './supabase.js';
import { el, avisar, primeiroNome } from './util.js';
import { blocoErros, blocoPdf, resumoErros } from './caixa-erros.js';
import { blocoRetiradas, NOME_TIPO } from './caixa-retiradas.js';
import { somarDias, nomeDia, dataCurta, dataLonga, hoje } from './rotina-tarefas.js';
import { SEM_CADASTRO } from './quebra.js';

// ---------- Dinheiro ----------
const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const centavos = (v) => Math.round(Number(v || 0) * 100) / 100;
// Aceita "1.234,56", "1234,56", "1234.56" e "-10".
export function lerValor(texto) {
  let s = String(texto ?? '').trim().replace(/\s|R\$/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? centavos(n) : NaN;
}
const escrever = (v) => (v === null || v === undefined ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

// ---------- Linhas do fechamento ----------
// "saipos": a chave do total da Saipos com que a linha é comparada.
export const ENTRADAS = [
  { id: 'troco', rotulo: 'Troco de abertura', dica: 'O dinheiro que ficou na gaveta no fechamento do dia anterior.' },
  { id: 'faturamento', rotulo: 'Faturamento', dica: 'Total das vendas do dia na Saipos (sem as canceladas).', fixo: true },
  { id: 'reforco', rotulo: 'Reforço de caixa', dica: 'Dinheiro colocado na gaveta durante o turno.' },
];
// Cada unidade tem as suas maquininhas e plataformas (SP entrou em 12/12/2026: Getnet e PagBank; Keeta, iFood, 99Food e site).
const SAIDAS_SM = [
  { titulo: 'Dinheiro', linhas: [
    { id: 'gaveta', rotulo: 'Dinheiro na gaveta', dica: 'O que a atendente contou no fim do turno. Esperado = troco + reforço + dinheiro recebido (Saipos) − retiradas.' },
    { id: 'retiradas', rotulo: 'Retiradas', lista: true, dica: 'Cada dinheiro que saiu da gaveta: sangria para o cofre, vale, pagamento de free ou entregador, troco…' },
  ] },
  { titulo: 'Maquininhas', saipos: 'maquininhas', dica: 'Total de cada portal no dia, separando pelo horário: venda depois da meia-noite ainda é deste caixa. Inclui Pix na maquininha, VA/VR e o Goomer online (cai na Stone).', linhas: [
    { id: 'pagbank', rotulo: 'PagBank' },
    { id: 'getnet', rotulo: 'Getnet' },
    { id: 'vero', rotulo: 'Vero (Banrisul)' },
    { id: 'ifood_maq', rotulo: 'iFood (maquininha)' },
    { id: 'stone', rotulo: 'Stone' },
  ] },
  { titulo: 'Plataformas', linhas: [
    { id: 'online_ifood', rotulo: 'Online iFood', saipos: 'online_ifood' },
    { id: 'voucher_ifood', rotulo: 'Vouchers iFood', saipos: 'voucher_ifood', dica: 'Descontos que o iFood paga.' },
    { id: 'online_99', rotulo: 'Online 99Food', saipos: 'online_99' },
    { id: 'voucher_99', rotulo: 'Vouchers 99Food', saipos: 'voucher_99', dica: 'Descontos que o 99 paga.' },
    { id: 'online_dm', rotulo: 'Online Delivery Much', saipos: 'online_dm' },
    { id: 'online_alloy', rotulo: 'Online Alloy (Mercado Pago)', saipos: 'online_alloy' },
  ] },
  { titulo: 'Outros', linhas: [
    { id: 'pix_chave', rotulo: 'Pix por chave', saipos: 'pix_chave', dica: 'Cliente que mandou Pix direto para a chave da loja.' },
    { id: 'fiado', rotulo: 'Fiado', saipos: 'fiado', dica: 'Consumo de funcionários e entregadores.' },
  ] },
];
const DINHEIRO = SAIDAS_SM[0];
const OUTROS = SAIDAS_SM[3];
const SAIDAS_SP = [
  DINHEIRO,
  { titulo: 'Maquininhas', saipos: 'maquininhas', dica: 'Total de cada portal no dia, separando pelo horário: venda depois da meia-noite ainda é deste caixa. Inclui Pix na maquininha e VA/VR.', linhas: [
    { id: 'getnet', rotulo: 'Getnet' },
    { id: 'pagbank', rotulo: 'PagBank' },
  ] },
  { titulo: 'Plataformas', linhas: [
    { id: 'online_keeta', rotulo: 'Online Keeta', saipos: 'online_keeta', dica: 'Inclui os pedidos da Keeta que a Saipos marca como "Pagamento não cadastrado".' },
    { id: 'voucher_keeta', rotulo: 'Vouchers Keeta', saipos: 'voucher_keeta', dica: 'Descontos que a Keeta paga.' },
    { id: 'online_ifood', rotulo: 'Online iFood', saipos: 'online_ifood' },
    { id: 'voucher_ifood', rotulo: 'Vouchers iFood', saipos: 'voucher_ifood', dica: 'Descontos que o iFood paga.' },
    { id: 'online_99', rotulo: 'Online 99Food', saipos: 'online_99' },
    { id: 'voucher_99', rotulo: 'Vouchers 99Food', saipos: 'voucher_99', dica: 'Descontos que o 99 paga.' },
    { id: 'online_site', rotulo: 'Online Site (Saipos)', saipos: 'online_site' },
  ] },
  OUTROS,
];
// Custos do dia para o DRE do dono (07/12/2026): não entram na conta do caixa.
// Em SP os entregadores são das plataformas (o custo vem nas taxas): só os frees.
// Frees separados em dinheiro e Pix (dono, 15/12/2026); valores.frees continua sendo a soma dos dois.
const FREES_DINHEIRO = { id: 'frees_dinheiro', rotulo: 'Frees pagos em dinheiro', dica: 'Pagos com o dinheiro do caixa neste dia (também entram nas retiradas).' };
const FREES_PIX = { id: 'frees_pix', rotulo: 'Frees a pagar no Pix', dica: 'Só os que trabalharam neste dia; não repita os de dias anteriores.' };
const ENTREGADORES = { id: 'entregadores', rotulo: 'Entregadores', dica: 'Total pago aos entregadores (teles) neste dia (dinheiro e Pix).' };
const POR_UNIDADE = { SM: [SAIDAS_SM, [FREES_DINHEIRO, FREES_PIX, ENTREGADORES]], SP: [SAIDAS_SP, [FREES_DINHEIRO, FREES_PIX]] };

// Unidade do caixa aberto na tela: painelCaixa e telaCaixas chamam usarUnidadeCaixa antes de desenhar.
let UNIDADE = 'SM';
export let GRUPOS_SAIDA = SAIDAS_SM;
let LINHAS_SAIDA = GRUPOS_SAIDA.flatMap((g) => g.linhas);
export let CUSTOS_DRE = POR_UNIDADE.SM[1];
export function usarUnidadeCaixa(codigo) {
  UNIDADE = POR_UNIDADE[codigo] ? codigo : 'SM';
  [GRUPOS_SAIDA, CUSTOS_DRE] = POR_UNIDADE[UNIDADE];
  LINHAS_SAIDA = GRUPOS_SAIDA.flatMap((g) => g.linhas);
}

// ---------- Saipos: forma de pagamento → linha do fechamento ----------
const sem = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const MAQUININHA = /^(credito|debito|tef |alelo|ticket|sodexo|pluxxe|vr$|va$|banricard|banricompras|greencard|vale|voucher \(|pix na maquininha|pix na entrega)/;

// Devolve a chave da linha, ou null quando não dá para saber (vai para "A conferir").
export function classificar(tipo, canal) {
  const t = sem(tipo);
  const c = sem(canal);
  if (t.startsWith('fiado')) return 'fiado';
  // SP: as plataformas vêm como "Pago Online" (ou "Pagamento não cadastrado" na Keeta); a plataforma é o canal do pedido.
  if (UNIDADE === 'SP' && (t.startsWith('pago online') || (t === 'pagamento nao cadastrado' && c === 'keeta'))) {
    return { keeta: 'online_keeta', ifood: 'online_ifood', '99 food': 'online_99' }[c] ?? (c.startsWith('site') ? 'online_site' : null);
  }
  if (UNIDADE === 'SP' && t.startsWith('voucher parceiro') && c === 'keeta') return 'voucher_keeta';
  if (t === 'dinheiro') return 'dinheiro';
  if (t.startsWith('voucher parceiro')) return t.endsWith(' 99') || c === '99 food' ? 'voucher_99' : c === 'ifood' ? 'voucher_ifood' : null;
  if (t.startsWith('pagamento online 99')) return 'online_99';
  if (t === 'pagamento online ifood') return c === 'ifood' ? 'online_ifood' : null;
  if (t.includes('delivery much')) return 'online_dm';
  if (t.includes('alloy') || (t === 'pago online' && c === 'liga')) return 'online_alloy';
  if (t.includes('goomer')) return 'maquininhas'; // Goomer online cai na Stone (maquininhas do Goomer; dono, 07/12/2026)
  if (t === 'pix chave' || t.startsWith('pg chave')) return c.startsWith('delivery much') ? 'online_dm' : 'pix_chave';
  if (MAQUININHA.test(t)) return 'maquininhas';
  return null;
}

// Soma as vendas do dia por linha. Devolve também o que não deu para classificar.
export function resumirSaipos(vendas) {
  const r = { vendas: 0, faturamento: 0, dinheiro: 0, maquininhas: 0, conferir: [], semPagamentos: 0 };
  for (const l of LINHAS_SAIDA) if (l.saipos) r[l.saipos] = 0;
  const conferir = new Map();
  for (const v of vendas) {
    if (v.cancelada) continue;
    r.vendas += 1;
    r.faturamento += Number(v.total || 0);
    if (!Array.isArray(v.pagamentos)) { r.semPagamentos += 1; continue; }
    for (const p of v.pagamentos) {
      const chave = classificar(p.tipo, v.canal_original);
      if (chave) r[chave] = (r[chave] ?? 0) + Number(p.valor || 0);
      else {
        const nome = `${p.tipo || 'Sem nome'}${v.canal_original ? ` (${v.canal_original === 'Liga' ? 'Alloy' : v.canal_original})` : ''}`;
        const x = conferir.get(nome) ?? { nome, valor: 0, vendas: 0 };
        x.valor += Number(p.valor || 0);
        x.vendas += 1;
        conferir.set(nome, x);
      }
    }
  }
  for (const k of Object.keys(r)) if (typeof r[k] === 'number' && !['vendas', 'semPagamentos'].includes(k)) r[k] = centavos(r[k]);
  r.conferir = [...conferir.values()].map((x) => ({ ...x, valor: centavos(x.valor) })).sort((a, b) => b.valor - a.valor);
  return r;
}

// ---------- Contas ----------
export function calcular(valores) {
  const v = (id) => Number(valores[id] ?? 0);
  const entradas = centavos(ENTRADAS.reduce((s, l) => s + v(l.id), 0));
  const saidas = centavos(LINHAS_SAIDA.reduce((s, l) => s + v(l.id), 0));
  return { entradas, saidas, resultado: centavos(saidas - entradas) };
}

// Sobra acima disso pede conferência (regra do dono, 02/12/2026). Sobra não abate falta.
const SOBRA_ALERTA = 20;

const textoResultado = (r) => (r < 0 ? `Faltou ${brl(-r)}` : r > 0 ? `Sobrou ${brl(r)}` : 'Fechou certinho');
const classeResultado = (r) => (r < 0 ? 'cx-falta' : r > 0 ? 'cx-sobra' : 'cx-ok');

// ---------- Dados ----------
async function carregarDia(unidade, dia) {
  const [vendas, fech, anterior, erros, vinc] = await Promise.all([
    supabase.from('saipos_vendas').select('total, cancelada, canal_original, pagamentos').eq('unidade', unidade).eq('data', dia),
    supabase.from('caixa_fechamentos').select('*').eq('unidade', unidade).eq('dia', dia).maybeSingle(),
    supabase.from('caixa_fechamentos').select('valores').eq('unidade', unidade).eq('dia', somarDias(dia, -1)).maybeSingle(),
    supabase.from('erros_diarios').select('erros_cozinha, custo_cozinha, erros_atendimento, custo_atendimento').eq('unidade', unidade).eq('data', dia).maybeSingle(),
    supabase.from('pessoa_unidades').select('pessoa_id, papel, ativo, pessoas(nome, ativo)').eq('unidade', unidade).eq('ativo', true),
  ]);
  const erro = vendas.error || fech.error || anterior.error || erros.error || vinc.error;
  if (erro) throw new Error(erro.message);
  // Quem pode pegar vale: vínculo ativo na unidade (sem o dono).
  const vistos = new Set();
  const pessoas = (vinc.data ?? [])
    .filter((v) => v.papel !== 'dono' && v.pessoas?.ativo !== false && v.pessoas?.nome && !vistos.has(v.pessoa_id) && vistos.add(v.pessoa_id))
    .map((v) => ({ pessoa_id: v.pessoa_id, nome: v.pessoas.nome }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  return { saipos: resumirSaipos(vendas.data ?? []), fechamento: fech.data, trocoAnterior: anterior.data?.valores?.gaveta ?? null, errosLancados: erros.data, pessoas };
}

// ---------- Painel de um dia ----------
// Usado na tarefa "Fechar o caixa" (Hoje) e na sub-aba Caixas.
export async function painelCaixa({ ctx, dia, aoMudar }) {
  const caixa = el('div', { class: 'cx' }, el('p', { class: 'et-carregando' }, 'Carregando o caixa…'));
  const desenhar = async () => {
    usarUnidadeCaixa(ctx.unidade.codigo);
    let dados;
    try {
      dados = await carregarDia(ctx.unidade.codigo, dia);
    } catch (e) {
      caixa.replaceChildren(el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar o caixa: ' + e.message));
      return;
    }
    const recarregar = () => { desenhar(); aoMudar?.(); };
    caixa.replaceChildren(dados.fechamento?.status === 'fechado'
      ? resumoFechado({ ctx, dia, dados, recarregar })
      : formulario({ ctx, dia, dados, recarregar }));
  };
  desenhar();
  return caixa;
}

// rotulo: "Saipos" ou, na gaveta, "Esperado" (troco + reforço + dinheiro da Saipos − retiradas).
function linhaComparacao(saiposValor, conferido, rotulo = 'Saipos') {
  if (saiposValor === undefined) return null;
  const dif = conferido === null ? null : centavos(conferido - saiposValor);
  return el('span', { class: 'cx-saipos' },
    `${rotulo} ${brl(saiposValor)}`,
    dif === null ? null
      : Math.abs(dif) < 0.01 ? el('span', { class: 'cx-dif cx-dif-ok' }, 'confere')
        : el('span', { class: 'cx-dif cx-dif-mal' }, `${dif > 0 ? '+' : '−'}${brl(Math.abs(dif))}`));
}

function formulario({ ctx, dia, dados, recarregar }) {
  const { saipos, fechamento, trocoAnterior, errosLancados, pessoas } = dados;
  const unidade = ctx.unidade.codigo;
  const valores = { ...(fechamento?.valores ?? {}) };
  if (!fechamento && trocoAnterior !== null) valores.troco = trocoAnterior;
  valores.faturamento = saipos.faturamento;

  const entradasInputs = {};
  const atualizadores = [];
  const ler = () => {
    for (const [id, inp] of Object.entries(entradasInputs)) {
      const n = lerValor(inp.value);
      valores[id] = Number.isNaN(n) ? null : n;
    }
    valores.faturamento = saipos.faturamento;
    valores.retiradas = retiradas?.tem() ? retiradas.soma() : null;
    valores.frees = valores.frees_dinheiro == null && valores.frees_pix == null
      ? null : centavos(Number(valores.frees_dinheiro ?? 0) + Number(valores.frees_pix ?? 0));
  };
  let retiradas = null;
  const totalEl = el('div', { class: 'cx-total' });
  const atualizar = () => {
    ler();
    atualizadores.forEach((f) => f());
    const { entradas, saidas, resultado } = calcular(valores);
    totalEl.className = 'cx-total ' + classeResultado(resultado);
    totalEl.replaceChildren(
      el('div', { class: 'cx-total-conta' },
        el('span', {}, `Entradas ${brl(entradas)}`), el('span', {}, `Saídas ${brl(saidas)}`)),
      el('p', { class: 'cx-total-res' }, textoResultado(resultado)),
      resultado > SOBRA_ALERTA ? el('p', { class: 'cx-total-aviso' }, `Sobra acima de ${brl(SOBRA_ALERTA)}: confira os valores digitados antes de fechar. Sobra não abate falta.`) : '');
  };

  const campo = (l, saiposDe) => {
    const inp = el('input', {
      class: 'form-input cx-input', type: 'text', inputMode: 'decimal', autocomplete: 'off',
      value: escrever(valores[l.id]), placeholder: '0,00', 'aria-label': l.rotulo,
      oninput: atualizar, onblur: () => { const n = lerValor(inp.value); if (n !== null && !Number.isNaN(n)) inp.value = escrever(n); },
    });
    entradasInputs[l.id] = inp;
    const comp = el('span', { class: 'cx-comp' });
    const esperado = l.id === 'gaveta';
    if (saiposDe) atualizadores.push(() => comp.replaceChildren(linhaComparacao(saiposDe(), valores[l.id] ?? null, esperado ? 'Esperado' : 'Saipos') ?? ''));
    const usar = saiposDe && !esperado && saiposDe() !== 0 && el('button', {
      type: 'button', class: 'btn-link cx-usar',
      onclick: () => { inp.value = escrever(saiposDe()); atualizar(); },
    }, 'Usar o valor da Saipos');
    return el('div', { class: 'cx-linha' },
      el('label', { class: 'cx-rotulo' }, l.rotulo, l.dica && el('span', { class: 'cx-dica' }, l.dica), comp, usar),
      inp);
  };

  // Entradas
  const blocoEntradas = el('fieldset', { class: 'cx-bloco' }, el('legend', {}, 'Entradas'),
    ENTRADAS.map((l) => (l.fixo
      ? el('div', { class: 'cx-linha' },
        el('span', { class: 'cx-rotulo' }, l.rotulo, el('span', { class: 'cx-dica' }, `${l.dica} ${saipos.vendas} vendas.`)),
        el('span', { class: 'cx-fixo' }, brl(saipos.faturamento)))
      : campo(l, null))));

  // Saídas
  retiradas = blocoRetiradas({ valores, pessoas, lerValor, aoMudar: () => atualizar(), semCadastro: SEM_CADASTRO.includes(UNIDADE) });
  const linhaRetiradas = (l) => {
    const soma = el('span', { class: 'cx-fixo' });
    atualizadores.push(() => { soma.textContent = brl(valores.retiradas ?? 0); });
    return el('div', { class: 'cx-linha-lista' },
      el('div', { class: 'cx-linha' },
        el('span', { class: 'cx-rotulo' }, l.rotulo, el('span', { class: 'cx-dica' }, l.dica)),
        soma),
      retiradas.elemento);
  };
  const esperadoGaveta = () => centavos((valores.troco ?? 0) + (valores.reforco ?? 0) + saipos.dinheiro - (valores.retiradas ?? 0));
  const blocosSaida = GRUPOS_SAIDA.map((g) => {
    const somaGrupo = el('p', { class: 'cx-grupo-soma' });
    if (g.saipos) {
      atualizadores.push(() => {
        const soma = centavos(g.linhas.reduce((s, l) => s + (valores[l.id] ?? 0), 0));
        const algum = g.linhas.some((l) => valores[l.id] !== null && valores[l.id] !== undefined);
        somaGrupo.replaceChildren(`Soma ${brl(soma)} · `, linhaComparacao(saipos[g.saipos], algum ? soma : null));
      });
    }
    return el('fieldset', { class: 'cx-bloco' }, el('legend', {}, g.titulo),
      g.dica && el('p', { class: 'cx-dica cx-dica-grupo' }, g.dica),
      g.linhas.map((l) => (l.lista ? linhaRetiradas(l) : campo(l,
        l.id === 'gaveta' ? esperadoGaveta
          : l.saipos ? () => saipos[l.saipos]
            : null))),
      g.saipos && somaGrupo);
  });

  // A conferir: o que a Saipos não deixa saber onde entrou.
  const aConferir = saipos.conferir.length > 0 && el('div', { class: 'cx-conferir' },
    el('p', { class: 'cx-conferir-titulo' }, `A conferir: ${brl(saipos.conferir.reduce((s, x) => s + x.valor, 0))}`),
    el('p', { class: 'cx-dica' }, 'Pagamentos que a Saipos não registrou numa forma conhecida (ex.: "Pagamento não cadastrado" das integrações). Procure em qual portal eles entraram: o valor deve aparecer como diferença em alguma linha acima.'),
    el('ul', { class: 'cx-conferir-lista' }, saipos.conferir.map((x) =>
      el('li', {}, el('span', {}, x.nome, el('span', { class: 'cx-dica' }, ` ${x.vendas} ${x.vendas === 1 ? 'pagamento' : 'pagamentos'}`)), el('span', { class: 'cx-num' }, brl(x.valor))))));

  const blocoDeErros = blocoErros({ valores, lancado: !valores.erros && !valores.sem_erros ? errosLancados : null });

  // Entregadores: o valor do caixa tem de bater com o anotado nas observações (dono, 08/12/2026).
  // Só compara quando o fechamento trouxe os dois (o texto do WhatsApp costuma trazer um só).
  const confEnt = el('p', { class: 'ce-lancado', hidden: true });
  const entNaoBate = () => {
    const c = valores.entregadores_pdf;
    return c && Number(c.caixa) > 0 && Number(c.obs) > 0 && Math.abs(Number(c.caixa) - Number(c.obs)) >= 0.01;
  };
  const desenharConfEnt = () => {
    const c = valores.entregadores_pdf;
    confEnt.hidden = !c || !(Number(c.caixa) > 0 && Number(c.obs) > 0);
    if (confEnt.hidden) return;
    confEnt.classList.toggle('ce-nao-bate', entNaoBate());
    confEnt.textContent = `Entregadores no fechamento: ${brl(c.caixa)} no caixa · ${brl(c.obs)} nas observações. `
      + (entNaoBate() ? `Não batem (diferença de ${brl(Math.abs(c.caixa - c.obs))}): confira com a atendente.` : 'Batem.');
  };
  desenharConfEnt();
  const blocoDre = el('fieldset', { class: 'cx-bloco' }, el('legend', {}, 'Custos do dia (para o DRE)'),
    el('p', { class: 'cx-dica cx-dica-grupo' }, 'Não entram na conta do caixa: ficam guardados para o resultado do mês.'),
    CUSTOS_DRE.map((l) => campo(l, null)),
    confEnt);

  const pdf = blocoPdf({
    ctx, dia, valores,
    aoLer: (data) => {
      const algo = blocoDeErros.tem() || retiradas.tem() || CUSTOS_DRE.some((l) => entradasInputs[l.id].value.trim());
      if (algo && !confirm('Trocar os erros, as retiradas, os frees e os entregadores já preenchidos pelo que foi lido agora?')) return 'Nada foi trocado.';
      const achados = data?.erros ?? [];
      const tiradas = data?.retiradas ?? [];
      blocoDeErros.preencher(achados);
      retiradas.preencher(tiradas);
      for (const l of CUSTOS_DRE) {
        const n = data?.[l.id];
        entradasInputs[l.id].value = n === null || n === undefined ? '' : escrever(n);
      }
      if (data && typeof data.entregadores_caixa === 'number') valores.entregadores_pdf = { caixa: data.entregadores_caixa, obs: data.entregadores_obs ?? 0 };
      else delete valores.entregadores_pdf;
      desenharConfEnt();
      atualizar();
      const partes = [
        `${achados.length} ${achados.length === 1 ? 'erro' : 'erros'}`,
        `${tiradas.length} ${tiradas.length === 1 ? 'retirada' : 'retiradas'}`,
      ];
      return `Li no fechamento: ${partes.join(' e ')}. Confira tudo (os pontos em destaque principalmente) antes de fechar.${data?.observacao ? ' ' + data.observacao : ''}`;
    },
  });

  const obs = el('textarea', { class: 'form-input rt-textarea', rows: 3, maxLength: 2000, placeholder: 'O que a atendente explicou, o que foi achado na conferência…' }, fechamento?.observacao ?? '');
  const situacao = el('p', { class: 'form-situacao', role: 'status' });
  const botaoRascunho = el('button', { type: 'button', class: 'btn-sec' }, 'Salvar e continuar depois');
  const botaoFechar = el('button', { type: 'submit', class: 'btn-primary' }, 'Fechar o caixa');

  const salvar = async (status) => {
    ler();
    const invalido = Object.entries(entradasInputs).find(([, inp]) => Number.isNaN(lerValor(inp.value)));
    if (invalido) { invalido[1].focus(); return avisar('Valor inválido. Use só números, ex.: 1.234,56', 'erro'); }
    const tiradas = retiradas.obter();
    if (tiradas.problema) return avisar(tiradas.problema, 'erro');
    const lidos = blocoDeErros.obter();
    if (lidos.problema) return avisar(lidos.problema, 'erro');
    delete valores.erros; delete valores.sem_erros; delete valores.pdf; delete valores.texto_fechamento; delete valores.retiradas_lista;
    if (lidos.erros.length || lidos.semErros) valores.erros = lidos.erros;
    if (lidos.semErros) valores.sem_erros = true;
    const fonte = pdf.obter();
    if (fonte.pdf) valores.pdf = fonte.pdf;
    if (fonte.texto) valores.texto_fechamento = fonte.texto;
    valores.retiradas_lista = tiradas.itens;
    valores.retiradas = tiradas.itens.length ? retiradas.soma() : null;
    if (status === 'fechado' && !valores.erros) return avisar('Inclua os erros do dia ou marque "Nenhum erro neste dia".', 'erro');
    const conta = calcular(valores);
    if (status === 'fechado') {
      const vazios = [...ENTRADAS, ...LINHAS_SAIDA.filter((l) => !l.lista), ...CUSTOS_DRE].filter((l) => !l.fixo && (valores[l.id] === null || valores[l.id] === undefined));
      if (vazios.length && !confirm(`Ficaram em branco: ${vazios.map((l) => l.rotulo).join(', ')}. Elas contam como zero. Fechar assim mesmo?`)) return;
      if (entNaoBate() && !confirm('O valor dos entregadores no caixa não bate com o anotado nas observações. Fechar assim mesmo?')) return;
      if (conta.resultado > SOBRA_ALERTA && !confirm(`${textoResultado(conta.resultado)}, acima de ${brl(SOBRA_ALERTA)}. Confira os valores digitados. Fechar assim mesmo?`)) return;
      if (conta.resultado < 0 && !confirm(`${textoResultado(conta.resultado)}. Fechar assim mesmo? A falta entra na quebra de caixa do mês.`)) return;
    }
    const limpos = Object.fromEntries(Object.entries(valores).filter(([, v]) => v !== null && v !== undefined));
    const linha = {
      unidade, dia, status, valores: limpos,
      saipos: { ...saipos }, ...conta, observacao: obs.value.trim() || null,
    };
    botaoFechar.disabled = true; botaoRascunho.disabled = true;
    situacao.textContent = 'Salvando…';
    const { error } = fechamento
      ? await supabase.from('caixa_fechamentos').update(linha).eq('unidade', unidade).eq('dia', dia)
      : await supabase.from('caixa_fechamentos').insert(linha);
    if (error) {
      botaoFechar.disabled = false; botaoRascunho.disabled = false; situacao.textContent = '';
      return avisar('Não foi possível salvar: ' + (error.code === '23505' ? 'alguém já começou este caixa. Atualize a página.' : error.message), 'erro');
    }
    avisar(status === 'fechado' ? `Caixa de ${dataCurta(dia)} fechado.` : 'Salvo. Dá para continuar depois.');
    recarregar();
  };
  botaoRascunho.addEventListener('click', () => salvar('rascunho'));

  const avisoCarga = saipos.semPagamentos > 0
    ? el('p', { class: 'aviso' }, `A Saipos deste dia ainda está sendo carregada (${saipos.semPagamentos} de ${saipos.vendas} vendas sem as formas de pagamento). Volte em alguns minutos para ver a comparação certa.`)
    : saipos.vendas === 0 && el('p', { class: 'aviso' }, 'Nenhuma venda da Saipos neste dia ainda. Se a loja abriu, a busca das 6h traz as vendas.');

  const form = el('form', { class: 'cx-form', onsubmit: (e) => { e.preventDefault(); salvar('fechado'); } },
    pdf.elemento,
    avisoCarga,
    fechamento && el('p', { class: 'cx-meta' }, `Rascunho salvo por ${primeiroNome(fechamento.atualizado_por_nome) || '—'} em ${new Date(fechamento.atualizado_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.`),
    el('div', { class: 'cx-colunas' }, el('div', {}, blocoEntradas, blocosSaida.slice(0, 1)), el('div', {}, blocosSaida.slice(1))),
    aConferir,
    blocoDeErros.elemento,
    blocoDre,
    totalEl,
    el('label', { class: 'form-label' }, 'Observação', obs),
    el('div', { class: 'rt-botoes' }, botaoFechar, botaoRascunho),
    situacao);
  atualizar();
  return form;
}

function resumoFechado({ ctx, dia, dados, recarregar }) {
  const f = dados.fechamento;
  const v = f.valores ?? {};
  const s = f.saipos ?? {};
  const linha = (rotulo, valor, saiposValor, rotuloComp) => el('div', { class: 'cx-res-linha' },
    el('span', {}, rotulo, saiposValor !== undefined && linhaComparacao(saiposValor, valor ?? 0, rotuloComp)),
    el('span', { class: 'cx-num' }, brl(valor)));
  const gavetaEsperada = centavos((v.troco ?? 0) + (v.reforco ?? 0) + (s.dinheiro ?? 0) - (v.retiradas ?? 0));
  const reabrir = ctx.papel === 'dono' && el('button', {
    type: 'button', class: 'btn-sec',
    onclick: async (e) => {
      if (!confirm(`Reabrir o caixa de ${dataCurta(dia)}? Ele volta a ser rascunho e a tarefa da Rotina deixa de aparecer como feita.`)) return;
      e.target.disabled = true;
      const { error } = await supabase.from('caixa_fechamentos').update({ status: 'rascunho' }).eq('unidade', f.unidade).eq('dia', dia);
      if (error) { e.target.disabled = false; return avisar('Não foi possível reabrir: ' + error.message, 'erro'); }
      avisar('Caixa reaberto.');
      recarregar();
    },
  }, 'Reabrir este caixa');

  return el('div', { class: 'cx-fechado' },
    el('div', { class: 'cx-total ' + classeResultado(Number(f.resultado)) },
      el('div', { class: 'cx-total-conta' },
        el('span', {}, `Entradas ${brl(f.entradas)}`), el('span', {}, `Saídas ${brl(f.saidas)}`)),
      el('p', { class: 'cx-total-res' }, textoResultado(Number(f.resultado))),
      el('p', { class: 'cx-meta' }, `Fechado por ${f.fechado_por_nome ?? '—'} em ${new Date(f.fechado_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.`)),
    el('details', { class: 'cx-detalhe' },
      el('summary', {}, 'Ver os valores'),
      el('div', { class: 'cx-res' },
        el('p', { class: 'cx-res-titulo' }, 'Entradas'),
        ENTRADAS.map((l) => linha(l.rotulo, v[l.id])),
        GRUPOS_SAIDA.flatMap((g) => [
          el('p', { class: 'cx-res-titulo' }, g.titulo,
            g.saipos && linhaComparacao(s[g.saipos] ?? 0, centavos(g.linhas.reduce((x, l) => x + (v[l.id] ?? 0), 0)))),
          ...g.linhas.map((l) => linha(l.rotulo, v[l.id], l.id === 'gaveta' ? gavetaEsperada : l.saipos ? (s[l.saipos] ?? 0) : undefined, l.id === 'gaveta' ? 'Esperado' : 'Saipos')),
        ]),
        ...(v.retiradas_lista?.length ? [
          el('p', { class: 'cx-res-titulo' }, 'Retiradas'),
          ...v.retiradas_lista.map((r) => el('div', { class: 'cx-res-linha' },
            el('span', {}, NOME_TIPO[r.tipo] ?? r.tipo, r.pessoa ? ` · ${r.pessoa}` : '', r.descricao ? ` · ${r.descricao}` : ''),
            el('span', { class: 'cx-num' }, brl(r.valor)))),
        ] : []),
        el('p', { class: 'cx-res-titulo' }, 'Custos do dia (para o DRE)'),
        ...CUSTOS_DRE.map((l) => linha(l.rotulo, v[l.id])),
        ...(v.entregadores_pdf ? [el('p', { class: 'cx-dica' }, `Entregadores no fechamento: ${brl(v.entregadores_pdf.caixa)} no caixa · ${brl(v.entregadores_pdf.obs)} nas observações.`)] : []),
        ...(s.conferir?.length ? [
          el('p', { class: 'cx-res-titulo' }, 'A conferir (Saipos)'),
          ...s.conferir.map((x) => el('div', { class: 'cx-res-linha' }, el('span', {}, x.nome), el('span', { class: 'cx-num' }, brl(x.valor)))),
        ] : []))),
    resumoErros(v),
    f.observacao && el('p', { class: 'rt-obs' }, f.observacao),
    reabrir && el('div', { class: 'rt-botoes' }, reabrir));
}

// Somas do mês para o DRE e para o cofre (só caixas fechados).
// free = pago com o dinheiro do caixa (retiradas); substitui o lançamento na planilha de custos diários (dono, 12/12/2026).
export function totaisDoMes(fechados) {
  const t = { frees: 0, frees_dinheiro: 0, frees_pix: 0, entregadores: 0, cofre: 0, vale: 0, free: 0 };
  for (const x of fechados) {
    const v = x.valores ?? {};
    t.frees += Number(v.frees ?? 0);
    t.frees_dinheiro += Number(v.frees_dinheiro ?? 0);
    t.frees_pix += Number(v.frees_pix ?? 0);
    t.entregadores += Number(v.entregadores ?? 0);
    for (const r of v.retiradas_lista ?? []) if (['cofre', 'vale', 'free'].includes(r.tipo)) t[r.tipo] += Number(r.valor ?? 0);
  }
  for (const k of Object.keys(t)) t[k] = centavos(t[k]);
  return t;
}

// ---------- Sub-aba Caixas: os fechamentos do mês ----------
export function telaCaixas(alvo, ctx) {
  const unidade = ctx.unidade.codigo;
  usarUnidadeCaixa(unidade);
  const mesAtual = hoje().slice(0, 7);
  const seletor = el('input', { class: 'form-input cx-mes', type: 'month', value: mesAtual, max: mesAtual, min: '2026-10', 'aria-label': 'Mês' });
  const corpo = el('div');

  const carregar = async () => {
    const mes = seletor.value || mesAtual;
    corpo.replaceChildren(el('p', { class: 'et-carregando' }, 'Carregando…'));
    const inicio = `${mes}-01`;
    const fimMes = somarDias(somarDias(inicio, 32).slice(0, 7) + '-01', -1);
    const ontem = somarDias(hoje(), -1);
    const fim = fimMes < ontem ? fimMes : ontem;
    const { data, error } = await supabase.from('caixa_fechamentos')
      .select('dia, status, resultado, fechado_por_nome, atualizado_por_nome, valores')
      .eq('unidade', unidade).gte('dia', inicio).lte('dia', fimMes).order('dia', { ascending: false });
    if (error) return corpo.replaceChildren(el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar: ' + error.message));
    const porDia = new Map((data ?? []).map((x) => [x.dia, x]));
    const fechados = (data ?? []).filter((x) => x.status === 'fechado');
    const faltas = centavos(fechados.filter((x) => x.resultado < 0).reduce((s, x) => s - Number(x.resultado), 0));
    const totais = totaisDoMes(fechados);
    const dias = [];
    for (let d = fim; d >= inicio; d = somarDias(d, -1)) dias.push(d);

    corpo.replaceChildren(
      el('div', { class: 'cx-mes-resumo' },
        el('p', {}, el('strong', {}, `${fechados.length}`), ` de ${dias.length} ${dias.length === 1 ? 'caixa fechado' : 'caixas fechados'}`),
        el('p', { class: faltas > 0 ? 'cx-falta-txt' : '' }, 'Faltas no mês: ', el('strong', {}, brl(faltas)))),
      el('div', { class: 'cx-mes-totais' },
        el('p', { class: 'cx-res-titulo' }, 'No mês (caixas fechados)'),
        // Dono, 12/12/2026: entregadores = tudo (dinheiro e Pix). Frees separados em dinheiro e Pix (dono, 15/12/2026).
        [...(CUSTOS_DRE.some((l) => l.id === 'entregadores') ? [['Entregadores (dinheiro e Pix)', totais.entregadores]] : []),
          ['Frees pagos em dinheiro', totais.frees_dinheiro], ['Frees a pagar no Pix', totais.frees_pix],
          ['Sangrias para o cofre', totais.cofre], ['Vales de funcionários', totais.vale]]
          .map(([nome, valor]) => el('div', { class: 'cx-res-linha' }, el('span', {}, nome), el('span', { class: 'cx-num' }, brl(valor))))),
      dias.length
        ? el('div', { class: 'cx-lista' }, dias.map((d) => {
          const x = porDia.get(d);
          const estado = !x ? el('span', { class: 'cx-estado' }, 'Não fechado')
            : x.status === 'rascunho' ? el('span', { class: 'cx-estado cx-estado-rasc' }, 'Rascunho')
              : el('span', { class: 'cx-estado ' + classeResultado(Number(x.resultado)) }, textoResultado(Number(x.resultado)));
          const det = el('details', { class: 'cx-dia' + (x?.status === 'fechado' ? ' cx-dia-ok' : '') },
            el('summary', {},
              el('span', { class: 'cx-dia-nome' }, `${nomeDia(d)}, ${dataLonga(d)}`,
                x?.status === 'fechado' && el('span', { class: 'rt-ref' }, `por ${primeiroNome(x.fechado_por_nome) || '—'}`)),
              estado));
          let montado = false;
          det.addEventListener('toggle', async () => {
            if (!det.open || montado) return;
            montado = true;
            det.append(await painelCaixa({ ctx, dia: d, aoMudar: carregar }));
          });
          return det;
        }))
        : el('p', { class: 'rt-vazio' }, 'Nenhum dia para mostrar neste mês ainda.'));
  };
  seletor.addEventListener('change', carregar);
  alvo.append(el('section', {},
    el('div', { class: 'rt-hist-topo' },
      el('div', {},
        el('h2', { class: 'section-title' }, 'Caixas'),
        el('p', { class: 'section-desc' }, 'Os fechamentos do mês, do dia mais recente para o mais antigo. Clique num dia para ver ou fechar.')),
      seletor),
    corpo));
  carregar();
}
