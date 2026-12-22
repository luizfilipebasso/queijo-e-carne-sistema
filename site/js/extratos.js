// Financeiro › Extratos (dono; 22/12/2026; financeiro, passos 1 e 2): o dono envia o OFX de cada conta do banco, o navegador
// lê o arquivo (ofx.js) e grava as linhas em extrato_lancamentos, sem repetir as que já vieram. Cada linha fica pendente até
// o dono dizer o que é: "sem nota" com a conta do DRE (pagamento sem nota fiscal, acontece bastante) ou "não entra no DRE"
// (transferência entre contas, recebimento de vendas, já lançado pelo caixa...). A escolha vira regra pelo favorecido
// (extrato_regras) e é sugerida da próxima vez. A ligação com as notas fiscais (conciliação) vem na próxima etapa.
// As escolhas ainda não entram no DRE (dre.js): isso entra junto com a conciliação, para não contar nada duas vezes.
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { cabecalho } from './painel.js';
import { nomeMes } from './meses.js';
import { lerOfx, decodificar, nomeBanco } from './ofx.js';

const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBR = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const dataCurta = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const fimDoMes = (mes01) => { const [a, m] = mes01.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };
const LOTE = 500;
export const MOTIVOS = [
  'Transferência entre contas próprias',
  'Recebimento de vendas (cartão, Pix, plataformas)',
  'Já lançado pelo caixa (frees, entregadores)',
  'Aplicação ou resgate',
  'Outro',
];
let filtro = 'pendentes';

const nomeConta = (c) => c?.nome ?? '—';

export async function telaExtratos(conteudo, ctx) {
  const unidade = ctx.unidade.codigo;
  const nomeUn = ctx.unidade.nome ?? unidade;
  const mes = ctx.mes, fim = fimDoMes(mes);
  const unidades = ctx.unidades ?? [ctx.unidade];
  const recarregar = () => { conteudo.replaceChildren(); telaExtratos(conteudo, ctx); };

  const [dreR, contasR, linhasR, regrasR, impR] = await Promise.all([
    supabase.from('dre_contas').select('id, grupo, nome, ordem, fonte').eq('ativo', true).order('ordem'),
    supabase.from('extrato_contas').select('*').order('id'),
    supabase.from('extrato_lancamentos').select('*').eq('unidade', unidade).gte('data', mes).lte('data', fim).order('data').order('id'),
    supabase.from('extrato_regras').select('*').eq('unidade', unidade),
    supabase.from('extrato_importacoes').select('*').order('importado_em', { ascending: false }).limit(30),
  ]);
  const erro = [dreR, contasR, linhasR, regrasR, impR].find((r) => r.error)?.error;
  if (erro) {
    conteudo.append(el('section', {}, el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar os extratos: ' + erro.message)));
    return;
  }
  // Contas do DRE que o sistema já preenche sozinho (Saipos, caixa) ficam fora da escolha.
  const dre = (dreR.data ?? []).filter((c) => !c.fonte);
  const drePorId = new Map((dreR.data ?? []).map((c) => [c.id, c]));
  const todasContas = contasR.data ?? [];
  const contas = todasContas.filter((c) => c.unidade === unidade);
  const contaPorId = new Map(todasContas.map((c) => [c.id, c]));
  const linhas = linhasR.data ?? [];
  const regras = new Map((regrasR.data ?? []).map((r) => [r.chave, r]));
  const importacoes = impR.data ?? [];

  // ----- Enviar o OFX -----
  const arq = el('input', { class: 'form-input ex-arquivo', type: 'file', accept: '.ofx,.OFX,application/x-ofx,application/ofx', 'aria-label': 'Arquivo OFX do extrato' });
  const previa = el('div', { class: 'ex-previa' });
  arq.addEventListener('change', async () => {
    previa.replaceChildren();
    const f = arq.files[0];
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) return avisar('O arquivo passa de 10 MB.', 'erro');
    let extratos;
    try {
      extratos = lerOfx(decodificar(new Uint8Array(await f.arrayBuffer())));
    } catch (e) {
      previa.append(el('p', { class: 'aviso aviso-erro' }, `Não consegui ler ${f.name}: ${e.message}`));
      return;
    }
    extratos.forEach((x) => previa.append(blocoImportar(f.name, x)));
  });

  const blocoImportar = (arquivo, x) => {
    const existente = todasContas.find((c) => c.banco === x.banco && c.agencia === x.agencia && c.conta === x.conta);
    const nomeEl = el('input', { class: 'form-input', type: 'text', maxLength: 60, value: `${nomeBanco(x.banco)}${x.cartao ? ' (cartão)' : ''} ${x.conta}`, 'aria-label': 'Nome da conta' });
    const unEl = el('select', { class: 'form-input', 'aria-label': 'Unidade da conta' },
      unidades.map((u) => el('option', { value: u.codigo, selected: u.codigo === unidade }, u.nome ?? u.codigo)));
    const botao = el('button', { type: 'button', class: 'btn-primary' }, `Importar ${x.linhas.length} ${x.linhas.length === 1 ? 'linha' : 'linhas'}`);
    botao.addEventListener('click', async () => {
      if (!x.linhas.length) return avisar('Este extrato não tem nenhuma linha.', 'erro');
      if (!existente && !nomeEl.value.trim()) { nomeEl.focus(); return avisar('Dê um nome para a conta.', 'erro'); }
      botao.disabled = true;
      try {
        const r = await importar(arquivo, x, existente, nomeEl.value.trim(), unEl.value);
        avisar(`${r.novas} ${r.novas === 1 ? 'linha nova' : 'linhas novas'} importadas${r.repetidas ? ` (${r.repetidas} já estavam no sistema)` : ''}.`);
        recarregar();
      } catch (e) {
        botao.disabled = false;
        avisar('Não foi possível importar: ' + e.message, 'erro');
      }
    });
    return el('div', { class: 'cofre-pendente' },
      el('div', {}, el('strong', {}, `${nomeBanco(x.banco)}${x.cartao ? ' · cartão' : ''}`),
        ` · ${x.agencia ? `agência ${x.agencia} · ` : ''}conta ${x.conta} · ${dataBR(x.inicio)} a ${dataBR(x.fim)} · ${x.linhas.length} ${x.linhas.length === 1 ? "linha" : "linhas"}`),
      existente
        ? el('p', { class: 'section-desc' }, `Conta já cadastrada: ${existente.nome} (${existente.unidade}). Linhas que já vieram antes não se repetem.`)
        : el('div', { class: 'fl-form' },
          el('p', { class: 'section-desc' }, 'Conta nova: dê um nome e diga de qual unidade ela é.'),
          el('label', { class: 'qb-campo' }, 'Nome da conta', nomeEl),
          unidades.length > 1 && el('label', { class: 'qb-campo' }, 'Unidade', unEl)),
      el('div', { class: 'cofre-acoes' }, botao));
  };

  const secEnviar = el('section', { class: 'qb' },
    el('h3', { class: 'section-title' }, 'Enviar extrato'),
    el('p', { class: 'section-desc' }, 'Baixe no site ou aplicativo do banco o extrato da conta no formato OFX (às vezes chamado "Money" ou "Quicken") e escolha o arquivo aqui. '
      + 'Pode mandar o mesmo período mais de uma vez: o que já veio não se repete.'),
    el('label', { class: 'qb-campo' }, 'Arquivo OFX', arq), previa);

  // ----- Contas -----
  const ultimaImp = (id) => importacoes.find((i) => i.conta_id === id);
  const secContas = contas.length > 0 && el('section', { class: 'qb' },
    el('h3', { class: 'section-title' }, `Contas de ${nomeUn}`),
    el('ul', { class: 'qb-lista' }, contas.map((c) => {
      const u = ultimaImp(c.id);
      return el('li', { class: 'nt-linha' },
        el('span', {}, el('strong', {}, c.nome),
          u && el('div', { class: 'cofre-conta' }, `Último envio: ${new Date(u.importado_em).toLocaleDateString('pt-BR')} · ${dataBR(u.inicio)} a ${dataBR(u.fim)}`)),
        c.saldo !== null && c.saldo !== undefined && el('span', { class: 'nt-valor' }, `${brl(c.saldo)}${c.saldo_em ? ` em ${dataCurta(c.saldo_em)}` : ''}`));
    })));

  // ----- Linhas do mês -----
  const pendentes = linhas.filter((l) => l.situacao === 'pendente');
  const saidas = linhas.filter((l) => l.valor < 0).reduce((s, l) => s + Number(l.valor), 0);
  const entradas = linhas.filter((l) => l.valor > 0).reduce((s, l) => s + Number(l.valor), 0);
  const sugestao = (l) => (l.situacao === 'pendente' && l.chave ? regras.get(l.chave) : null);
  const comSugestao = pendentes.filter(sugestao);

  const salvarLinha = async (l, escolha, obs) => {
    const dados = escolha.startsWith('c:')
      ? { situacao: 'sem_nota', dre_conta_id: Number(escolha.slice(2)), motivo: null }
      : { situacao: 'ignorar', dre_conta_id: null, motivo: escolha.slice(2) };
    const { error } = await supabase.from('extrato_lancamentos').update({ ...dados, observacao: obs || null }).eq('id', l.id);
    if (error) throw new Error(error.message);
    if (l.chave) {
      const r = await supabase.from('extrato_regras').upsert({ unidade, chave: l.chave, ...dados, atualizada_em: new Date().toISOString() });
      if (r.error) throw new Error(r.error.message);
    }
  };
  const valorSugestao = (r) => (r.situacao === 'sem_nota' ? `c:${r.dre_conta_id}` : `m:${r.motivo}`);
  const rotuloSugestao = (r) => (r.situacao === 'sem_nota' ? `Sem nota · ${drePorId.get(r.dre_conta_id)?.nome ?? '—'}` : `Não entra no DRE · ${r.motivo}`);

  const escolhaEl = (l) => {
    const grupos = [...new Set(dre.map((c) => c.grupo))];
    const sug = sugestao(l);
    const opcoesDre = grupos.map((g) => el('optgroup', { label: `Sem nota fiscal · ${g}` },
      dre.filter((c) => c.grupo === g).map((c) => el('option', { value: `c:${c.id}` }, c.nome))));
    const opcoesFora = el('optgroup', { label: 'Não entra no DRE' }, MOTIVOS.map((m) => el('option', { value: `m:${m}` }, m)));
    const s = el('select', { class: 'form-input', 'aria-label': `O que é ${l.descricao || 'esta linha'}` },
      el('option', { value: '' }, 'O que é?'), ...(l.valor > 0 ? [opcoesFora, ...opcoesDre] : [...opcoesDre, opcoesFora]));
    if (sug) s.value = valorSugestao(sug);
    return s;
  };

  const linhaPendente = (l) => {
    const sel = escolhaEl(l);
    const obs = el('input', { class: 'form-input', type: 'text', maxLength: 300, placeholder: 'Observação (opcional)', 'aria-label': 'Observação' });
    const botao = el('button', { type: 'button', class: 'btn-primary' }, 'Salvar');
    botao.addEventListener('click', async () => {
      if (!sel.value) { sel.focus(); return avisar('Escolha o que é este pagamento.', 'erro'); }
      botao.disabled = true;
      try { await salvarLinha(l, sel.value, obs.value.trim()); recarregar(); } catch (e) { botao.disabled = false; avisar('Não foi possível salvar: ' + e.message, 'erro'); }
    });
    const sug = sugestao(l);
    return el('li', { class: 'cofre-pendente ex-linha' },
      el('div', { class: 'nt-linha' },
        el('div', {}, el('strong', {}, dataCurta(l.data)), ` · ${l.descricao || '(sem descrição)'}`,
          el('div', { class: 'cofre-conta' }, nomeConta(contaPorId.get(l.conta_id)) + (sug ? ` · sugestão pelo histórico: ${rotuloSugestao(sug)}` : ''))),
        el('strong', { class: 'nt-valor' + (l.valor < 0 ? '' : ' ex-entrada') }, (l.valor < 0 ? '− ' : '+ ') + brl(Math.abs(l.valor)))),
      el('div', { class: 'cofre-acoes' }, sel, botao), obs);
  };

  const linhaFeita = (l) => el('li', { class: 'cofre-item' },
    el('span', { class: 'cofre-item-txt' },
      el('strong', {}, `${dataCurta(l.data)} · ${l.valor < 0 ? '−' : '+'} ${brl(Math.abs(l.valor))}`), ` · ${l.descricao || '(sem descrição)'}`,
      el('span', { class: 'cofre-conta' }, ' · ' + (l.situacao === 'sem_nota' ? `Sem nota · ${drePorId.get(l.dre_conta_id)?.nome ?? '—'}`
        : l.situacao === 'ignorar' ? `Não entra no DRE · ${l.motivo}` : 'Ligada a nota fiscal') + (l.observacao ? ` · ${l.observacao}` : ''))),
    el('span', { class: 'cofre-acoes' }, el('button', {
      type: 'button', class: 'btn-link', 'aria-label': `Desfazer a escolha de ${l.descricao}`,
      onclick: async () => {
        const { error } = await supabase.from('extrato_lancamentos').update({ situacao: 'pendente', dre_conta_id: null, motivo: null }).eq('id', l.id);
        if (error) return avisar('Não foi possível desfazer: ' + error.message, 'erro');
        recarregar();
      },
    }, 'Desfazer')));

  const confirmarTodas = comSugestao.length > 0 && el('button', {
    type: 'button', class: 'btn-sec',
    onclick: async (e) => {
      if (!confirm(comSugestao.length === 1 ? 'Confirmar a sugestão pelo histórico?' : `Confirmar as ${comSugestao.length} sugestões pelo histórico?`)) return;
      e.target.disabled = true;
      try { for (const l of comSugestao) await salvarLinha(l, valorSugestao(sugestao(l)), l.observacao); avisar('Sugestões confirmadas.'); recarregar(); } catch (err) { e.target.disabled = false; avisar('Parou no meio: ' + err.message, 'erro'); }
    },
  }, comSugestao.length === 1 ? 'Confirmar a sugestão' : `Confirmar as ${comSugestao.length} sugestões`);

  const botoesFiltro = [['pendentes', `Pendentes (${pendentes.length})`], ['todas', `Todas (${linhas.length})`]].map(([id, rot]) =>
    el('button', { type: 'button', class: 'btn-sec' + (filtro === id ? ' active' : ''), 'aria-pressed': String(filtro === id), onclick: () => { filtro = id; recarregar(); } }, rot));
  const mostradas = filtro === 'pendentes' ? pendentes : linhas;

  const secLinhas = el('section', { class: 'qb' },
    el('h3', { class: 'section-title' }, `Linhas de ${nomeMes(mes).toLowerCase()} · ${nomeUn}`),
    el('p', { class: 'section-desc' }, 'Para cada linha, diga o que é: pagamento sem nota fiscal (com a conta do DRE) ou algo que não entra no DRE. '
      + 'O sistema lembra a escolha pelo favorecido e sugere da próxima vez. A ligação com as notas fiscais vem na próxima etapa; por enquanto as escolhas ainda não entram no DRE.'),
    el('div', { class: 'cofre-acoes ex-filtros' }, botoesFiltro, confirmarTodas),
    mostradas.length
      ? el('ul', { class: 'qb-lista' }, mostradas.map((l) => (l.situacao === 'pendente' ? linhaPendente(l) : linhaFeita(l))))
      : el('p', { class: 'rt-vazio' }, linhas.length ? 'Nenhuma linha pendente neste mês.' : 'Nenhuma linha de extrato desta unidade neste mês. Envie o OFX acima.'));

  conteudo.append(el('div', { class: 'cofre' },
    el('section', { class: 'cofre-saldo' },
      cabecalho('Extratos do banco', nomeMes(mes).toLowerCase(), 'planilha'),
      el('div', { class: 'cofre-numeros' },
        el('div', {}, el('div', { class: 'stat-label' }, 'Saídas no mês'), el('div', { class: 'stat-value' }, brl(Math.abs(saidas)))),
        el('div', {}, el('div', { class: 'stat-label' }, 'Entradas no mês'), el('div', { class: 'stat-value' }, brl(entradas))),
        el('div', {}, el('div', { class: 'stat-label' }, 'Pendentes'), el('div', { class: 'stat-value' }, String(pendentes.length))))),
    secEnviar, secContas, secLinhas));
}

// Grava um extrato lido: cria a conta (se nova), registra o envio e insere as linhas que ainda não existem.
async function importar(arquivo, x, existente, nome, unidade) {
  let conta = existente;
  if (!conta) {
    const { data, error } = await supabase.from('extrato_contas')
      .insert({ unidade, banco: x.banco, agencia: x.agencia, conta: x.conta, nome }).select().single();
    if (error) throw new Error(error.message);
    conta = data;
  }
  const { data: imp, error: e1 } = await supabase.from('extrato_importacoes')
    .insert({ conta_id: conta.id, arquivo: arquivo.slice(-200), inicio: x.inicio, fim: x.fim, linhas: x.linhas.length }).select().single();
  if (e1) throw new Error(e1.message);
  let novas = 0;
  for (let i = 0; i < x.linhas.length; i += LOTE) {
    const lote = x.linhas.slice(i, i + LOTE).map((l) => ({ ...l, conta_id: conta.id, unidade: conta.unidade, importacao_id: imp.id }));
    const { data, error } = await supabase.from('extrato_lancamentos')
      .upsert(lote, { onConflict: 'conta_id,fitid', ignoreDuplicates: true }).select('id');
    if (error) throw new Error(error.message);
    novas += (data ?? []).length;
  }
  await supabase.from('extrato_importacoes').update({ novas }).eq('id', imp.id);
  if (x.saldo !== null && x.saldo_em && (!conta.saldo_em || x.saldo_em >= conta.saldo_em)) {
    await supabase.from('extrato_contas').update({ saldo: x.saldo, saldo_em: x.saldo_em }).eq('id', conta.id);
  }
  return { novas, repetidas: x.linhas.length - novas };
}
