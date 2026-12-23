// Financeiro › Notas de compra (dono; 21/12/2026; financeiro, passo 4): notas fiscais de produto (NF-e) emitidas contra o CNPJ
// da unidade, buscadas na Sefaz pelo programa do notebook do dono (scripts/notas-sefaz.ps1), com o certificado A1 instalado lá.
// A Sefaz manda primeiro o resumo (fornecedor, valor, data); depois da "ciência da operação", que o programa registra sozinho,
// chega o arquivo completo com os itens e as duplicatas (vencimentos). Cada nota mostra se já foi paga: a ligação
// com os pagamentos do banco é feita na parte Conciliação; "Paga de outro jeito" marca as que não passaram pelo banco.
import { supabase } from './supabase.js';
import { el } from './util.js';
import { cabecalho } from './painel.js';
import { nomeMes } from './meses.js';
import { carregarPagamentos, notaValida, blocoPagamento, seletorConta } from './pagamentos.js';

const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (v) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const dataBR = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : 'sem data');
const dataCurta = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const proximoMes = (mes01) => { const [a, m] = mes01.split('-').map(Number); return m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, '0')}-01`; };
const COLUNAS = 'chave, cnpj_emitente, emitente, numero, serie, emitida_em, valor, tipo_nf, natureza, situacao, completa, itens, duplicatas, ciencia_em, ciencia_erro, dre_conta_id, dre_fora';

export async function telaCompras(conteudo, ctx) {
  const unidade = ctx.unidade.codigo;
  const nomeUn = ctx.unidade.nome ?? unidade;
  const mes = ctx.mes;
  const recarregar = () => { conteudo.replaceChildren(); telaCompras(conteudo, ctx); };
  const [notasR, consultaR, pag, dreR] = await Promise.all([
    supabase.from('notas_compra').select(COLUNAS).eq('unidade', unidade)
      .gte('emitida_em', `${mes}T00:00:00-03:00`).lt('emitida_em', `${proximoMes(mes)}T00:00:00-03:00`).order('emitida_em'),
    supabase.from('sefaz_consultas').select('*').eq('unidade', unidade),
    carregarPagamentos(unidade),
    supabase.from('dre_contas').select('id, grupo, nome, ordem, fonte').eq('ativo', true).order('ordem'),
  ]);
  const erro = [notasR, consultaR].find((r) => r.error)?.error;
  if (erro) {
    conteudo.append(el('section', {}, el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar as notas de compra: ' + erro.message)));
    return;
  }
  const notas = notasR.data ?? [];
  const consulta = (consultaR.data ?? [])[0];
  // Compras de verdade: autorizadas e emitidas como saída pelo fornecedor (tpNF 1). As de entrada (tpNF 0) costumam ser devolução.
  const compras = notas.filter((n) => n.situacao === 'autorizada' && n.tipo_nf !== '0');
  const total = compras.reduce((s, n) => s + Number(n.valor || 0), 0);
  const contasDre = (dreR.data ?? []).filter((c) => !c.fonte);
  const pagto = new Map(compras.filter((n) => notaValida('compra', n)).map((n) => [n.chave, blocoPagamento({ tipo: 'compra', nota: n, unidade, ...pag, recarregar })]));
  const emAberto = [...pagto.values()].reduce((s, p) => s + p.situacao.aberto, 0);
  const semItens = compras.filter((n) => !n.completa).length;

  const situacaoConsulta = !consulta
    ? (unidade === 'SM'
      ? 'As notas aparecem aqui depois que o programa do notebook rodar pela primeira vez.'
      : 'Esta unidade ainda não está ligada: falta instalar o certificado A1 de São Paulo no notebook.')
    : `Buscadas na Sefaz pelo programa do notebook, uma vez por dia. Última busca: ${new Date(consulta.consultado_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.`;

  const porFornecedor = Object.values(compras.reduce((acc, n) => {
    const k = n.cnpj_emitente || n.emitente;
    acc[k] ??= { nome: n.emitente || 'Fornecedor não identificado', total: 0, qtd: 0 };
    acc[k].total += Number(n.valor || 0); acc[k].qtd++;
    return acc;
  }, {})).sort((a, b) => b.total - a.total);

  const detalhe = (n) => {
    if (!n.completa) {
      return el('p', { class: 'section-desc' }, n.ciencia_erro
        ? `A Sefaz recusou a ciência desta nota (${n.ciencia_erro}); os itens não vão chegar sozinhos.`
        : 'Só o resumo por enquanto: os itens chegam numa das próximas buscas, depois da ciência da operação.');
    }
    return el('div', {},
      el('div', { class: 'cofre-conta' }, [n.natureza, n.serie && `série ${n.serie}`].filter(Boolean).join(' · ')),
      (n.itens ?? []).length > 0 && el('table', { class: 'qb-tabela' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Produto'), el('th', { class: 'num' }, 'Qtd.'), el('th', { class: 'num' }, 'Unitário'), el('th', { class: 'num' }, 'Total'))),
        el('tbody', {}, (n.itens ?? []).map((i) => el('tr', {},
          el('td', {}, i.descricao || '—'),
          el('td', { class: 'num' }, `${num(i.quantidade)} ${i.unidade || ''}`.trim()),
          el('td', { class: 'num' }, brl(i.valor_unitario)),
          el('td', { class: 'num' }, brl(i.valor)))))),
      (n.duplicatas ?? []).length > 0 && el('p', { class: 'section-desc' },
        'Vencimentos: ' + n.duplicatas.map((d) => `${dataCurta(d.vencimento)} ${brl(d.valor)}`).join(' · ')));
  };

  const etiqueta = (n) => (n.situacao === 'cancelada' ? 'Cancelada'
    : n.situacao === 'denegada' ? 'Denegada'
      : n.tipo_nf === '0' ? 'Devolução (nota de entrada do fornecedor): desconta no DRE'
        : !n.completa ? 'Só o resumo' : '');

  const linha = (n) => el('li', { class: 'cofre-pendente' + (n.situacao !== 'autorizada' ? ' nc-cancelada' : '') },
    el('details', {},
      el('summary', { class: 'nt-linha' },
        el('div', {},
          el('strong', {}, n.emitente || 'Fornecedor não identificado'), ` · ${n.numero ? `nº ${n.numero} · ` : ''}${dataBR(n.emitida_em)}`,
          etiqueta(n) && el('div', { class: 'cofre-conta' }, etiqueta(n)),
          pagto.has(n.chave) && el('div', {}, pagto.get(n.chave).etiqueta)),
        el('strong', { class: 'nt-valor' }, brl(n.valor))),
      detalhe(n), el('div', { class: 'cofre-acoes' },
        n.situacao === 'autorizada' && seletorConta({ tipo: 'compra', nota: n, unidade, contas: contasDre, recarregar }), pagto.get(n.chave)?.acoes)));

  conteudo.append(el('div', { class: 'cofre' },
    el('section', { class: 'cofre-saldo' },
      cabecalho('Notas de compra', nomeMes(mes).toLowerCase(), 'planilha'),
      el('div', { class: 'cofre-numeros' },
        el('div', {}, el('div', { class: 'stat-label' }, `Compras de ${nomeUn} no mês`), el('div', { class: 'stat-value' }, brl(total))),
        el('div', {}, el('div', { class: 'stat-label' }, 'Notas'), el('div', { class: 'stat-value' }, String(compras.length))),
        el('div', {}, el('div', { class: 'stat-label' }, 'Em aberto'), el('div', { class: 'stat-value' }, pag.inicioExtrato ? brl(emAberto) : '—')),
        el('div', {}, el('div', { class: 'stat-label' }, 'Esperando os itens'), el('div', { class: 'stat-value' }, String(semItens)))),
      el('p', { class: 'section-desc' }, situacaoConsulta),
      consulta?.erro && el('p', { class: 'aviso aviso-erro' },
        `A última busca deu erro (${new Date(consulta.erro_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}): ${consulta.erro}`)),
    porFornecedor.length > 0 && el('section', { class: 'qb' },
      el('h3', { class: 'section-title' }, 'Por fornecedor'),
      el('ul', { class: 'qb-lista' }, porFornecedor.map((f) => el('li', { class: 'nt-linha' },
        el('span', {}, `${f.nome} (${f.qtd})`), el('strong', { class: 'nt-valor' }, brl(f.total)))))),
    el('section', { class: 'qb' },
      el('h3', { class: 'section-title' }, `Notas de ${nomeMes(mes).toLowerCase()} · ${nomeUn} (${notas.length})`),
      el('p', { class: 'section-desc' }, 'Toque numa nota para ver os itens, os vencimentos, a conta do DRE e marcar se foi paga de outro jeito.'),
      notas.length ? el('ul', { class: 'qb-lista' }, notas.map(linha)) : el('p', { class: 'rt-vazio' }, 'Nenhuma nota de compra desta unidade neste mês.')),
  ));
}
