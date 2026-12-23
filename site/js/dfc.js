// Financeiro › DFC (dono; 22/12/2026): o dinheiro que entrou e saiu no mês, pelo dia do pagamento (bancos + cofre).
// O DRE (dre.js) conta pela data da nota; aqui conta quando o dinheiro mexeu. Contas em lancamentos-dre.js.
// Dinheiro gasto direto da gaveta do caixa (frees, vales) não passa pelo banco nem pelo cofre e fica de fora.
import { supabase } from './supabase.js';
import { el } from './util.js';
import { cabecalho } from './painel.js';
import { nomeMes } from './meses.js';
import { buscarTudo, dataBR } from './pagamentos.js';
import { montarDfc } from './lancamentos-dre.js';

const brl = (v) => (v < 0 ? '−' : '') + 'R$ ' + Math.abs(Number(v || 0)).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fimDoMes = (mes01) => { const [a, m] = mes01.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };
const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

export async function telaDfc(conteudo, ctx) {
  const unidade = ctx.unidade.codigo;
  const mes = ctx.mes, fim = fimDoMes(mes);
  const [dreR, contasR, linhasR, pagR, comprasR, servicosR, cofreR, sangR, impR] = await Promise.all([
    supabase.from('dre_contas').select('id, grupo, nome, ordem').order('ordem'),
    supabase.from('extrato_contas').select('*').eq('unidade', unidade).order('id'),
    buscarTudo(() => supabase.from('extrato_lancamentos').select('id, conta_id, data, valor, situacao, dre_conta_id, motivo').eq('unidade', unidade).gte('data', mes).order('id')),
    buscarTudo(() => supabase.from('nota_pagamentos').select('*').eq('unidade', unidade).gte('pago_em', mes).lte('pago_em', fim).order('id')),
    buscarTudo(() => supabase.from('notas_compra').select('chave, dre_conta_id, dre_fora').eq('unidade', unidade).order('chave')),
    buscarTudo(() => supabase.from('notas_servico').select('id, dre_conta_id, dre_fora').eq('unidade', unidade).order('id')),
    buscarTudo(() => supabase.from('cofre_lancamentos').select('id, data, tipo, descricao, valor, conta_id').eq('unidade', unidade).order('id')),
    buscarTudo(() => supabase.from('cofre_sangrias').select('dia, recebido').eq('unidade', unidade).order('dia')),
    buscarTudo(() => supabase.from('extrato_importacoes').select('conta_id, inicio, fim').order('id')),
  ]);
  const erro = [dreR, contasR, linhasR, pagR, comprasR, servicosR, cofreR, sangR, impR].find((r) => r.error)?.error;
  if (erro) {
    conteudo.append(el('section', {}, el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar o DFC: ' + erro.message)));
    return;
  }
  const notas = new Map([...comprasR.data.map((n) => [`c${n.chave}`, n]), ...servicosR.data.map((n) => [`s${n.id}`, n])]);
  const contaDaNota = (p) => {
    const n = notas.get(p.nota_compra ? `c${p.nota_compra}` : `s${p.nota_servico}`);
    return n ? (n.dre_fora ? null : n.dre_conta_id ?? undefined) : undefined;
  };
  const d = montarDfc({ mes, fim, contasDre: dreR.data, contasBanco: contasR.data, linhas: linhasR.data, pagamentos: pagR.data, contaDaNota, cofre: cofreR.data, sangrias: sangR.data });

  const ate = fim < hoje() ? fim : null;
  const avisos = contasR.data.filter((c) => !c.cartao).flatMap((c) => {
    const imps = impR.data.filter((i) => i.conta_id === c.id && i.inicio && i.fim);
    const de = imps.map((i) => i.inicio).sort()[0], fimExt = imps.map((i) => i.fim).sort().at(-1);
    return !de || fimExt < mes || de > fim ? [`${c.nome}: nenhum extrato deste mês.`]
      : [de > mes && `${c.nome}: o extrato começa em ${dataBR(de)}; falta o começo do mês.`, ate && fimExt < ate && `${c.nome}: o extrato vai até ${dataBR(fimExt)}; falta o fim do mês.`].filter(Boolean);
  });
  if (!contasR.data.length) avisos.push('Nenhum extrato do banco enviado para esta unidade: por enquanto só o cofre aparece. Envie o OFX em Extratos.');
  if (d.semSaldo) avisos.push('Algum extrato veio sem o saldo da conta; os saldos abaixo não incluem essa conta.');

  const linha = (nome, valor, classe = '') => el('div', { class: `dre-linha dfc-linha ${classe}` + (valor < 0 && classe.includes('subtotal') ? ' dre-negativo' : '') },
    el('span', { class: 'dre-nome' }, nome), el('span', { class: 'dre-valor' }, valor === null ? '—' : brl(valor)));
  const blocoSecao = (s) => {
    const entradas = s.itens.filter((i) => i.valor > 0 && !i.grupo);
    const soltas = s.itens.filter((i) => i.valor < 0 && !i.grupo);
    const grupos = [...new Set(dreR.data.map((c) => c.grupo))].map((g) => ({ g, itens: s.itens.filter((i) => i.grupo === g).sort((a, b) => a.valor - b.valor) })).filter((x) => x.itens.length);
    return el('div', { class: 'dre-bloco' },
      linha(s.nome, s.total, 'dre-grupo'),
      entradas.map((i) => linha(i.nome, i.valor, 'dre-auto')),
      soltas.map((i) => linha(i.nome, i.valor, 'dre-auto')),
      grupos.map(({ g, itens }) => el('details', { class: 'dre-det' },
        el('summary', {}, linha(g, itens.reduce((t, i) => t + i.valor, 0), 'dre-auto dfc-abre')), itens.map((i) => linha(i.nome, i.valor, 'dre-auto dfc-conta')))));
  };
  conteudo.append(el('section', { class: 'dre' },
    cabecalho('DFC', nomeMes(mes).toLowerCase(), 'planilha'),
    el('p', { class: 'section-desc' }, 'O dinheiro que entrou e saiu dos bancos e do cofre, no dia em que mexeu. O DRE conta pela data da nota. '
      + 'O que é pago direto da gaveta do caixa (frees, vales) não aparece aqui.'),
    avisos.map((t) => el('p', { class: 'aviso' }, t)),
    el('div', { class: 'dre-tabela' },
      el('div', { class: 'dre-bloco' }, linha('Saldo no começo do mês', d.inicial, 'dre-grupo'), d.saldos.map((s) => linha(s.nome, s.inicial, 'dre-auto'))),
      d.secoes.map(blocoSecao),
      linha(d.variacao < 0 ? 'Saiu mais do que entrou' : 'Entrou mais do que saiu', d.variacao, 'dre-subtotal'),
      el('div', { class: 'dre-bloco' }, linha(ate ? 'Saldo no fim do mês' : 'Saldo até o último extrato', d.final, 'dre-grupo'), d.saldos.map((s) => linha(s.nome, s.final, 'dre-auto'))))));
}
