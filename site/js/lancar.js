// Lançamentos manuais, feitos dentro das tarefas da Rotina (dono, 12/12/2026; antes ficavam na aba Lançamentos):
// - notas das plataformas (toda segunda; o Desempenho faz a média das notas do mês),
// - CMV da quinzena (dia 5: 2ª quinzena do mês anterior; dia 20: 1ª quinzena do mês),
// - relatório da nutricionista (1º e 2º do mês, sem dia fixo).
// Os erros do dia são lançados no fechamento do caixa (caixa-erros.js).
// Salvar marca a tarefa como feita (gatilho lancamento_marca_rotina no banco); apagar desmarca.
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { abrirPdf, enviarPdf } from './documentos.js';
import { quinzenaDoCmv, rotuloQuinzena } from './rotina-tarefas.js';

export function hojeBrasil() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

export function dataBR(iso) {
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a}`;
}

function numero(valor) {
  if (valor === '' || valor === null || valor === undefined) return null;
  const n = Number(String(valor).replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

const campo = (rotulo, entrada) => el('div', {}, el('label', { class: 'form-label' }, rotulo), entrada);
const entradaNumero = (atributos) => el('input', { class: 'form-input', type: 'number', inputmode: 'decimal', ...atributos });
const ultimoDia = (mes) => { const [a, m] = mes.split('-').map(Number); return `${mes.slice(0, 8)}${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`; };

// Formulário de um lançamento com a chave já definida pela tarefa (a semana, a quinzena ou a visita).
// Carrega o que já existe: salvar de novo corrige.
function formulario({ unidade, tabela, conflito, chave, titulo, campos, extras, validar, anexo, aoSalvar }) {
  const situacao = el('p', { class: 'form-situacao', role: 'status' });
  const arquivoEntrada = anexo && el('input', { class: 'form-input', type: 'file', accept: 'application/pdf' });
  const anexoInfo = anexo && el('p', { class: 'form-situacao' }, 'Nenhum PDF enviado ainda.');
  // anexo.ler (nutricionista; dono, 13/12/2026): ao escolher o PDF, ele já é enviado e a IA preenche os campos.
  const leitura = anexo?.ler && el('div', { class: 'doc-leitura', role: 'status' });
  let pdfEnviado = null;
  if (anexo?.ler) {
    arquivoEntrada.addEventListener('change', async () => {
      pdfEnviado = null;
      leitura.replaceChildren();
      const arq = arquivoEntrada.files?.[0];
      if (!arq) return;
      botaoSalvar.disabled = true;
      try {
        situacao.textContent = 'Enviando o PDF…';
        await enviarPdf(anexo.caminho, arq);
        if (arquivoEntrada.files?.[0] !== arq) return;
        pdfEnviado = arq;
        situacao.textContent = 'Lendo o relatório…';
        leitura.replaceChildren(...(await anexo.ler(anexo.caminho)));
      } catch (e) {
        leitura.replaceChildren(el('p', { class: 'doc-leitura-aviso' }, 'Não foi possível enviar: ' + e.message));
        arquivoEntrada.value = '';
      } finally {
        situacao.textContent = '';
        botaoSalvar.disabled = false;
      }
    });
  }
  const botaoSalvar = el('button', { class: 'btn-primary', type: 'submit' }, 'Salvar');
  const botaoApagar = el('button', { class: 'btn-sec btn-perigo', type: 'button', hidden: true }, 'Apagar este lançamento');
  const chaveCompleta = { unidade, ...chave };
  const consultar = (q) => Object.entries(chaveCompleta).reduce((c, [k, v]) => c.eq(k, v), q);

  async function carregar() {
    const { data } = await consultar(supabase.from(tabela).select('*')).maybeSingle();
    if (!data) return;
    for (const c of campos) c.entrada.value = data[c.coluna] ?? '';
    extras?.carregar?.(data);
    situacao.textContent = 'Já lançado. Salvar de novo substitui os valores.';
    botaoApagar.hidden = false;
    if (anexo && data.arquivo) {
      anexoInfo.replaceChildren('PDF já enviado. ', el('button', {
        type: 'button', class: 'btn-link',
        onclick: () => abrirPdf(data.arquivo).catch((e) => avisar(e.message, 'erro')),
      }, 'Abrir'), ' Escolher outro arquivo substitui.');
    }
  }

  botaoApagar.addEventListener('click', async () => {
    if (!confirm(`Apagar ${titulo}? A tarefa volta a ficar pendente.`)) return;
    const { error } = await consultar(supabase.from(tabela).delete());
    if (error) return avisar('Não foi possível apagar: ' + error.message, 'erro');
    avisar('Lançamento apagado.');
    aoSalvar?.();
  });

  const form = el('form', {
    class: 'lanc-form',
    onsubmit: async (e) => {
      e.preventDefault();
      const valores = {};
      for (const c of campos) {
        const n = numero(c.entrada.value);
        if (Number.isNaN(n)) return avisar(`Valor inválido em "${c.rotulo}".`, 'erro');
        valores[c.coluna] = n;
      }
      const extra = extras?.valores?.() ?? {};
      const problema = validar?.(valores, extra);
      if (problema) return avisar(problema, 'erro');
      botaoSalvar.disabled = true;
      try {
        const arquivo = anexo && arquivoEntrada.files?.[0];
        if (arquivo) {
          if (pdfEnviado !== arquivo) {
            situacao.textContent = 'Enviando o PDF…';
            await enviarPdf(anexo.caminho, arquivo).catch((er) => { throw new Error('PDF: ' + er.message); });
          }
          valores.arquivo = anexo.caminho;
        }
        const { error } = await supabase.from(tabela).upsert({ ...chaveCompleta, ...extra, ...valores }, { onConflict: conflito });
        if (error) throw new Error(error.message);
        avisar(`${titulo[0].toUpperCase() + titulo.slice(1)}: lançado. Já aparece em Desempenho.`);
        aoSalvar?.();
      } catch (er) {
        situacao.textContent = '';
        botaoSalvar.disabled = false;
        avisar('Não foi possível salvar: ' + er.message, 'erro');
      }
    },
  },
    extras?.elemento,
    el('div', { class: 'form-grid' }, campos.map((c) => campo(c.rotulo, c.entrada))),
    anexo && el('div', { class: 'form-row' }, campo(anexo.rotulo, arquivoEntrada), anexoInfo, leitura),
    situacao,
    el('div', { class: 'rt-botoes' }, botaoSalvar, botaoApagar));
  carregar();
  return form;
}

// tipo: 'notas' | 'cmv' | 'nutri'. referencia: a da tarefa (segunda-feira, dia 5/20 ou 1º do mês).
export async function formLancamento({ ctx, tipo, referencia, visita, aoSalvar }) {
  const unidade = ctx.unidade.codigo;
  if (tipo === 'notas') {
    // As plataformas seguem as metas que valem na unidade naquele dia (SM: iFood e 99food).
    const { data: metas } = await supabase.from('metas').select('indicador')
      .eq('unidade', unidade).in('indicador', ['f99', 'keeta']).lte('vale_a_partir_de', referencia);
    const vale = (k) => Boolean(metas?.some((m) => m.indicador === k));
    const plataformas = [['nota_ifood', 'iFood'], ...(vale('keeta') ? [['nota_keeta', 'Keeta']] : []), ...(vale('f99') ? [['nota_99food', '99food']] : [])];
    return formulario({
      unidade, tabela: 'notas_quinzena', conflito: 'unidade,inicio', chave: { inicio: referencia },
      titulo: `as notas de ${dataBR(referencia).slice(0, 5)}`, aoSalvar,
      campos: plataformas.map(([coluna, nome]) => ({ coluna, rotulo: `Nota ${nome}`, entrada: entradaNumero({ min: 0, max: 5, step: 0.01, placeholder: '0,00' }) })),
      validar: (v) => (plataformas.every(([c]) => v[c] === null) ? 'Preencha pelo menos uma nota.'
        : plataformas.some(([c]) => v[c] !== null && (v[c] < 0 || v[c] > 5)) ? 'As notas vão de 0 a 5.' : null),
    });
  }
  if (tipo === 'cmv') {
    const inicio = quinzenaDoCmv(referencia);
    return formulario({
      unidade, tabela: 'cmv_quinzena', conflito: 'unidade,inicio', chave: { inicio },
      titulo: `o CMV da ${rotuloQuinzena(inicio)}`, aoSalvar,
      campos: [
        { coluna: 'estoque_inicial', rotulo: 'Estoque inicial (R$)', entrada: entradaNumero({ min: 0, step: 0.01, placeholder: '0,00' }) },
        { coluna: 'estoque_final', rotulo: 'Estoque final (R$)', entrada: entradaNumero({ min: 0, step: 0.01, placeholder: '0,00' }) },
        { coluna: 'cmv_pct', rotulo: 'CMV (%)', entrada: entradaNumero({ min: 0, max: 100, step: 0.01, placeholder: '0,0' }) },
      ],
      validar: (v) => (v.cmv_pct === null ? 'Preencha o CMV (%).' : null),
    });
  }
  // Nutricionista: a data da visita precisa ser do mês do relatório.
  const mes = referencia;
  const limite = [ultimoDia(mes), hojeBrasil()].sort()[0];
  const dataVisita = el('input', { class: 'form-input', type: 'date', min: mes, max: limite, value: hojeBrasil() <= limite ? hojeBrasil() : limite, required: true });
  const nota = entradaNumero({ min: 0, max: 100, step: 0.1, placeholder: '0,0' });
  const caminho = `${unidade}/nutri/${mes.slice(0, 7)}-visita${visita}.pdf`;
  // A IA lê a nota (0 a 100) e a data da visita no relatório e preenche; a pessoa confere e salva (dono, 13/12/2026).
  const ler = async () => {
    const { data: r, error } = await supabase.functions.invoke('ler-validade-documento', { body: { tipo: 'nutri', unidade, caminho, mes } });
    if (error || !r || r.erro) return [el('p', { class: 'doc-leitura-aviso' }, r?.erro ?? 'Não deu para ler o relatório. Preencha a nota e a data à mão.')];
    if (r.nota !== null) nota.value = String(r.nota);
    const dataOk = r.data_visita && r.data_visita >= mes && r.data_visita <= limite;
    if (dataOk) dataVisita.value = r.data_visita;
    return [
      el('p', {}, el('strong', {}, 'Lido pela IA: '), r.nota !== null
        ? `nota ${String(r.nota).replace('.', ',')}%${dataOk ? `, visita em ${dataBR(r.data_visita)}` : ''}. Confira e clique em Salvar para lançar no Desempenho.`
        : 'não achei a nota no relatório. Preencha à mão.'),
      r.como && el('p', { class: 'rt-legenda' }, r.como),
      r.data_visita && !dataOk && el('p', { class: 'doc-leitura-aviso' }, `A data do relatório (${dataBR(r.data_visita)}) não é deste mês: confira.`),
      r.duvida && el('p', { class: 'doc-leitura-aviso' }, 'Conferir: ' + r.duvida),
      r.outro_documento && el('p', { class: 'doc-leitura-aviso' }, 'Este arquivo não parece ser um relatório da nutricionista.'),
    ].filter(Boolean);
  };
  return formulario({
    unidade, tabela: 'nutri_visitas', conflito: 'unidade,mes,visita', chave: { mes, visita },
    titulo: `o ${visita}º relatório da nutricionista`, aoSalvar,
    extras: {
      elemento: el('div', { class: 'form-row' }, campo('Data da visita', dataVisita)),
      carregar: (d) => { dataVisita.value = d.data_visita; },
      valores: () => ({ data_visita: dataVisita.value }),
    },
    campos: [{ coluna: 'nota_pct', rotulo: 'Nota (%)', entrada: nota }],
    validar: (v, x) => (!x.data_visita || x.data_visita < mes || x.data_visita > limite ? 'A data da visita precisa ser deste mês.'
      : v.nota_pct === null ? 'Preencha a nota.' : null),
    // PDF do relatório (dono, 15/10/2026): aparece em Links importantes para a equipe da unidade.
    anexo: { rotulo: 'Relatório (PDF): ao escolher, o sistema lê a nota e a data sozinho', caminho, ler },
  });
}

// ---------- Alterações nos lançamentos (Rotina › Histórico) ----------
// O banco registra cada lançamento incluído, alterado ou apagado, e cada fechamento ou reabertura de mês.
const TABELA_HIST = { erros_diarios: 'Erros do dia', cmv_quinzena: 'CMV', notas_quinzena: 'Notas', nutri_visitas: 'Nutricionista', fechamentos: 'Mês' };
const CAMPO_HIST = {
  erros_cozinha: 'erros da Cozinha', erros_atendimento: 'erros do Atendimento', erros_gerais: 'erros',
  custo_cozinha: 'custo da Cozinha', custo_atendimento: 'custo do Atendimento', custo_geral: 'custo dos erros',
  estoque_inicial: 'estoque inicial', estoque_final: 'estoque final', cmv_pct: 'CMV %',
  nota_ifood: 'nota iFood', nota_99food: 'nota 99food', nota_keeta: 'nota Keeta',
  data_visita: 'data da visita', nota_pct: 'nota %', arquivo: 'relatório (PDF)',
};

export function blocoAlteracoes(ctx) {
  const lista = el('div', { class: 'alt-lista' }, el('p', { class: 'et-carregando' }, 'Carregando…'));
  supabase.from('alteracoes').select('*').eq('unidade', ctx.unidade.codigo).in('tabela', Object.keys(TABELA_HIST))
    .order('em', { ascending: false }).limit(20)
    .then(({ data }) => lista.replaceChildren(...(data?.length
      ? data.map(linhaHistorico)
      : [el('p', { class: 'et-dica' }, 'Nenhuma alteração registrada ainda.')])));
  return el('section', {},
    el('h2', { class: 'section-title' }, 'Alterações nos lançamentos'),
    el('p', { class: 'section-desc' }, 'Erros, notas, CMV, nutricionista e fechamento do mês: os 20 registros mais recentes desta unidade. Mês fechado pelo dono não aceita alteração.'),
    lista);
}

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
