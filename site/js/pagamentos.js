// Pagamento das notas (dono, 22/12/2026; financeiro, passo 5): contas usadas pela Conciliação e pelas telas de notas.
// - Uma nota de compra com duplicatas vira uma parcela por vencimento; sem duplicatas (e as de serviço), uma parcela só.
// - nota_pagamentos guarda o que foi pago pelo banco (lancamento_id) ou de outro jeito (forma).
// - Antes do 1º extrato enviado não dá para saber se a nota foi paga: aparece "Sem extrato do período", não "Em aberto".
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';

const centavos = (v) => Math.round(Number(v || 0) * 100) / 100;
const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
export const dataBR = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : 'sem data');
const dia = (iso) => (!iso ? null : iso.length === 10 ? iso : new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }));
const dias = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
export const FORMAS = ['Dinheiro (sem lançamento no cofre)', 'Cartão de crédito', 'Descontada no repasse da plataforma', 'Devolvida ao fornecedor', 'Bonificação ou sem cobrança', 'Outro'];

// O banco devolve no máximo 1.000 linhas por vez: busca em páginas até acabar. A consulta precisa ter ordem fixa.
export async function buscarTudo(consulta) {
  const tudo = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await consulta().range(i, i + 999);
    if (error) return { data: null, error };
    tudo.push(...(data ?? []));
    if ((data ?? []).length < 1000) return { data: tudo, error: null };
  }
}

// Pagamentos já registrados da unidade e o dia em que começa o 1º extrato enviado.
export async function carregarPagamentos(unidade) {
  const [pagR, contasR, impR, cofreR] = await Promise.all([
    buscarTudo(() => supabase.from('nota_pagamentos').select('*').eq('unidade', unidade).order('id')),
    supabase.from('extrato_contas').select('id').eq('unidade', unidade),
    supabase.from('extrato_importacoes').select('conta_id, inicio').order('inicio'),
    buscarTudo(() => supabase.from('cofre_lancamentos').select('id, data, tipo, descricao, valor').eq('unidade', unidade).eq('tipo', 'saida').order('id')),
  ]);
  const error = [pagR, contasR, impR, cofreR].find((r) => r.error)?.error ?? null;
  if (error) return { error };
  const contas = new Set(contasR.data.map((c) => c.id));
  const inicioExtrato = impR.data.filter((i) => contas.has(i.conta_id) && i.inicio).map((i) => i.inicio).sort()[0] ?? null;
  return { error: null, pagamentos: pagR.data, inicioExtrato, cofre: cofreR.data.filter((c) => c.tipo === 'saida') };
}

export const notaValida = (tipo, n) => Number(n.valor) > 0
  && (tipo === 'compra' ? n.situacao === 'autorizada' && n.tipo_nf !== '0' : n.situacao === 'ok');
const pagamentosDa = (tipo, n, pagamentos) => pagamentos.filter((p) => (tipo === 'compra' ? p.nota_compra === n.chave : p.nota_servico === n.id));

// Parcelas da nota com o que falta pagar em cada uma.
export function parcelasDaNota(tipo, n, pagamentos) {
  const emitida = dia(n.emitida_em);
  const dup = tipo === 'compra' ? (n.duplicatas ?? []).filter((d) => Number(d.valor) > 0) : [];
  const parcelas = (dup.length ? dup.map((d, i) => ({ parcela: String(i + 1), valor: centavos(d.valor), vencimento: dia(d.vencimento) || emitida }))
    : [{ parcela: '', valor: centavos(n.valor), vencimento: emitida }])
    .map((p) => ({
      ...p, aberto: p.valor, tipo, id: tipo === 'compra' ? n.chave : n.id, total: dup.length || 1, emitida, conta: n.dre_conta_id ?? null, fora: Boolean(n.dre_fora),
      cnpj: (tipo === 'compra' ? n.cnpj_emitente : n.cnpj_prestador) || '', fornecedor: (tipo === 'compra' ? n.emitente : n.prestador) || 'Fornecedor não identificado', numero: n.numero || '',
    }));
  for (const pg of pagamentosDa(tipo, n, pagamentos)) {
    let resta = centavos(pg.valor);
    // Primeiro a parcela do pagamento; o que sobrar (nota que só tinha o resumo quando foi paga) vai para as outras.
    for (const p of [...parcelas].sort((a, b) => (b.parcela === pg.parcela) - (a.parcela === pg.parcela))) {
      const usa = Math.min(resta, p.aberto);
      p.aberto = centavos(p.aberto - usa); resta = centavos(resta - usa);
    }
  }
  return parcelas;
}

export function situacaoNota(tipo, n, pagamentos, inicioExtrato) {
  const parcelas = parcelasDaNota(tipo, n, pagamentos);
  const abertas = parcelas.filter((p) => p.aberto > 0);
  const pags = pagamentosDa(tipo, n, pagamentos);
  if (!abertas.length) {
    const ultimo = [...pags].sort((a, b) => b.pago_em.localeCompare(a.pago_em))[0];
    return { id: 'paga', aberto: 0, texto: ultimo?.forma ? `Paga · ${ultimo.forma}` : `Paga em ${dataBR(ultimo?.pago_em)}` };
  }
  const conhecidas = inicioExtrato ? abertas.filter((p) => p.vencimento && p.vencimento >= inicioExtrato) : [];
  const aberto = centavos(conhecidas.reduce((s, p) => s + p.aberto, 0));
  if (!conhecidas.length) return { id: 'sem_extrato', aberto: 0, texto: pags.length ? 'Paga em parte · resto sem extrato do período' : 'Sem extrato do período' };
  const venc = conhecidas.map((p) => p.vencimento).sort()[0];
  const quando = `${venc < hoje() ? 'venceu' : 'vence'} em ${dataBR(venc)}`;
  return pags.length ? { id: 'parte', aberto, texto: `Paga em parte · faltam ${brl(aberto)} · ${quando}` } : { id: 'aberto', aberto, texto: `Em aberto · ${quando}` };
}

// Etiqueta da situação + "Paga de outro jeito" (ou desfazer), usada nas telas de notas.
export function blocoPagamento({ tipo, nota, unidade, pagamentos, inicioExtrato, cofre = [], recarregar }) {
  const s = situacaoNota(tipo, nota, pagamentos, inicioExtrato);
  const etiqueta = el('span', { class: `pg-situacao pg-${s.id}` }, s.texto);
  const manuais = pagamentosDa(tipo, nota, pagamentos).filter((p) => p.forma);
  const caixa = el('div', { class: 'cofre-acoes' });
  if (manuais.length) {
    caixa.append(el('button', {
      type: 'button', class: 'btn-link', onclick: async () => {
        const { error } = await supabase.from('nota_pagamentos').delete().in('id', manuais.map((p) => p.id));
        if (error) return avisar('Não foi possível desfazer: ' + error.message, 'erro');
        recarregar();
      },
    }, `Desfazer "${manuais[0].forma}"`));
  } else if (s.id !== 'paga') {
    const abertas = parcelasDaNota(tipo, nota, pagamentos).filter((p) => p.aberto > 0);
    const falta = centavos(abertas.reduce((s, p) => s + p.aberto, 0));
    // Gastos do cofre de mesmo valor, ainda sem nota: ligar os dois evita contar a compra duas vezes no DRE.
    const doCofre = cofre.filter((c) => centavos(c.valor) === falta && Math.abs(dias(c.data, abertas[0].emitida ?? c.data)) <= 60 && !pagamentos.some((p) => p.cofre_id === c.id));
    const forma = el('select', { class: 'form-input pg-forma', 'aria-label': `Como a nota ${nota.numero} foi paga` },
      el('option', { value: '' }, 'Paga de outro jeito?'), doCofre.map((c) => el('option', { value: `cofre:${c.id}` }, `Cofre, ${dataBR(c.data)}: ${c.descricao}`)), FORMAS.map((f) => el('option', { value: f }, f)));
    forma.addEventListener('change', async () => {
      if (!forma.value) return;
      forma.disabled = true;
      const gasto = doCofre.find((c) => `cofre:${c.id}` === forma.value);
      const linhas = abertas.map((p) => ({
        unidade, nota_compra: tipo === 'compra' ? nota.chave : null, nota_servico: tipo === 'servico' ? nota.id : null,
        parcela: p.parcela, valor: p.aberto, forma: gasto ? 'Dinheiro do cofre' : forma.value, cofre_id: gasto?.id ?? null, pago_em: gasto?.data ?? hoje(),
      }));
      const { error } = await supabase.from('nota_pagamentos').insert(linhas);
      if (error) { forma.disabled = false; forma.value = ''; return avisar('Não foi possível marcar: ' + error.message, 'erro'); }
      avisar('Nota marcada como paga.');
      recarregar();
    });
    caixa.append(forma);
  }
  return { situacao: s, etiqueta, acoes: caixa };
}

// Conta do DRE da nota: vem do fornecedor e pode ser trocada só nesta nota ou em todas dele.
export function seletorConta({ tipo, nota, unidade, contas, recarregar }) {
  const cnpj = tipo === 'compra' ? nota.cnpj_emitente : nota.cnpj_prestador;
  const sel = el('select', { class: 'form-input pg-forma', 'aria-label': `Conta do DRE da nota ${nota.numero || ''}` }, el('option', { value: '' }, 'Conta do DRE'),
    ...[...new Set(contas.map((c) => c.grupo))].map((g) => el('optgroup', { label: g }, contas.filter((c) => c.grupo === g).map((c) => el('option', { value: String(c.id) }, c.nome)))),
    el('option', { value: 'fora' }, 'Não entra no DRE'));
  sel.value = nota.dre_fora ? 'fora' : nota.dre_conta_id ? String(nota.dre_conta_id) : '';
  sel.addEventListener('change', async () => {
    if (!sel.value) return;
    const fora = sel.value === 'fora', conta = fora ? null : Number(sel.value);
    sel.disabled = true;
    const tabela = supabase.from(tipo === 'compra' ? 'notas_compra' : 'notas_servico').update({ dre_conta_id: conta, dre_fora: fora });
    let r = await (tipo === 'compra' ? tabela.eq('chave', nota.chave) : tabela.eq('id', nota.id));
    if (!r.error && !fora && cnpj && confirm('Usar esta conta em todas as notas deste fornecedor, inclusive as próximas?\n\nOK = todas · Cancelar = só esta nota')) {
      r = await supabase.rpc('definir_conta_fornecedor', { p_unidade: unidade, p_cnpj: cnpj, p_conta: conta, p_todas: true });
    }
    if (r.error) avisar('Não foi possível salvar a conta: ' + r.error.message, 'erro'); else avisar('Conta do DRE salva.');
    recarregar();
  });
  return sel;
}

// ----- Sugestões -----
const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const GENERICAS = new Set(('LTDA EIRELI EPP CIA COMPANHIA COMERCIO COMERCIAL COMERCIALIZACAO INDUSTRIA INDUSTRIAL DISTRIBUIDORA DISTRIBUICAO DISTRIBUIDOR ALIMENTOS ALIMENTICIOS '
  + 'BEBIDAS PRODUTOS SERVICOS SERVICO BRASIL BRASILEIRA SANTA MARIA PAULO GRUPO ATACADO VAREJO SUPERMERCADO SUPERMERCADOS REPRESENTACOES IMPORTACAO EXPORTACAO EMPRESA '
  + 'SOLUCOES TECNOLOGIA PAGAMENTO PAGAMENTOS PAGTO BOLETO TITULO COBRANCA ENVIADO TRANSFERENCIA DEBITO INSTITUICAO').split(' '));
const palavrasNome = (nome) => semAcento(nome).split(/[^A-Z0-9]+/).filter((p) => p.length >= 4 && !/^\d+$/.test(p) && !GENERICAS.has(p));

// O favorecido do extrato é este fornecedor? Pelo CNPJ na descrição, pelo que já foi ligado antes ou pelo nome.
export function fornecedorBate(l, item, regras = []) {
  const raiz = item.cnpj.length === 14 ? item.cnpj.slice(0, 8) : '';
  if (raiz && (l.descricao ?? '').replace(/[./-]/g, '').match(/\d{8,}/g)?.some((d) => d.includes(raiz))) return true;
  const aprendidos = new Set(l.chave ? regras.filter((r) => r.chave === l.chave).map((r) => r.cnpj) : []);
  if (aprendidos.size === 1 && item.cnpj && aprendidos.has(item.cnpj)) return true;
  const nome = palavrasNome(item.fornecedor);
  if (!nome.length) return false;
  const extrato = semAcento(l.descricao).split(/[^A-Z0-9]+/);
  // O banco corta nomes compridos: aceita o começo da palavra a partir de 5 letras.
  const acha = (p) => extrato.some((w) => w === p || (w.length >= 5 && p.startsWith(w)));
  return acha(nome[0]) || nome.filter(acha).length >= 2;
}

// Notas do mesmo fornecedor cuja soma dá exatamente o pagamento (de 2 a 5 notas).
function combinar(itens, alvo) {
  const lista = itens.slice(0, 14).map((i) => ({ i, c: Math.round(i.aberto * 100) }));
  const busca = (de, falta, quais) => {
    if (falta === 0 && quais.length >= 2) return quais;
    if (falta <= 0 || quais.length === 5) return null;
    for (let k = de; k < lista.length; k++) {
      const r = busca(k + 1, falta - lista[k].c, [...quais, lista[k].i]);
      if (r) return r;
    }
    return null;
  };
  return busca(0, Math.round(alvo * 100), []);
}

// Sugere a(s) nota(s) de cada pagamento. Uma parcela nunca é sugerida para dois pagamentos.
// forte = valor e fornecedor batem; sem isso, só o valor bate e o vencimento é bem próximo.
export function sugerirNotas(linhas, itens, regras = []) {
  const candidatos = [];
  for (const l of linhas) {
    if (!(l.valor < 0)) continue;
    const alvo = centavos(-l.valor);
    const possiveis = itens.filter((i) => i.aberto > 0 && i.vencimento && i.emitida && dias(l.data, i.emitida) >= -3 && dias(l.data, i.vencimento) <= 90);
    const doFornecedor = [];
    for (const i of possiveis) {
      const nome = fornecedorBate(l, i, regras);
      if (nome) doFornecedor.push(i);
      const longe = Math.abs(dias(l.data, i.vencimento));
      if (i.aberto === alvo && (nome || longe <= 5)) candidatos.push({ l, itens: [i], forte: nome, pontos: (nome ? 1000 : 0) - longe });
    }
    const porCnpj = new Map();
    for (const i of doFornecedor) porCnpj.set(i.cnpj, [...(porCnpj.get(i.cnpj) ?? []), i]);
    for (const grupo of porCnpj.values()) {
      const perto = [...grupo].sort((a, b) => Math.abs(dias(l.data, a.vencimento)) - Math.abs(dias(l.data, b.vencimento)));
      const soma = combinar(perto, alvo);
      if (soma) candidatos.push({ l, itens: soma, forte: true, pontos: 500 - soma.length });
    }
  }
  const usadas = new Set(), resultado = new Map();
  const id = (i) => `${i.tipo}|${i.id}|${i.parcela}`;
  for (const c of candidatos.sort((a, b) => b.pontos - a.pontos)) {
    if (resultado.has(c.l.id) || c.itens.some((i) => usadas.has(id(i)))) continue;
    c.itens.forEach((i) => usadas.add(id(i)));
    resultado.set(c.l.id, { itens: c.itens, forte: c.forte });
  }
  return resultado;
}

// Quanto do pagamento vai para cada nota. Pagou a mais = juros (as notas ficam quitadas);
// a menos = desconto (quitadas) ou pagamento parcial (o resto continua em aberto).
export function distribuir(itens, pago, parcial) {
  let resta = centavos(pago);
  return itens.map((i) => {
    const valor = parcial ? Math.min(i.aberto, resta) : i.aberto;
    resta = centavos(resta - valor);
    return { tipo: i.tipo, id: i.id, parcela: i.parcela, valor: centavos(valor) };
  }).filter((i) => i.valor > 0);
}
