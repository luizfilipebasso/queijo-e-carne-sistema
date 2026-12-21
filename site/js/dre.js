// Aba DRE (dono; 15/12/2026; módulo financeiro, etapa 2): DRE do mês da unidade, no formato da planilha do dono.
// Cada linha soma o que o sistema já sabe:
// - Faturamento (produtos, taxa de entrega, acréscimos) e descontos: Saipos (public.dre_faturamento; sem cancelados).
// - Frees (dinheiro e Pix), entregadores e vales: caixas fechados do mês (dre_contas.fonte diz a linha).
// - Gastos do cofre: pela conta do DRE escolhida no lançamento.
// - Valor digitado pelo dono no mês (dre_valores), para o que ainda não tem fonte (impostos, salários...).
// As contas bancárias entram depois, com os extratos OFX.
// Coluna do mesmo mês do ano anterior (dono, 20/12/2026): vem de dre_historico (planilha antiga, linha por linha).
// As linhas casam pelo nome dentro do grupo; as que só existiam no ano anterior aparecem com "—" no mês atual.
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { cabecalho } from './painel.js';
import { lerValor, totaisDoMes } from './caixa.js';
import { nomeMes } from './meses.js';
import { somarDias } from './rotina-tarefas.js';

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
export function montarDre({ contas, fat, caixa, cofre, digitados }) {
  const fontes = { saipos_descontos: Number(fat.desconto || 0), ...caixa };
  const porConta = new Map(contas.map((c) => [c.id, { conta: c, auto: 0, cofre: 0, digitado: null }]));
  for (const c of contas) if (c.fonte) porConta.get(c.id).auto = centavos(fontes[c.fonte] ?? 0);
  for (const l of cofre) { const x = porConta.get(l.conta_id); if (x) x.cofre = centavos(x.cofre + Number(l.valor)); }
  for (const d of digitados) { const x = porConta.get(d.conta_id); if (x) x.digitado = d; }
  for (const x of porConta.values()) x.total = centavos(x.auto + x.cofre + Number(x.digitado?.valor ?? 0));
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

// Nome para casar linhas da planilha antiga com as contas de hoje (sem maiúsculas, acentos e espaços sobrando).
const chave = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const FAT_ANTERIOR = { itens: ['faturamento com produtos'], entrega: ['faturamento com servico de tele entrega'], acrescimo: ['acrescimos', 'faturamento outros'] };

// Valores do mesmo mês do ano anterior, por grupo e por linha (função pura, usada no teste).
export function montarAnterior(linhas, contas) {
  if (!linhas?.length) return null;
  const porGrupo = new Map(), porLinha = new Map();
  for (const l of linhas) {
    const v = Number(l.valor);
    porGrupo.set(l.grupo, centavos((porGrupo.get(l.grupo) ?? 0) + v));
    const k = l.grupo + '|' + chave(l.linha);
    porLinha.set(k, { ...l, valor: centavos((porLinha.get(k)?.valor ?? 0) + v) });
  }
  const g = (nome) => porGrupo.get(nome) ?? 0;
  const fat = (campo) => centavos(FAT_ANTERIOR[campo].reduce((s, n) => s + (porLinha.get('Faturamento|' + n)?.valor ?? 0), 0));
  const faturamento = g('Faturamento');
  let resultado = faturamento;
  const subtotais = {};
  for (const [grupo, subtotal] of BLOCOS) {
    resultado = centavos(resultado - g(grupo));
    if (grupo === 'Despesas Não Operacionais') resultado = centavos(resultado + g('Receitas Não Operacionais'));
    if (subtotal) subtotais[subtotal] = resultado;
  }
  const usadas = new Set();
  const conta = (c) => { const k = c.grupo + '|' + chave(c.nome); usadas.add(k); return porLinha.get(k)?.valor ?? null; };
  for (const c of contas) conta(c);
  for (const k of Object.keys(FAT_ANTERIOR)) FAT_ANTERIOR[k].forEach((n) => usadas.add('Faturamento|' + n));
  const sobras = [...porLinha.entries()].filter(([k]) => !usadas.has(k)).map(([, l]) => l).sort((a, b) => a.ordem - b.ordem);
  return { faturamento, fat, grupo: g, conta, subtotais, sobras };
}

export async function telaDre(conteudo, ctx) {
  const unidade = ctx.unidade.codigo;
  const mes = ctx.mes, fim = fimDoMes(mes);
  const recarregar = () => { conteudo.replaceChildren(); telaDre(conteudo, ctx); };
  const mesAnterior = (Number(mes.slice(0, 4)) - 1) + mes.slice(4);
  const [contasR, fatR, caixasR, cofreR, digR, antR] = await Promise.all([
    supabase.from('dre_contas').select('id, grupo, nome, ordem, fonte').eq('ativo', true).order('ordem'),
    supabase.rpc('dre_faturamento', { p_unidade: unidade, p_mes: mes }),
    supabase.from('caixa_fechamentos').select('dia, valores').eq('unidade', unidade).eq('status', 'fechado').gte('dia', mes).lte('dia', fim),
    supabase.from('cofre_lancamentos').select('conta_id, valor').eq('unidade', unidade).eq('tipo', 'saida').gte('data', mes).lte('data', fim),
    supabase.from('dre_valores').select('*').eq('unidade', unidade).eq('mes', mes),
    supabase.from('dre_historico').select('grupo, linha, ordem, valor').eq('unidade', unidade).eq('mes', mesAnterior),
  ]);
  const erro = [contasR, fatR, caixasR, cofreR, digR, antR].find((r) => r.error)?.error;
  if (erro) {
    conteudo.append(el('section', {}, el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar o DRE: ' + erro.message)));
    return;
  }
  const fat = fatR.data ?? {};
  const dre = montarDre({ contas: contasR.data, fat, caixa: valoresDoCaixa(caixasR.data), cofre: cofreR.data, digitados: digR.data });
  const base = dre.faturamento;
  const ant = montarAnterior(antR.data, contasR.data);
  const rotuloAnt = curtoMes(mesAnterior);
  const colAnt = (v) => ant ? el('span', { class: 'dre-ant' + (v < 0 ? ' dre-ant-neg' : '') }, v == null ? '—' : brl(v)) : null;

  // Linha de uma conta: valor, de onde veio e "Digitar" para o valor do mês.
  const ORIGEM = { saipos_descontos: 'Saipos', caixa_frees_pix: 'caixa', caixa_frees_dinheiro: 'caixa', caixa_entregadores: 'caixa', caixa_vales: 'caixa' };
  const linhaConta = (x) => {
    const origens = [x.auto && ORIGEM[x.conta.fonte], x.cofre && 'cofre', x.digitado && 'digitado'].filter(Boolean);
    const editar = el('button', { type: 'button', class: 'btn-link dre-digitar', 'aria-label': `Digitar o valor de ${x.conta.nome}` }, x.digitado ? 'Alterar' : 'Digitar');
    const linha = el('div', { class: 'dre-linha' + (x.total ? '' : ' dre-vazia') },
      el('span', { class: 'dre-nome' }, x.conta.nome, origens.length > 0 && el('span', { class: 'dre-origem' }, origens.join(' + '))),
      el('span', { class: 'dre-valor' }, x.total ? brl(x.total) : '—'),
      el('span', { class: 'dre-pct' }, x.total ? pct(x.total, base) : ''),
      colAnt(ant?.conta(x.conta)),
      editar);
    editar.addEventListener('click', () => {
      if (linha.querySelector('.dre-form')) return;
      const valor = el('input', { class: 'form-input cx-input', type: 'text', inputMode: 'decimal', autocomplete: 'off', placeholder: '0,00',
        value: x.digitado ? Number(x.digitado.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '', 'aria-label': `Valor de ${x.conta.nome}` });
      const obs = el('input', { class: 'form-input', type: 'text', maxLength: 300, placeholder: 'Observação (opcional)', value: x.digitado?.observacao ?? '', 'aria-label': 'Observação' });
      const salvar = el('button', { type: 'submit', class: 'btn-primary' }, 'Salvar');
      const form = el('form', { class: 'dre-form' },
        (x.auto || x.cofre) ? el('p', { class: 'section-desc' }, `Já tem ${brl(x.auto + x.cofre)} automático; o valor digitado é somado.`) : null,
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
  const linhaTotal = (nome, valor, classe, anterior) => el('div', { class: `dre-linha ${classe}` },
    el('span', { class: 'dre-nome' }, nome), el('span', { class: 'dre-valor' }, brl(valor)), el('span', { class: 'dre-pct' }, pct(valor, base)),
    colAnt(anterior), el('span'));
  // Linhas que só existiam na planilha do ano anterior (nomes antigos): mostradas no grupo, com "—" no mês atual.
  const linhaSobra = (l) => el('div', { class: 'dre-linha dre-vazia dre-sobra' },
    el('span', { class: 'dre-nome' }, l.linha, el('span', { class: 'dre-origem' }, 'só em ' + mesAnterior.slice(0, 4))),
    el('span', { class: 'dre-valor' }, '—'), el('span', { class: 'dre-pct' }), colAnt(l.valor), el('span'));
  const sobrasDo = (grupo) => (ant?.sobras ?? []).filter((l) => l.grupo === grupo).map(linhaSobra);

  const cabecalhoCols = ant && el('div', { class: 'dre-linha dre-cols', 'aria-hidden': 'true' },
    el('span'), el('span', { class: 'dre-valor' }, curtoMes(mes)),
    el('span', { class: 'dre-pct' }, '%'), el('span', { class: 'dre-ant' }, rotuloAnt), el('span'));
  const faturamento = el('div', { class: 'dre-bloco' },
    linhaTotal('(+) Faturamento', dre.faturamento, 'dre-grupo', ant?.faturamento),
    linhaTotal('Produtos', Number(fat.itens || 0), 'dre-auto', ant?.fat('itens')),
    linhaTotal('Taxa de entrega', Number(fat.entrega || 0), 'dre-auto', ant?.fat('entrega')),
    linhaTotal('Acréscimos', Number(fat.acrescimo || 0), 'dre-auto', ant?.fat('acrescimo')),
    sobrasDo('Faturamento'));
  // Receitas não operacionais só existem na planilha antiga; entram antes das despesas não operacionais.
  const receitasAnt = ant && ant.grupo('Receitas Não Operacionais') ? el('div', { class: 'dre-bloco' },
    el('details', { class: 'dre-det' },
      el('summary', {}, linhaTotal('(+) Receitas Não Operacionais', 0, 'dre-grupo', ant.grupo('Receitas Não Operacionais'))),
      sobrasDo('Receitas Não Operacionais'))) : null;
  const blocos = dre.blocos.flatMap((b) => [
    b.grupo === 'Despesas Não Operacionais' ? receitasAnt : null,
    el('div', { class: 'dre-bloco' },
      el('details', { class: 'dre-det', open: b.total > 0 },
        el('summary', {}, linhaTotal(`(−) ${b.grupo}`, b.total, 'dre-grupo', ant?.grupo(b.grupo))),
        b.linhas.map(linhaConta), sobrasDo(b.grupo)),
      b.subtotal && linhaTotal(`(=) ${b.subtotal.nome}`, b.subtotal.valor, 'dre-subtotal' + (b.subtotal.valor < 0 ? ' dre-negativo' : ''), ant?.subtotais[b.subtotal.nome]))]);

  const avisos = [
    Number(fat.sem_detalhe) > 0 && `${fat.sem_detalhe} pedidos do mês ainda estão sendo recarregados da Saipos com o detalhe do faturamento; até lá, eles contam inteiros em "Produtos".`,
    'As contas bancárias ainda não entram: vêm com os extratos OFX. Até lá, digite o valor do mês nas linhas que faltam (impostos, salários, aluguel...).',
  ].filter(Boolean);
  conteudo.append(el('section', { class: 'dre' },
    cabecalho('DRE', nomeMes(mes).toLowerCase(), 'planilha'),
    el('p', { class: 'section-desc' }, `${Number(fat.pedidos || 0).toLocaleString('pt-BR')} pedidos, sem cancelados. Origem de cada valor: Saipos, caixa (caixas fechados), cofre ou digitado por você.`),
    avisos.map((t) => el('p', { class: 'aviso' }, t)),
    ant && el('p', { class: 'section-desc' }, `A coluna ${rotuloAnt} vem da planilha antiga do DRE (sem divisão de lucro e fundo de reserva). Linhas com nome antigo aparecem marcadas "só em ${mesAnterior.slice(0, 4)}".`),
    el('div', { class: 'dre-tabela' + (ant ? ' dre-com-ant' : '') }, cabecalhoCols, faturamento, blocos)));
}
