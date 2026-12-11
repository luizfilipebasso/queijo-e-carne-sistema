// Tela Lançamentos (dono e gerente): erros do dia, notas e CMV da quinzena, nutricionista.
// Cada formulário carrega o que já existe para a data escolhida: lançar de novo corrige.
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { abrirPdf, enviarPdf } from './documentos.js';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export function hojeBrasil() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

export function dataBR(iso) {
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a}`;
}

const doisDigitos = (n) => String(n).padStart(2, '0');

// Quinzenas: a atual e as 5 anteriores. Valor = data de início (dia 01 ou 16).
export function quinzenasRecentes(quantas = 6) {
  const [a, m, d] = hojeBrasil().split('-').map(Number);
  let ano = a, mes = m, segunda = d >= 16;
  const lista = [];
  for (let i = 0; i < quantas; i++) {
    const ultimoDia = new Date(ano, mes, 0).getDate();
    const inicio = `${ano}-${doisDigitos(mes)}-${segunda ? '16' : '01'}`;
    const rotulo = `${segunda ? '2ª' : '1ª'} quinzena de ${MESES[mes - 1]} (${segunda ? 16 : 1} a ${segunda ? ultimoDia : 15}/${doisDigitos(mes)})`;
    lista.push({ inicio, rotulo });
    if (segunda) segunda = false;
    else { segunda = true; mes -= 1; if (mes === 0) { mes = 12; ano -= 1; } }
  }
  return lista;
}

function numero(valor) {
  if (valor === '' || valor === null || valor === undefined) return null;
  const n = Number(String(valor).replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

function campo(rotulo, entrada) {
  return el('div', {}, el('label', { class: 'form-label' }, rotulo), entrada);
}

function entradaNumero(atributos) {
  return el('input', { class: 'form-input', type: 'number', inputmode: 'decimal', ...atributos });
}

// Monta um formulário genérico ligado a uma tabela.
// "extras" devolve colunas que não são números digitados (ex.: a data da visita).
// "anexo" (opcional): PDF enviado junto, guardado no sistema; { rotulo, caminhoDe(chave) } e coluna "arquivo".
function formulario({ titulo, descricao, unidade, tabela, conflito, chaveDe, extras, seletor, campos, validar, recentes, anexo }) {
  const situacao = el('p', { class: 'form-situacao' });
  const arquivoEntrada = anexo && el('input', { class: 'form-input', type: 'file', accept: 'application/pdf' });
  const anexoInfo = anexo && el('p', { class: 'form-situacao' });
  const listaRecentes = el('div', { class: 'recentes' });
  const botaoApagar = el('button', { class: 'btn-sec btn-perigo', type: 'button', hidden: true }, 'Apagar este lançamento');
  // Todo lançamento pertence a uma unidade: ela faz parte da identificação.
  const chaveUnidade = () => { const c = chaveDe(); return c ? { unidade, ...c } : null; };

  async function carregar() {
    const chave = chaveUnidade();
    for (const c of campos) c.entrada.value = '';
    botaoApagar.hidden = true;
    situacao.textContent = '';
    if (anexo) { arquivoEntrada.value = ''; anexoInfo.replaceChildren('Nenhum PDF enviado ainda.'); }
    if (!chave) return;
    let consulta = supabase.from(tabela).select('*');
    for (const [k, v] of Object.entries(chave)) consulta = consulta.eq(k, v);
    const { data } = await consulta.maybeSingle();
    if (data) {
      for (const c of campos) c.entrada.value = data[c.coluna] ?? '';
      situacao.textContent = 'Já lançado. Salvar de novo substitui os valores.';
      botaoApagar.hidden = false;
      if (anexo && data.arquivo) {
        anexoInfo.replaceChildren('PDF já enviado. ', el('button', {
          type: 'button', class: 'btn-link',
          onclick: () => abrirPdf(data.arquivo).catch((e) => avisar(e.message, 'erro')),
        }, 'Abrir'), ' · escolher outro arquivo substitui.');
      }
    }
  }

  async function carregarRecentes() {
    const { data } = await supabase.from(tabela).select('*').eq('unidade', unidade)
      .order(recentes.ordem, { ascending: false }).limit(5);
    listaRecentes.replaceChildren(
      ...(data?.length
        ? [el('p', { class: 'recentes-titulo' }, 'Últimos lançamentos'),
          ...data.map((linha) => el('button', {
            type: 'button', class: 'recente',
            onclick: () => { recentes.selecionar(linha); carregar(); },
          }, el('span', {}, recentes.rotulo(linha)), el('span', { class: 'recente-valor' }, recentes.resumo(linha))))]
        : [el('p', { class: 'recentes-titulo' }, 'Nenhum lançamento ainda.')]),
    );
  }

  botaoApagar.addEventListener('click', async () => {
    if (!confirm('Apagar este lançamento? Não dá para desfazer.')) return;
    let consulta = supabase.from(tabela).delete();
    for (const [k, v] of Object.entries(chaveUnidade())) consulta = consulta.eq(k, v);
    const { error } = await consulta;
    if (error) return avisar('Não foi possível apagar: ' + error.message, 'erro');
    avisar('Lançamento apagado.');
    carregar(); carregarRecentes();
  });

  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const chave = chaveUnidade();
      if (!chave) return avisar('Escolha a data.', 'erro');
      const valores = {};
      for (const c of campos) {
        const n = numero(c.entrada.value);
        if (Number.isNaN(n)) return avisar(`Valor inválido em "${c.rotulo}".`, 'erro');
        valores[c.coluna] = n ?? c.vazio ?? null;
      }
      const problema = validar?.(valores, chave);
      if (problema) return avisar(problema, 'erro');
      const arquivo = anexo && arquivoEntrada.files?.[0];
      if (arquivo) {
        const caminho = anexo.caminhoDe(chave);
        try { await enviarPdf(caminho, arquivo); } catch (er) { return avisar('Não foi possível enviar o PDF: ' + er.message, 'erro'); }
        valores.arquivo = caminho;
      }
      const { error } = await supabase.from(tabela).upsert({ ...chave, ...extras?.(), ...valores }, { onConflict: conflito });
      if (error) return avisar('Não foi possível salvar: ' + error.message, 'erro');
      avisar('Lançado! Já aparece em Desempenho.');
      carregar(); carregarRecentes();
    },
  },
    seletor.map((s) => el('div', { class: 'form-row' }, s)),
    el('div', { class: 'form-grid' }, campos.map((c) => campo(c.rotulo, c.entrada))),
    anexo && el('div', { class: 'form-row' }, campo(anexo.rotulo, arquivoEntrada), anexoInfo),
    situacao,
    el('button', { class: 'btn-primary', type: 'submit' }, 'Salvar'),
    botaoApagar,
  );

  const secao = el('section', { class: 'lanc-col' },
    el('p', { class: 'section-title' }, titulo),
    el('p', { class: 'section-desc' }, descricao),
    form,
    listaRecentes,
  );
  return { secao, carregar, carregarRecentes };
}

export async function telaLancamentos(conteudo, ctx) {
  const unidade = ctx.unidade.codigo;
  // Import na hora de usar: avisos.js importa este arquivo (dataBR).
  const avisos = await (await import('./avisos.js')).blocoAvisos(ctx);
  if (avisos) conteudo.append(avisos);
  // Os campos seguem as metas que valem hoje na unidade (dono, 08/10/2026):
  // SM: erros por setor e só a nota do iFood; SP: erros num campo só e notas de iFood, Keeta e 99food.
  const { data: metasHoje } = await supabase.from('metas').select('indicador')
    .eq('unidade', unidade).in('indicador', ['f99', 'keeta', 'erros']).lte('vale_a_partir_de', hojeBrasil());
  const vale = (k) => Boolean(metasHoje?.some((m) => m.indicador === k));
  const errosUnificado = vale('erros');
  const brl = (n) => 'R$ ' + Number(n ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
  const quinzenas = quinzenasRecentes();
  const rotuloQuinzena = (inicio) => quinzenas.find((q) => q.inicio === inicio)?.rotulo
    ?? `Quinzena iniciada em ${dataBR(inicio)}`;
  const seletorQuinzena = () => el('select', { class: 'form-input' },
    quinzenas.map((q) => el('option', { value: q.inicio }, q.rotulo)));
  const inteiro = () => entradaNumero({ min: 0, step: 1, placeholder: '0' });
  const dinheiro = () => entradaNumero({ min: 0, step: 0.01, placeholder: '0,00' });

  // ----- Erros do dia -----
  const dataErros = el('input', { class: 'form-input', type: 'date', value: hojeBrasil(), max: hojeBrasil(), required: true });
  const erros = formulario({
    titulo: 'Erros do dia',
    descricao: errosUnificado
      ? 'Lance todo dia. Os erros somam no mês; o percentual usa o total de pedidos da Saipos e o custo é descontado do incentivo de todos.'
      : 'Lance todo dia. Os erros somam no mês; o percentual usa o total de pedidos da Saipos e o custo é descontado do incentivo do setor.',
    unidade, tabela: 'erros_diarios', conflito: 'unidade,data',
    chaveDe: () => (dataErros.value ? { data: dataErros.value } : null),
    seletor: [campo('Dia', dataErros)],
    campos: errosUnificado
      ? [
        { coluna: 'erros_gerais', rotulo: 'Erros', entrada: inteiro(), vazio: 0 },
        { coluna: 'custo_geral', rotulo: 'Custo dos erros (R$)', entrada: dinheiro(), vazio: 0 },
      ]
      : [
        { coluna: 'erros_cozinha', rotulo: 'Erros — Cozinha', entrada: inteiro(), vazio: 0 },
        { coluna: 'erros_atendimento', rotulo: 'Erros — Atendimento', entrada: inteiro(), vazio: 0 },
        { coluna: 'custo_cozinha', rotulo: 'Custo — Cozinha (R$)', entrada: dinheiro(), vazio: 0 },
        { coluna: 'custo_atendimento', rotulo: 'Custo — Atendimento (R$)', entrada: dinheiro(), vazio: 0 },
      ],
    validar: (v) => ([v.erros_cozinha, v.erros_atendimento, v.erros_gerais].every((n) => n === undefined || Number.isInteger(n))
      ? null : 'A quantidade de erros precisa ser um número inteiro.'),
    recentes: {
      ordem: 'data',
      selecionar: (l) => { dataErros.value = l.data; },
      rotulo: (l) => dataBR(l.data),
      resumo: (l) => `${l.erros_cozinha + l.erros_atendimento + l.erros_gerais} erro(s) · ${brl(Number(l.custo_cozinha) + Number(l.custo_atendimento) + Number(l.custo_geral))}`,
    },
  });
  dataErros.addEventListener('change', erros.carregar);

  // ----- Notas da quinzena -----
  const plataformas = [['nota_ifood', 'iFood'], ...(vale('keeta') ? [['nota_keeta', 'Keeta']] : []), ...(vale('f99') ? [['nota_99food', '99food']] : [])];
  const quinzenaNotas = seletorQuinzena();
  const notas = formulario({
    titulo: plataformas.length > 1 ? 'Notas das plataformas' : 'Nota do iFood',
    descricao: 'Uma vez por quinzena. A média das duas quinzenas é a nota do mês.',
    unidade, tabela: 'notas_quinzena', conflito: 'unidade,inicio',
    chaveDe: () => ({ inicio: quinzenaNotas.value }),
    seletor: [campo('Quinzena', quinzenaNotas)],
    campos: plataformas.map(([coluna, nome]) => ({ coluna, rotulo: `Nota ${nome}`, entrada: entradaNumero({ min: 0, max: 5, step: 0.01, placeholder: '0,00' }) })),
    validar: (v) => (plataformas.every(([coluna]) => v[coluna] == null)
      ? (plataformas.length > 1 ? 'Preencha pelo menos uma nota.' : 'Preencha a nota do iFood.') : null),
    recentes: {
      ordem: 'inicio',
      selecionar: (l) => { quinzenaNotas.value = l.inicio; },
      rotulo: (l) => rotuloQuinzena(l.inicio),
      resumo: (l) => plataformas.map(([coluna, nome]) => `${nome} ${l[coluna] ?? '—'}`).join(' · '),
    },
  });
  quinzenaNotas.addEventListener('change', notas.carregar);

  // ----- CMV da quinzena -----
  const quinzenaCmv = seletorQuinzena();
  const cmv = formulario({
    titulo: 'CMV da quinzena',
    descricao: 'Uma vez por quinzena. O CMV do mês é a média das duas quinzenas e só vale com o mês fechado.',
    unidade, tabela: 'cmv_quinzena', conflito: 'unidade,inicio',
    chaveDe: () => ({ inicio: quinzenaCmv.value }),
    seletor: [campo('Quinzena', quinzenaCmv)],
    campos: [
      { coluna: 'estoque_inicial', rotulo: 'Estoque inicial (R$)', entrada: entradaNumero({ min: 0, step: 0.01, placeholder: '0,00' }) },
      { coluna: 'estoque_final', rotulo: 'Estoque final (R$)', entrada: entradaNumero({ min: 0, step: 0.01, placeholder: '0,00' }) },
      { coluna: 'cmv_pct', rotulo: 'CMV (%)', entrada: entradaNumero({ min: 0, max: 100, step: 0.01, placeholder: '0,0' }) },
    ],
    validar: (v) => (v.cmv_pct === null ? 'Preencha o CMV (%).' : null),
    recentes: {
      ordem: 'inicio',
      selecionar: (l) => { quinzenaCmv.value = l.inicio; },
      rotulo: (l) => rotuloQuinzena(l.inicio),
      resumo: (l) => `${Number(l.cmv_pct).toLocaleString('pt-BR')}%`,
    },
  });
  quinzenaCmv.addEventListener('change', cmv.carregar);

  // ----- Nutricionista -----
  const dataVisita = el('input', { class: 'form-input', type: 'date', value: hojeBrasil(), max: hojeBrasil(), required: true });
  const numeroVisita = el('select', { class: 'form-input' },
    el('option', { value: '1' }, '1ª visita do mês'),
    el('option', { value: '2' }, '2ª visita do mês'));
  const nutri = formulario({
    titulo: 'Relatório da Nutricionista',
    descricao: 'Duas visitas por mês, cada uma com sua meta.',
    unidade, tabela: 'nutri_visitas', conflito: 'unidade,mes,visita',
    chaveDe: () => (dataVisita.value ? { mes: dataVisita.value.slice(0, 8) + '01', visita: Number(numeroVisita.value) } : null),
    extras: () => ({ data_visita: dataVisita.value }),
    seletor: [el('div', { class: 'form-row-pair' }, campo('Qual visita', numeroVisita), campo('Data da visita', dataVisita))],
    campos: [
      { coluna: 'nota_pct', rotulo: 'Nota (%)', entrada: entradaNumero({ min: 0, max: 100, step: 0.1, placeholder: '0,0' }) },
    ],
    validar: (v) => (v.nota_pct === null ? 'Preencha a nota.' : null),
    // PDF do relatório (dono, 15/10/2026): aparece em Links importantes para a equipe da unidade.
    anexo: { rotulo: 'Relatório (PDF)', caminhoDe: (c) => `${c.unidade}/nutri/${c.mes.slice(0, 7)}-visita${c.visita}.pdf` },
    recentes: {
      ordem: 'data_visita',
      selecionar: (l) => { dataVisita.value = l.data_visita; numeroVisita.value = String(l.visita); },
      rotulo: (l) => `${l.visita}ª visita · ${dataBR(l.data_visita)}`,
      resumo: (l) => `${Number(l.nota_pct).toLocaleString('pt-BR')}%${l.arquivo ? ' · PDF' : ''}`,
    },
  });
  numeroVisita.addEventListener('change', nutri.carregar);
  dataVisita.addEventListener('change', nutri.carregar);

  // Histórico (dono, 10/11/2026): o banco registra cada lançamento incluído, alterado ou apagado, e cada
  // fechamento ou reabertura de mês. Aqui aparecem os 20 mais recentes da unidade.
  const historico = el('div', { class: 'alt-lista' });
  conteudo.append(
    el('p', { class: 'aviso lanc-unidade' }, `Lançando na unidade ${ctx.unidade.nome}.`),
    el('div', { class: 'lanc-grid' }, erros.secao, notas.secao, cmv.secao, nutri.secao),
    el('section', {},
      el('p', { class: 'section-title' }, 'Histórico de alterações'),
      el('p', { class: 'section-desc' }, 'Os 20 registros mais recentes desta unidade. Mês fechado pelo dono não aceita alteração.'),
      historico));
  for (const f of [erros, notas, cmv, nutri]) { f.carregar(); f.carregarRecentes(); }
  // A Rotina do administrativo (tarefas e fechamentos do caixa) também grava em "alteracoes"; o histórico dela fica na própria aba Rotina.
  supabase.from('alteracoes').select('*').eq('unidade', unidade).not('tabela', 'in', '(rotina_execucoes,caixa_fechamentos,ferias,consumo_clientes,consumo_atribuicoes)')
    .order('em', { ascending: false }).limit(20)
    .then(({ data }) => historico.replaceChildren(...(data?.length
      ? data.map(linhaHistorico)
      : [el('p', { class: 'et-dica' }, 'Nenhuma alteração registrada ainda.')])));
}

const TABELA_HIST = { erros_diarios: 'Erros do dia', cmv_quinzena: 'CMV', notas_quinzena: 'Notas', nutri_visitas: 'Nutricionista', fechamentos: 'Mês' };
const CAMPO_HIST = {
  erros_cozinha: 'erros da Cozinha', erros_atendimento: 'erros do Atendimento', erros_gerais: 'erros',
  custo_cozinha: 'custo da Cozinha', custo_atendimento: 'custo do Atendimento', custo_geral: 'custo dos erros',
  estoque_inicial: 'estoque inicial', estoque_final: 'estoque final', cmv_pct: 'CMV %',
  nota_ifood: 'nota iFood', nota_99food: 'nota 99food', nota_keeta: 'nota Keeta',
  data_visita: 'data da visita', nota_pct: 'nota %', arquivo: 'relatório (PDF)',
};

function linhaHistorico(h) {
  const quando = new Date(h.em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  // referencia = data do lançamento (e "visita N" na nutricionista) ou o mês fechado/reaberto.
  const [data, ...resto] = h.referencia.split(' ');
  const ref = h.tabela === 'fechamentos' ? dataBR(data).slice(3) : [dataBR(data), ...resto].join(' ');
  const valor = (v) => (v === null || v === undefined ? 'vazio' : typeof v === 'number' ? v.toLocaleString('pt-BR')
    : /^\d{4}-\d{2}-\d{2}$/.test(v) ? dataBR(v) : String(v));
  let detalhe = '';
  if (h.operacao === 'alterou') {
    detalhe = Object.keys(CAMPO_HIST).filter((k) => valor(h.antes?.[k]) !== valor(h.depois?.[k]))
      .map((k) => `${CAMPO_HIST[k]}: ${valor(h.antes?.[k])} → ${valor(h.depois?.[k])}`).join('; ');
  } else if (h.tabela !== 'fechamentos') {
    const linha = h.depois ?? h.antes ?? {};
    detalhe = Object.keys(CAMPO_HIST).filter((k) => linha[k] !== null && linha[k] !== undefined && k !== 'arquivo')
      .map((k) => `${CAMPO_HIST[k]}: ${valor(linha[k])}`).join('; ');
  }
  return el('p', { class: 'alt-item' },
    el('strong', {}, `${quando} · ${h.por_nome ?? 'sistema'}`), ` ${h.operacao} · ${TABELA_HIST[h.tabela] ?? h.tabela} ${ref}`,
    detalhe && ` — ${detalhe}`);
}
