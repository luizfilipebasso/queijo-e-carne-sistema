// Financeiro › Extratos (dono; 22/12/2026; financeiro, passo 1): o dono envia o OFX de cada conta do banco, o navegador
// lê o arquivo (ofx.js) e grava as linhas em extrato_lancamentos, sem repetir as que já vieram.
// Dizer o que é cada linha (nota, sem nota ou fora do DRE) fica na parte Conciliação (conciliacao.js).
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { cabecalho } from './painel.js';
import { nomeMes } from './meses.js';
import { buscarTudo } from './pagamentos.js';
import { lerOfx, decodificar, nomeBanco } from './ofx.js';

const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBR = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const dataCurta = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const fimDoMes = (mes01) => { const [a, m] = mes01.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };
const LOTE = 500;

export async function telaExtratos(conteudo, ctx) {
  const unidade = ctx.unidade.codigo;
  const nomeUn = ctx.unidade.nome ?? unidade;
  const mes = ctx.mes, fim = fimDoMes(mes);
  const unidades = ctx.unidades ?? [ctx.unidade];
  const recarregar = () => { conteudo.replaceChildren(); telaExtratos(conteudo, ctx); };

  const [contasR, linhasR, impR] = await Promise.all([
    supabase.from('extrato_contas').select('*').order('id'),
    buscarTudo(() => supabase.from('extrato_lancamentos').select('valor, situacao').eq('unidade', unidade).gte('data', mes).lte('data', fim).order('id')),
    supabase.from('extrato_importacoes').select('*').order('importado_em', { ascending: false }).limit(30),
  ]);
  const erro = [contasR, linhasR, impR].find((r) => r.error)?.error;
  if (erro) {
    conteudo.append(el('section', {}, el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar os extratos: ' + erro.message)));
    return;
  }
  const todasContas = contasR.data ?? [];
  const contas = todasContas.filter((c) => c.unidade === unidade);
  const linhas = linhasR.data ?? [];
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

  const pendentes = linhas.filter((l) => l.situacao === 'pendente');
  const saidas = linhas.filter((l) => l.valor < 0).reduce((s, l) => s + Number(l.valor), 0);
  const entradas = linhas.filter((l) => l.valor > 0).reduce((s, l) => s + Number(l.valor), 0);

  conteudo.append(el('div', { class: 'cofre' },
    el('section', { class: 'cofre-saldo' },
      cabecalho('Extratos do banco', nomeMes(mes).toLowerCase(), 'planilha'),
      el('div', { class: 'cofre-numeros' },
        el('div', {}, el('div', { class: 'stat-label' }, 'Saídas no mês'), el('div', { class: 'stat-value' }, brl(Math.abs(saidas)))),
        el('div', {}, el('div', { class: 'stat-label' }, 'Entradas no mês'), el('div', { class: 'stat-value' }, brl(entradas))),
        el('div', {}, el('div', { class: 'stat-label' }, 'Pendentes'), el('div', { class: 'stat-value' }, String(pendentes.length)))),
      pendentes.length > 0 && ctx.irPara && el('div', { class: 'cofre-acoes' }, el('button', { type: 'button', class: 'btn-sec', onclick: () => ctx.irPara('conciliacao') }, 'Resolver na Conciliação'))),
    secEnviar, secContas));
}

// Grava um extrato lido: cria a conta (se nova), registra o envio e insere as linhas que ainda não existem.
async function importar(arquivo, x, existente, nome, unidade) {
  let conta = existente;
  if (!conta) {
    const { data, error } = await supabase.from('extrato_contas')
      .insert({ unidade, banco: x.banco, agencia: x.agencia, conta: x.conta, nome, cartao: Boolean(x.cartao) }).select().single();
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
