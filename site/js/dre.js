// Aba DRE (dono; 15/12/2026; módulo financeiro, etapa 2): DRE do mês da unidade, no formato da planilha do dono.
// Cada linha soma o que o sistema já sabe:
// - Faturamento (produtos, taxa de entrega, acréscimos) e descontos: Saipos (public.dre_faturamento; sem cancelados).
// - Frees (dinheiro e Pix), entregadores e vales: caixas fechados do mês (dre_contas.fonte diz a linha).
// - Notas de compra e de serviço: pela DATA DA NOTA (ou no mês em que a mercadoria chegou, dre_mes), pagas ou não (dono, 22/12/2026, como na planilha antiga), na conta do
//   fornecedor; devolução desconta. O dinheiro pelo dia do pagamento fica no DFC (dfc.js).
// - Gastos do cofre: pela conta do DRE escolhida no lançamento, menos os que pagaram uma nota (já contada).
// - Valor digitado pelo dono no mês (dre_valores), para o que ainda não tem fonte (impostos, salários...).
// - Banco: pagamentos sem nota pelo mês de referência, e os juros e descontos dos pagamentos de notas (lancamentos-dre.js).
// - Balanço de estoque: estoque do começo − do fim do mês, das quinzenas do CMV. Consumo da equipe: valor fixo por mês
//   (parametros, dre_lanches_equipe) que sai dos custos e entra em Lanches Equipe (22/12/2026, como na planilha).
// Meses antigos (dono, 20/12/2026): o seletor "Meses da planilha antiga" mostra o DRE de um mês de antes do sistema,
// lido de dre_historico (planilha "DRE Queijo e Carne", linha por linha, sem divisão de lucro e fundo de reserva).
// A coluna de comparação com o ano anterior saiu a pedido do dono no mesmo dia.
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { cabecalho } from './painel.js';
import { lerValor, totaisDoMes } from './caixa.js';
import { nomeMes } from './meses.js';
import { somarDias } from './rotina-tarefas.js';
import { buscarTudo, carregarPagamentos } from './pagamentos.js';
import { lancamentosDre, cofreRepetido, sugerirConta, valorNoDre, mesNoDre, somarMes, balancoEstoque } from './lancamentos-dre.js';

const brl = (v) => (v < 0 ? '−' : '') + 'R$ ' + Math.abs(Number(v || 0)).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const centavos = (v) => Math.round(Number(v || 0) * 100) / 100;
const pct = (v, base) => (base ? (v / base * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%' : '—');
const curtoMes = (iso) => nomeMes(iso).slice(0, 3).toLowerCase() + '/' + iso.slice(0, 4);
const fimDoMes = (mes01) => somarDias(somarDias(mes01, 32).slice(0, 7) + '-01', -1);

// Ordem dos blocos, como na planilha. Os subtotais vêm depois do bloco indicado.
const BLOCOS = [
  ['Impostos e deduções'], ['Custos com Vendas', 'Margem bruta'], ['Custos Variáveis', 'Margem de contribuição'],
  ['Gastos Fixos'], ['Despesas com Pessoas'], ['Marketing'], ['Despesas Financeiras', 'Lucro operacional'],
  ['Despesas Não Operacionais', 'Lucro líquido'], ['Distribuição', 'Disponível para retirada'],
];

// Frees: depois de 15/12/2026 o caixa separa dinheiro e Pix; antes, só o total (os pagos com o caixa são as retiradas tipo free).
export function valoresDoCaixa(fechados) {
  const t = totaisDoMes(fechados);
  let dinheiro = 0, pix = 0;
  for (const x of fechados) {
    const v = x.valores ?? {};
    const retFree = (v.retiradas_lista ?? []).filter((r) => r.tipo === 'free').reduce((s, r) => s + Number(r.valor || 0), 0);
    if (v.frees_dinheiro != null || v.frees_pix != null) { dinheiro += Number(v.frees_dinheiro ?? 0); pix += Number(v.frees_pix ?? 0); }
    else { dinheiro += retFree; pix += Math.max(Number(v.frees ?? 0) - retFree, 0); }
  }
  return { caixa_frees_dinheiro: centavos(dinheiro), caixa_frees_pix: centavos(pix), caixa_entregadores: t.entregadores, caixa_vales: t.vale };
}

// Monta as linhas do DRE (função pura, usada no teste).
export function montarDre({ contas, fat, caixa, digitados, lancamentos }) {
  const fontes = { saipos_descontos: Number(fat.desconto || 0), ...caixa };
  const porConta = new Map(contas.map((c) => [c.id, { conta: c, auto: 0, notas: 0, cofre: 0, banco: 0, digitado: null }]));
  for (const c of contas) if (c.fonte) porConta.get(c.id).auto = centavos(fontes[c.fonte] ?? 0);
  for (const l of lancamentos) { const x = porConta.get(l.conta_id); if (x) x[l.origem] = centavos(x[l.origem] + l.valor); }
  for (const d of digitados) { const x = porConta.get(d.conta_id); if (x) x.digitado = d; }
  for (const x of porConta.values()) x.total = centavos(x.auto + x.notas + x.cofre + x.banco + Number(x.digitado?.valor ?? 0));
  const faturamento = centavos(Number(fat.itens || 0) + Number(fat.entrega || 0) + Number(fat.acrescimo || 0));
  const grupos = new Map();
  for (const x of porConta.values()) {
    if (!grupos.has(x.conta.grupo)) grupos.set(x.conta.grupo, []);
    grupos.get(x.conta.grupo).push(x);
  }
  const somaGrupo = (g) => centavos((grupos.get(g) ?? []).reduce((s, x) => s + x.total, 0));
  let resultado = faturamento;
  const blocos = BLOCOS.map(([grupo, subtotal]) => {
    const total = somaGrupo(grupo);
    resultado = centavos(resultado - total);
    return { grupo, total, linhas: grupos.get(grupo) ?? [], subtotal: subtotal && { nome: subtotal, valor: resultado } };
  });
  return { faturamento, blocos, lucroLiquido: blocos.find((b) => b.grupo === 'Despesas Não Operacionais')?.subtotal.valor ?? resultado };
}

// DRE de um mês da planilha antiga, já com os grupos na ordem e os subtotais (função pura, usada no teste).
export function montarHistorico(linhas) {
  if (!linhas?.length) return null;
  const porGrupo = new Map();
  for (const l of [...linhas].sort((a, b) => a.ordem - b.ordem)) {
    const g = porGrupo.get(l.grupo) ?? { total: 0, linhas: [] };
    g.total = centavos(g.total + Number(l.valor));
    g.linhas.push({ nome: l.linha, valor: Number(l.valor) });
    porGrupo.set(l.grupo, g);
  }
  const vazio = { total: 0, linhas: [] };
  const faturamento = (porGrupo.get('Faturamento') ?? vazio);
  let resultado = faturamento.total;
  const blocos = [];
  for (const [grupo, subtotal] of BLOCOS) {
    if (grupo === 'Despesas Não Operacionais' && porGrupo.has('Receitas Não Operacionais')) {
      const rec = porGrupo.get('Receitas Não Operacionais');
      resultado = centavos(resultado + rec.total);
      blocos.push({ grupo: 'Receitas Não Operacionais', sinal: '+', ...rec });
    }
    const g = porGrupo.get(grupo) ?? vazio;
    resultado = centavos(resultado - g.total);
    if (!porGrupo.has(grupo) && !subtotal) continue;
    blocos.push({ grupo, sinal: '−', ...g, subtotal: subtotal && { nome: subtotal, valor: resultado } });
  }
  return { faturamento, blocos };
}

// Tela de um mês antigo: só leitura.
async function telaHistorico(caixa, unidade, mes) {
  const { data, error } = await supabase.from('dre_historico').select('grupo, linha, ordem, valor').eq('unidade', unidade).eq('mes', mes);
  if (error) return caixa.append(el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar o mês antigo: ' + error.message));
  const h = montarHistorico(data);
  if (!h) return caixa.append(el('p', { class: 'section-desc' }, 'Sem valores na planilha para este mês.'));
  const base = h.faturamento.total;
  const linha = (nome, valor, classe = '') => el('div', { class: 'dre-linha ' + classe + (valor ? '' : ' dre-vazia') },
    el('span', { class: 'dre-nome' }, nome), el('span', { class: 'dre-valor' }, valor ? brl(valor) : '—'),
    el('span', { class: 'dre-pct' }, valor ? pct(valor, base) : ''), el('span'));
  caixa.append(
    el('p', { class: 'section-desc' }, `${nomeMes(mes)}, da planilha antiga do DRE (sem divisão de lucro e fundo de reserva). Só leitura.`),
    el('div', { class: 'dre-tabela' },
      el('div', { class: 'dre-bloco' }, linha('(+) Faturamento', base, 'dre-grupo'), h.faturamento.linhas.map((l) => linha(l.nome, l.valor, 'dre-auto'))),
      h.blocos.map((b) => el('div', { class: 'dre-bloco' },
        el('details', { class: 'dre-det', open: b.total > 0 },
          el('summary', {}, linha(`(${b.sinal}) ${b.grupo}`, b.total, 'dre-grupo')),
          b.linhas.map((l) => linha(l.nome, l.valor))),
        b.subtotal && linha(`(=) ${b.subtotal.nome}`, b.subtotal.valor, 'dre-subtotal' + (b.subtotal.valor < 0 ? ' dre-negativo' : ''))))));
}

const COMPRA = 'chave, cnpj_emitente, emitente, emitida_em, valor, tipo_nf, situacao, dre_conta_id, dre_fora, dre_mes';
const SERVICO = 'id, cnpj_prestador, prestador, emitida_em, valor, situacao, dre_conta_id, dre_fora';
const LINHA = 'id, data, valor, situacao, dre_conta_id, motivo, competencia, juros';

// Fornecedores com notas sem conta do DRE: escolhe uma vez e vale para as próximas notas deles.
function blocoFornecedores({ semConta, contas, unidade, recarregar }) {
  const porForn = new Map();
  for (const x of semConta) {
    const k = x.cnpj || `sem-cnpj|${x.nome}`;
    const f = porForn.get(k) ?? { cnpj: x.cnpj, nome: x.nome || 'Fornecedor não identificado', total: 0, notas: [] };
    f.total = centavos(f.total + valorNoDre(x.tipo, x.n)); f.notas.push(x);
    porForn.set(k, f);
  }
  const lista = [...porForn.values()].sort((a, b) => Math.abs(b.total) - Math.abs(a.total)).map((f) => {
    const sugestao = sugerirConta(f.nome, contas);
    const sel = el('select', { class: 'form-input', 'aria-label': `Conta do DRE de ${f.nome}` }, el('option', { value: '' }, 'Conta do DRE'),
      ...[...new Set(contas.map((c) => c.grupo))].map((g) => el('optgroup', { label: g }, contas.filter((c) => c.grupo === g).map((c) => el('option', { value: String(c.id) }, c.nome)))),
      el('option', { value: 'fora' }, 'Não entra no DRE'));
    if (sugestao) sel.value = String(sugestao);
    return { f, sel, sugestao };
  });
  const botao = el('button', { type: 'button', class: 'btn-primary' }, 'Salvar as contas escolhidas');
  botao.addEventListener('click', async () => {
    const escolhidos = lista.filter((x) => x.sel.value);
    if (!escolhidos.length) return avisar('Escolha a conta de pelo menos um fornecedor.', 'erro');
    botao.disabled = true;
    try {
      for (const { f, sel } of escolhidos) {
        const fora = sel.value === 'fora', conta = fora ? null : Number(sel.value);
        const r = f.cnpj
          ? await supabase.rpc('definir_conta_fornecedor', { p_unidade: unidade, p_cnpj: f.cnpj, p_conta: conta, p_fora: fora })
          : await supabase.from('notas_servico').update({ dre_conta_id: conta, dre_fora: fora }).in('id', f.notas.filter((x) => x.tipo === 'servico').map((x) => x.n.id));
        if (r.error) throw new Error(`${f.nome}: ${r.error.message}`);
      }
      avisar(`Conta salva para ${escolhidos.length} ${escolhidos.length === 1 ? 'fornecedor' : 'fornecedores'}.`);
      recarregar();
    } catch (e) { botao.disabled = false; avisar('Não foi possível salvar: ' + e.message, 'erro'); }
  });
  return el('details', { class: 'dre-forn', open: true },
    el('summary', {}, `Fornecedores sem conta do DRE (${lista.length})`),
    el('p', { class: 'section-desc' }, 'As notas entram no DRE pela conta do fornecedor. Escolha uma vez: vale para todas as notas dele e para as próximas. '
      + 'As que já vêm preenchidas são sugestões pelo nome; confira antes de salvar. Pode salvar aos poucos.'),
    el('ul', { class: 'qb-lista dre-forn-lista' }, lista.map(({ f, sel, sugestao }) => el('li', {},
      el('div', {}, el('strong', {}, f.nome), el('div', { class: 'cofre-conta' }, `${f.notas.length} ${f.notas.length === 1 ? 'nota' : 'notas'} · ${brl(f.total)}${sugestao ? ' · sugestão pelo nome' : ''}`)), sel))),
    botao);
}

export async function telaDre(conteudo, ctx) {
  const unidade = ctx.unidade.codigo;
  const mes = ctx.mes, fim = fimDoMes(mes);
  const recarregar = () => { conteudo.replaceChildren(); telaDre(conteudo, ctx); };
  const [contasR, fatR, caixasR, cofreR, digR, mesesR, comprasR, servicosR, refR, diaR, semCompraR, semServicoR, pag, cmvR, parR] = await Promise.all([
    supabase.from('dre_contas').select('id, grupo, nome, ordem, fonte').eq('ativo', true).order('ordem'),
    supabase.rpc('dre_faturamento', { p_unidade: unidade, p_mes: mes }),
    supabase.from('caixa_fechamentos').select('dia, valores').eq('unidade', unidade).eq('status', 'fechado').gte('dia', mes).lte('dia', fim),
    supabase.from('cofre_lancamentos').select('id, data, descricao, conta_id, valor').eq('unidade', unidade).eq('tipo', 'saida').gte('data', mes).lte('data', fim),
    supabase.from('dre_valores').select('*').eq('unidade', unidade).eq('mes', mes),
    // Meses da planilha antiga: as linhas de faturamento bastam para saber quais meses existem.
    supabase.from('dre_historico').select('mes').eq('unidade', unidade).eq('grupo', 'Faturamento'),
    // Desde o mês anterior: as notas do fim dele podem contar neste.
    buscarTudo(() => supabase.from('notas_compra').select(COMPRA).eq('unidade', unidade)
      .gte('emitida_em', `${somarMes(mes, -1)}T00:00:00-03:00`).lt('emitida_em', `${somarDias(fim, 1)}T00:00:00-03:00`).order('chave')),
    buscarTudo(() => supabase.from('notas_servico').select(SERVICO).eq('unidade', unidade).gte('emitida_em', mes).lte('emitida_em', fim).order('id')),
    buscarTudo(() => supabase.from('extrato_lancamentos').select(LINHA).eq('unidade', unidade).eq('competencia', mes).order('id')),
    buscarTudo(() => supabase.from('extrato_lancamentos').select(LINHA).eq('unidade', unidade).gte('data', mes).lte('data', fim).order('id')),
    buscarTudo(() => supabase.from('notas_compra').select(COMPRA).eq('unidade', unidade).is('dre_conta_id', null).eq('dre_fora', false).order('chave')),
    buscarTudo(() => supabase.from('notas_servico').select(SERVICO).eq('unidade', unidade).is('dre_conta_id', null).eq('dre_fora', false).order('id')),
    carregarPagamentos(unidade),
    supabase.from('cmv_quinzena').select('inicio, estoque_inicial, estoque_final').eq('unidade', unidade).gte('inicio', somarMes(mes, -1)).lte('inicio', somarMes(mes, 1)),
    supabase.from('parametros').select('chave, valor, vale_a_partir_de').eq('unidade', unidade).eq('chave', 'dre_lanches_equipe').lte('vale_a_partir_de', mes),
  ]);
  const erro = [contasR, fatR, caixasR, cofreR, digR, mesesR, comprasR, servicosR, refR, diaR, semCompraR, semServicoR, pag, cmvR, parR].find((r) => r.error)?.error;
  if (erro) {
    conteudo.append(el('section', {}, el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar o DRE: ' + erro.message)));
    return;
  }
  const fat = fatR.data ?? {};
  const linhas = [...new Map([...refR.data, ...diaR.data].map((l) => [l.id, l])).values()];
  const compras = comprasR.data.filter((n) => mesNoDre(n) === mes);
  const lancamentos = lancamentosDre({ mes, fim, contas: contasR.data, compras, servicos: servicosR.data, linhas, pagamentos: pag.pagamentos, cofre: cofreR.data });
  const estoque = balancoEstoque(cmvR.data, mes);
  const lanches = Number(parR.data.filter((p) => p.chave === 'dre_lanches_equipe').sort((a, b) => (a.vale_a_partir_de < b.vale_a_partir_de ? 1 : -1))[0]?.valor ?? 0);
  const automaticos = { ...valoresDoCaixa(caixasR.data), balanco_estoque: estoque.valor ?? 0, consumo_equipe_menos: -lanches, consumo_equipe: lanches };
  const dre = montarDre({ contas: contasR.data, fat, caixa: automaticos, digitados: digR.data, lancamentos });
  const base = dre.faturamento;

  // Linha de uma conta: valor, de onde veio e "Digitar" para o valor do mês.
  const ORIGEM = { saipos_descontos: 'Saipos', caixa_frees_pix: 'caixa', caixa_frees_dinheiro: 'caixa', caixa_entregadores: 'caixa', caixa_vales: 'caixa', balanco_estoque: 'estoque', consumo_equipe_menos: 'valor fixo', consumo_equipe: 'valor fixo' };
  const linhaConta = (x) => {
    const origens = [x.auto && ORIGEM[x.conta.fonte], x.notas && 'notas', x.cofre && 'cofre', x.banco && 'banco', x.digitado && 'digitado'].filter(Boolean);
    const editar = el('button', { type: 'button', class: 'btn-link dre-digitar', 'aria-label': `Digitar o valor de ${x.conta.nome}` }, x.digitado ? 'Alterar' : 'Digitar');
    const linha = el('div', { class: 'dre-linha' + (x.total ? '' : ' dre-vazia') },
      el('span', { class: 'dre-nome' }, x.conta.nome, origens.length > 0 && el('span', { class: 'dre-origem' }, origens.join(' + '))),
      el('span', { class: 'dre-valor' }, x.total ? brl(x.total) : '—'),
      el('span', { class: 'dre-pct' }, x.total ? pct(x.total, base) : ''),
      editar);
    editar.addEventListener('click', () => {
      if (linha.querySelector('.dre-form')) return;
      const valor = el('input', { class: 'form-input cx-input', type: 'text', inputMode: 'decimal', autocomplete: 'off', placeholder: '0,00',
        value: x.digitado ? Number(x.digitado.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '', 'aria-label': `Valor de ${x.conta.nome}` });
      const obs = el('input', { class: 'form-input', type: 'text', maxLength: 300, placeholder: 'Observação (opcional)', value: x.digitado?.observacao ?? '', 'aria-label': 'Observação' });
      const salvar = el('button', { type: 'submit', class: 'btn-primary' }, 'Salvar');
      const form = el('form', { class: 'dre-form' },
        (x.auto || x.notas || x.cofre || x.banco) ? el('p', { class: 'section-desc' }, `Já tem ${brl(x.auto + x.notas + x.cofre + x.banco)} automático; o valor digitado é somado.`) : null,
        valor, obs, salvar,
        x.digitado && el('button', {
          type: 'button', class: 'btn-link', onclick: async () => {
            const { error } = await supabase.from('dre_valores').delete().eq('unidade', unidade).eq('mes', mes).eq('conta_id', x.conta.id);
            if (error) return avisar('Não foi possível apagar: ' + error.message, 'erro');
            recarregar();
          },
        }, 'Apagar o valor digitado'),
        el('button', { type: 'button', class: 'btn-link', onclick: () => form.remove() }, 'Cancelar'));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const v = lerValor(valor.value);
        if (v === null || Number.isNaN(v)) { valor.focus(); return avisar('Digite o valor.', 'erro'); }
        salvar.disabled = true;
        const { error } = await supabase.from('dre_valores').upsert({ unidade, mes, conta_id: x.conta.id, valor: centavos(v), observacao: obs.value.trim() || null });
        if (error) { salvar.disabled = false; return avisar('Não foi possível salvar: ' + error.message, 'erro'); }
        avisar('Valor salvo.');
        recarregar();
      });
      linha.append(form);
      valor.focus();
    });
    return linha;
  };
  const linhaTotal = (nome, valor, classe) => el('div', { class: `dre-linha ${classe}` },
    el('span', { class: 'dre-nome' }, nome), el('span', { class: 'dre-valor' }, brl(valor)), el('span', { class: 'dre-pct' }, pct(valor, base)),
    el('span'));
  const faturamento = el('div', { class: 'dre-bloco' },
    linhaTotal('(+) Faturamento', dre.faturamento, 'dre-grupo'),
    linhaTotal('Produtos', Number(fat.itens || 0), 'dre-auto'),
    linhaTotal('Taxa de entrega', Number(fat.entrega || 0), 'dre-auto'),
    linhaTotal('Acréscimos', Number(fat.acrescimo || 0), 'dre-auto'));
  const blocos = dre.blocos.map((b) => el('div', { class: 'dre-bloco' },
    el('details', { class: 'dre-det', open: b.total > 0 },
      el('summary', {}, linhaTotal(`(−) ${b.grupo}`, b.total, 'dre-grupo')),
      b.linhas.map(linhaConta)),
    b.subtotal && linhaTotal(`(=) ${b.subtotal.nome}`, b.subtotal.valor, 'dre-subtotal' + (b.subtotal.valor < 0 ? ' dre-negativo' : ''))));

  const pendentes = diaR.data.filter((l) => l.situacao === 'pendente').length;
  const repetidas = dre.blocos.flatMap((b) => b.linhas).filter((x) => (x.banco || x.notas) && x.digitado).map((x) => x.conta.nome);
  const cofreDobro = cofreRepetido({ compras, servicos: servicosR.data, cofre: cofreR.data, pagamentos: pag.pagamentos });
  const semConta = [...semCompraR.data.filter((n) => n.situacao === 'autorizada').map((n) => ({ tipo: 'compra', cnpj: n.cnpj_emitente, nome: n.emitente, n })),
    ...semServicoR.data.filter((n) => n.situacao === 'ok').map((n) => ({ tipo: 'servico', cnpj: n.cnpj_prestador, nome: n.prestador, n }))].filter((x) => !x.n.dre_conta_id && !x.n.dre_fora && Number(x.n.valor) > 0);
  const doMes = new Set([...compras.map((n) => n.chave), ...servicosR.data.map((n) => n.id)]);
  const semContaMes = centavos(semConta.filter((x) => doMes.has(x.n.chave ?? x.n.id)).reduce((s, x) => s + valorNoDre(x.tipo, x.n), 0));
  const avisos = [
    Number(fat.sem_detalhe) > 0 && `${fat.sem_detalhe} pedidos do mês ainda estão sendo recarregados da Saipos com o detalhe do faturamento; até lá, eles contam inteiros em "Produtos".`,
    estoque.valor === null && fim < new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
      && `Sem o balanço de estoque: falta o estoque do ${[estoque.inicial === null && 'começo', estoque.final === null && 'fim'].filter(Boolean).join(' e do ')} do mês, que se lança com o CMV da quinzena (Rotina).`,
    !diaR.data.length && 'Nenhum extrato do banco neste mês. Envie o OFX em Extratos ou digite o valor nas linhas que faltam (impostos, salários, aluguel...).',
    pendentes > 0 && `${pendentes} ${pendentes === 1 ? 'linha do extrato ainda está pendente' : 'linhas do extrato ainda estão pendentes'} na Conciliação e não ${pendentes === 1 ? 'entrou' : 'entraram'} aqui.`,
    repetidas.length > 0 && `Confira se não está contado duas vezes (notas ou banco, e também digitado): ${repetidas.join(', ')}.`,
    cofreDobro.length > 0 && `Pode estar contado duas vezes (gasto do cofre e nota do mesmo valor): ${cofreDobro.map((x) => `${x.gasto.descricao} e ${x.nota.nome}, ${brl(x.gasto.valor)}`).join('; ')}. Se for a mesma compra, abra a nota e escolha o gasto do cofre em "Paga de outro jeito?".`,
    semContaMes > 0 && `Faltam ${brl(semContaMes)} em notas deste mês sem conta do DRE: escolha a conta dos fornecedores abaixo.`,
  ].filter(Boolean);
  const atual = el('div', {},
    el('p', { class: 'section-desc' }, `${Number(fat.pedidos || 0).toLocaleString('pt-BR')} pedidos, sem cancelados. Origem de cada valor: Saipos, caixa (caixas fechados), notas (pela data da nota, ou no mês em que a mercadoria chegou), cofre, banco (pagamentos sem nota) ou digitado por você. Para ver o dinheiro pelo dia do pagamento, use o DFC.`),
    avisos.map((t) => el('p', { class: 'aviso' }, t)),
    semConta.length > 0 && blocoFornecedores({ semConta, contas: contasR.data.filter((c) => !c.fonte), unidade, recarregar }),
    el('div', { class: 'dre-tabela' }, faturamento, blocos));

  // Seletor dos meses de antes do sistema (planilha antiga), do mais novo para o mais antigo.
  const meses = [...new Set((mesesR.data ?? []).map((r) => r.mes))].sort().reverse();
  const antigo = el('div', {});
  const subtitulo = el('span', {}, nomeMes(mes).toLowerCase());
  const seletor = meses.length > 0 && el('label', { class: 'form-label dre-antigos' }, 'Meses da planilha antiga',
    el('select', {
      class: 'form-input',
      onchange: (e) => {
        const m = e.target.value;
        antigo.replaceChildren();
        atual.hidden = Boolean(m);
        subtitulo.textContent = m ? curtoMes(m) + ' (planilha)' : nomeMes(mes).toLowerCase();
        if (m) telaHistorico(antigo, unidade, m);
      },
    },
    el('option', { value: '' }, `${nomeMes(mes)} (mês escolhido no topo)`),
    meses.map((m) => el('option', { value: m }, nomeMes(m)))));
  conteudo.append(el('section', { class: 'dre' },
    cabecalho('DRE', subtitulo, 'planilha'),
    seletor, atual, antigo));
}
