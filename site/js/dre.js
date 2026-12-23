// Aba DRE (dono; 15/12/2026; módulo financeiro, etapa 2): DRE do mês da unidade, no formato da planilha do dono.
// Cada linha soma o que o sistema já sabe:
// - Faturamento (produtos, taxa de entrega, acréscimos) e descontos: Saipos (public.dre_faturamento; sem cancelados).
// - Frees (dinheiro e Pix), entregadores e vales: caixas fechados do mês (dre_contas.fonte diz a linha).
// - Gastos do cofre: pela conta do DRE escolhida no lançamento.
// - Valor digitado pelo dono no mês (dre_valores), para o que ainda não tem fonte (impostos, salários...).
// - Contas do banco: linhas do extrato confirmadas na Conciliação (com nota ou sem nota), pelo dia do pagamento (22/12/2026).
//   Estorno (entrada) diminui a conta.
// Meses antigos (dono, 20/12/2026): o seletor "Meses da planilha antiga" mostra o DRE de um mês de antes do sistema,
// lido de dre_historico (planilha "DRE Queijo e Carne", linha por linha, sem divisão de lucro e fundo de reserva).
// A coluna de comparação com o ano anterior saiu a pedido do dono no mesmo dia.
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { cabecalho } from './painel.js';
import { lerValor, totaisDoMes } from './caixa.js';
import { nomeMes } from './meses.js';
import { somarDias } from './rotina-tarefas.js';
import { buscarTudo } from './pagamentos.js';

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
export function montarDre({ contas, fat, caixa, cofre, digitados, banco = [] }) {
  const fontes = { saipos_descontos: Number(fat.desconto || 0), ...caixa };
  const porConta = new Map(contas.map((c) => [c.id, { conta: c, auto: 0, cofre: 0, banco: 0, digitado: null }]));
  for (const c of contas) if (c.fonte) porConta.get(c.id).auto = centavos(fontes[c.fonte] ?? 0);
  for (const l of cofre) { const x = porConta.get(l.conta_id); if (x) x.cofre = centavos(x.cofre + Number(l.valor)); }
  for (const l of banco) { const x = porConta.get(l.dre_conta_id); if (x) x.banco = centavos(x.banco - Number(l.valor)); }
  for (const d of digitados) { const x = porConta.get(d.conta_id); if (x) x.digitado = d; }
  for (const x of porConta.values()) x.total = centavos(x.auto + x.cofre + x.banco + Number(x.digitado?.valor ?? 0));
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

export async function telaDre(conteudo, ctx) {
  const unidade = ctx.unidade.codigo;
  const mes = ctx.mes, fim = fimDoMes(mes);
  const recarregar = () => { conteudo.replaceChildren(); telaDre(conteudo, ctx); };
  const [contasR, fatR, caixasR, cofreR, digR, mesesR, bancoR] = await Promise.all([
    supabase.from('dre_contas').select('id, grupo, nome, ordem, fonte').eq('ativo', true).order('ordem'),
    supabase.rpc('dre_faturamento', { p_unidade: unidade, p_mes: mes }),
    supabase.from('caixa_fechamentos').select('dia, valores').eq('unidade', unidade).eq('status', 'fechado').gte('dia', mes).lte('dia', fim),
    supabase.from('cofre_lancamentos').select('conta_id, valor').eq('unidade', unidade).eq('tipo', 'saida').gte('data', mes).lte('data', fim),
    supabase.from('dre_valores').select('*').eq('unidade', unidade).eq('mes', mes),
    // Meses da planilha antiga: as linhas de faturamento bastam para saber quais meses existem.
    supabase.from('dre_historico').select('mes').eq('unidade', unidade).eq('grupo', 'Faturamento'),
    buscarTudo(() => supabase.from('extrato_lancamentos').select('situacao, dre_conta_id, valor').eq('unidade', unidade).gte('data', mes).lte('data', fim).order('id')),
  ]);
  const erro = [contasR, fatR, caixasR, cofreR, digR, mesesR, bancoR].find((r) => r.error)?.error;
  if (erro) {
    conteudo.append(el('section', {}, el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar o DRE: ' + erro.message)));
    return;
  }
  const fat = fatR.data ?? {};
  const dre = montarDre({ contas: contasR.data, fat, caixa: valoresDoCaixa(caixasR.data), cofre: cofreR.data, digitados: digR.data, banco: bancoR.data.filter((l) => l.situacao === 'sem_nota' || l.situacao === 'nota') });
  const base = dre.faturamento;

  // Linha de uma conta: valor, de onde veio e "Digitar" para o valor do mês.
  const ORIGEM = { saipos_descontos: 'Saipos', caixa_frees_pix: 'caixa', caixa_frees_dinheiro: 'caixa', caixa_entregadores: 'caixa', caixa_vales: 'caixa' };
  const linhaConta = (x) => {
    const origens = [x.auto && ORIGEM[x.conta.fonte], x.cofre && 'cofre', x.banco && 'banco', x.digitado && 'digitado'].filter(Boolean);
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
        (x.auto || x.cofre || x.banco) ? el('p', { class: 'section-desc' }, `Já tem ${brl(x.auto + x.cofre + x.banco)} automático; o valor digitado é somado.`) : null,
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

  const pendentes = bancoR.data.filter((l) => l.situacao === 'pendente').length;
  const repetidas = dre.blocos.flatMap((b) => b.linhas).filter((x) => x.banco && x.digitado).map((x) => x.conta.nome);
  const avisos = [
    Number(fat.sem_detalhe) > 0 && `${fat.sem_detalhe} pedidos do mês ainda estão sendo recarregados da Saipos com o detalhe do faturamento; até lá, eles contam inteiros em "Produtos".`,
    !bancoR.data.length && 'Nenhum extrato do banco neste mês. Envie o OFX em Extratos ou digite o valor nas linhas que faltam (impostos, salários, aluguel...).',
    pendentes > 0 && `${pendentes} ${pendentes === 1 ? 'linha do extrato ainda está pendente' : 'linhas do extrato ainda estão pendentes'} na Conciliação e não ${pendentes === 1 ? 'entrou' : 'entraram'} aqui.`,
    repetidas.length > 0 && `Confira se não está contado duas vezes (banco e valor digitado): ${repetidas.join(', ')}.`,
  ].filter(Boolean);
  const atual = el('div', {},
    el('p', { class: 'section-desc' }, `${Number(fat.pedidos || 0).toLocaleString('pt-BR')} pedidos, sem cancelados. Origem de cada valor: Saipos, caixa (caixas fechados), cofre, banco (extrato conciliado) ou digitado por você.`),
    avisos.map((t) => el('p', { class: 'aviso' }, t)),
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
