// Aba Rotina (assistente administrativo e dono; dono, 03/12/2026).
// - Hoje: as tarefas do dia (e as atrasadas), cada uma com o passo a passo, observação e anexos.
//   Marcar como feita grava quem fez e quando; o dono acompanha por aqui e pelo Histórico.
// - Caixas: os fechamentos do caixa do mês (caixa.js), para ver os anteriores ou fechar um atrasado.
// - Histórico: o que foi feito, por quem, quando, com observações e anexos; e as alterações nos lançamentos.
// Notas, CMV e nutricionista são lançados dentro das próprias tarefas (lancar.js; antes, aba Lançamentos).
// - Todas as tarefas: o manual da rotina (quando cada tarefa aparece e como fazer).
// As tarefas e as regras de dia ficam em rotina-tarefas.js; o banco guarda rotina_execucoes.
import { supabase } from './supabase.js';
import { el, avisar, primeiroNome } from './util.js';
import {
  TAREFAS, POR_ID, GRUPOS, INICIO_ROTINA, usarUnidade, tarefasAtivas, ocorrencias, ocorrenciasDoMes, rotuloReferencia,
  hoje, somarDias, diaSemana, nomeDia, dataCurta, dataLonga,
} from './rotina-tarefas.js';
import { painelCaixa, telaCaixas } from './caixa.js';
import { telaFolha } from './folha.js';
import { formLancamento, blocoAlteracoes } from './lancar.js';
import { blocoDocumentosRotina } from './obrigatorios.js';

const BUCKET = 'rotina';
const LIMITE_MB = 20;
const DIAS_ATRASO = 45; // até quantos dias para trás uma tarefa esquecida continua aparecendo

const chave = (tarefa, referencia) => `${tarefa}|${referencia}`;
const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const diaHora = (iso) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const maiuscula = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- Anexos ----------
async function abrirAnexo(caminho) {
  const aba = window.open('', '_blank');
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(caminho, 300);
  if (error || !data?.signedUrl) {
    aba?.close();
    throw new Error(error?.message ?? 'Não foi possível abrir o anexo.');
  }
  if (aba) aba.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}

async function enviarAnexos(unidade, tarefa, referencia, arquivos) {
  const enviados = [];
  for (const arq of arquivos) {
    if (arq.size > LIMITE_MB * 1024 * 1024) throw new Error(`${arq.name} passa de ${LIMITE_MB} MB.`);
    const nomeLimpo = arq.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').slice(-60);
    const caminho = `${unidade}/${referencia.slice(0, 7)}/${tarefa}-${referencia}-${crypto.randomUUID().slice(0, 8)}-${nomeLimpo}`;
    const { error } = await supabase.storage.from(BUCKET).upload(caminho, arq, { contentType: arq.type || undefined, cacheControl: '60' });
    if (error) throw new Error(`${arq.name}: ${error.message}`);
    enviados.push({ caminho, nome: arq.name });
  }
  return enviados;
}

function listaAnexos(arquivos) {
  if (!arquivos?.length) return null;
  return el('ul', { class: 'rt-anexos' }, arquivos.map((a) => el('li', {},
    el('button', {
      type: 'button', class: 'btn-link',
      onclick: async () => { try { await abrirAnexo(a.caminho); } catch (e) { avisar(e.message, 'erro'); } },
    }, a.nome))));
}

// ---------- Uma tarefa (linha que abre com o passo a passo) ----------
function itemTarefa({ ctx, o, exec, aoMudar, atrasada, mostrarRef = true }) {
  const t = o.tarefa;
  const feita = Boolean(exec);
  const ref = mostrarRef ? rotuloReferencia(o) : '';
  const painelId = `rt-${t.id}-${o.referencia}-${Math.random().toString(36).slice(2, 7)}`;

  let lado;
  if (feita) {
    lado = el('span', { class: 'rt-quem' },
      exec.status === 'nao_se_aplica' ? 'Não se aplica' : 'Feita',
      ` por ${primeiroNome(exec.feita_por_nome) || '—'}, ${exec.feita_em.slice(0, 10) === hoje() ? 'às ' + hora(exec.feita_em) : diaHora(exec.feita_em)}`);
  } else if (atrasada) {
    lado = el('span', { class: 'rt-prazo rt-prazo-atraso' }, t.regra === 'no_mes' ? `Era até ${dataCurta(o.prazo)}` : `Era para ${nomeDia(o.mostrar)}, ${dataCurta(o.mostrar)}`);
  } else if (t.prazo) {
    lado = el('span', { class: 'rt-prazo' }, `Até ${t.prazo}`);
  } else if (o.prazo !== o.mostrar) {
    lado = el('span', { class: 'rt-prazo' }, `Prazo ${dataCurta(o.prazo)}`);
  }

  const cabeca = el('button', { type: 'button', class: 'rt-cabeca', 'aria-expanded': 'false', 'aria-controls': painelId },
    el('span', { class: 'rt-marca', 'aria-hidden': 'true' }),
    el('span', { class: 'rt-nome' }, t.titulo, ref && el('span', { class: 'rt-ref' }, ref)),
    lado);

  const painel = el('div', { class: 'rt-painel', id: painelId, hidden: true });
  const item = el('div', {
    class: 'rt-item' + (feita ? (exec.status === 'nao_se_aplica' ? ' rt-na' : ' rt-feita') : '') + (atrasada ? ' rt-atrasada' : ''),
  }, cabeca, painel);

  let montado = false;
  cabeca.addEventListener('click', () => {
    const abrir = painel.hidden;
    painel.hidden = !abrir;
    cabeca.setAttribute('aria-expanded', String(abrir));
    if (abrir && !montado) { montarPainel(); montado = true; }
  });

  function montarPainel() {
    // Fechar o caixa: a tela de fechamento no lugar de "Marcar como feita" (fechar marca a tarefa).
    if (t.id === 'fechar-caixa' && exec?.status !== 'nao_se_aplica') {
      painel.append(el('details', { class: 'rt-passos-det' }, el('summary', {}, 'Passo a passo'),
        el('ol', { class: 'rt-passos' }, t.passos.map((p) => el('li', {}, p)))));
      const lugar = el('div');
      painel.append(lugar);
      painelCaixa({ ctx, dia: o.referencia, aoMudar }).then((c) => lugar.append(c));
      if (!feita) {
        painel.append(el('details', { class: 'rt-passos-det rt-na-det' },
          el('summary', {}, 'A loja não abriu neste dia?'),
          formularioConclusao({ ctx, tarefa: t, referencia: o.referencia, aoMudar, soNaoSeAplica: true })));
      }
      return;
    }
    // Notas, CMV e nutricionista: o formulário do lançamento; salvar marca a tarefa (gatilho no banco).
    if (t.lancamento && exec?.status !== 'nao_se_aplica') {
      painel.append(el('details', { class: 'rt-passos-det' }, el('summary', {}, 'Passo a passo'),
        el('ol', { class: 'rt-passos' }, t.passos.map((p) => el('li', {}, p)))));
      const lugar = el('div');
      painel.append(lugar);
      formLancamento({ ctx, tipo: t.lancamento, referencia: o.referencia, visita: t.visita, aoSalvar: aoMudar })
        .then((f) => lugar.append(f))
        .catch((e) => lugar.append(el('p', { class: 'aviso aviso-erro' }, 'Erro ao abrir o lançamento: ' + e.message)));
      if (!feita) {
        painel.append(el('details', { class: 'rt-passos-det rt-na-det' },
          el('summary', {}, t.lancamento === 'nutri' ? 'Não houve relatório neste mês?' : 'Não se aplica?'),
          formularioConclusao({ ctx, tarefa: t, referencia: o.referencia, aoMudar, soNaoSeAplica: true })));
      }
      return;
    }
    painel.append(el('ol', { class: 'rt-passos' }, t.passos.map((p) => el('li', {}, p))));
    if (t.aba) {
      painel.append(el('a', { class: 'btn-sec rt-atalho', href: '#' + t.aba[0] }, t.aba[1]));
    }
    if (feita) {
      // append escreveria "null"/"false" na tela para o que não existe: fica de fora antes.
      painel.append(...[
        exec.observacao && el('p', { class: 'rt-obs' }, exec.observacao),
        listaAnexos(exec.arquivos),
      ].filter(Boolean));
      const podeDesfazer = ctx.papel === 'dono' || exec.feita_por === ctx.eu.id;
      if (podeDesfazer) {
        painel.append(el('button', {
          type: 'button', class: 'btn-sec rt-desfazer',
          onclick: async (e) => {
            if (!confirm(`Desfazer "${t.titulo}"? A marcação some, mas fica registrada no histórico.`)) return;
            e.target.disabled = true;
            const { error } = await supabase.from('rotina_execucoes').delete().eq('id', exec.id);
            if (error) { e.target.disabled = false; return avisar('Não foi possível desfazer: ' + error.message, 'erro'); }
            avisar('Marcação desfeita.');
            aoMudar();
          },
        }, 'Desfazer'));
      }
      return;
    }
    painel.append(formularioConclusao({ ctx, tarefa: t, referencia: o.referencia, aoMudar }));
  }
  return item;
}

// Observação + anexos + "Marcar como feita" / "Não se aplica". Também usado nas tarefas "quando acontecer".
function formularioConclusao({ ctx, tarefa, referencia, aoMudar, sobDemanda = false, soNaoSeAplica = false }) {
  const unidade = ctx.unidade.codigo;
  const dataEntrada = sobDemanda && el('input', { class: 'form-input', type: 'date', value: hoje(), max: hoje() });
  const obs = el('textarea', {
    class: 'form-input rt-textarea', rows: 3, maxLength: 2000,
    placeholder: sobDemanda ? 'O que aconteceu (nomes, dias, valores)' : soNaoSeAplica ? 'Por que não houve caixa (ex.: loja fechada no feriado)' : 'Observação (opcional; obrigatória em "Não se aplica")',
  });
  const arquivos = el('input', { class: 'form-input', type: 'file', multiple: true, accept: 'application/pdf,image/*' });
  const situacao = el('p', { class: 'form-situacao', role: 'status' });
  const botaoFeita = el('button', { type: 'submit', class: 'btn-primary' }, sobDemanda ? 'Registrar' : 'Marcar como feita');
  const botaoNA = !sobDemanda && el('button', { type: 'button', class: 'btn-sec' }, 'Não se aplica');

  const salvar = async (status) => {
    const ref = sobDemanda ? dataEntrada.value : referencia;
    if (!ref) return avisar('Escolha a data.', 'erro');
    if (status === 'nao_se_aplica' && !obs.value.trim()) {
      obs.focus();
      return avisar('Escreva na observação por que não se aplica (ex.: loja fechada).', 'erro');
    }
    if (sobDemanda && !obs.value.trim() && !arquivos.files.length) {
      obs.focus();
      return avisar('Escreva o que aconteceu ou anexe um arquivo.', 'erro');
    }
    botaoFeita.disabled = true;
    if (botaoNA) botaoNA.disabled = true;
    situacao.textContent = arquivos.files.length ? 'Enviando anexos…' : 'Salvando…';
    try {
      const anexos = await enviarAnexos(unidade, tarefa.id, ref, [...arquivos.files]);
      const { error } = await supabase.from('rotina_execucoes').insert({
        unidade, tarefa: tarefa.id, referencia: ref, sob_demanda: sobDemanda, status,
        observacao: obs.value.trim() || null, arquivos: anexos,
      });
      if (error) throw new Error(error.code === '23505' ? 'Alguém já marcou esta tarefa. Atualize a página.' : error.message);
      avisar(sobDemanda ? `${tarefa.titulo}: registrado.` : status === 'feita' ? `${tarefa.titulo}: feita.` : `${tarefa.titulo}: marcada como "não se aplica".`);
      aoMudar();
    } catch (e) {
      situacao.textContent = '';
      botaoFeita.disabled = false;
      if (botaoNA) botaoNA.disabled = false;
      avisar('Não foi possível salvar: ' + e.message, 'erro');
    }
  };
  botaoNA?.addEventListener('click', () => salvar('nao_se_aplica'));

  return el('form', { class: 'rt-form', onsubmit: (e) => { e.preventDefault(); salvar('feita'); } },
    dataEntrada && el('label', { class: 'form-label' }, 'Data', dataEntrada),
    el('label', { class: 'form-label' }, sobDemanda ? 'O que aconteceu' : 'Observação', obs),
    el('label', { class: 'form-label' }, 'Anexos (PDF ou foto, até 20 MB cada)', arquivos),
    el('div', { class: 'rt-botoes' }, !soNaoSeAplica && botaoFeita, botaoNA),
    situacao);
}

// ---------- Hoje ----------
async function telaHoje(alvo, ctx, recarregar) {
  const unidade = ctx.unidade.codigo;
  const dia = hoje();
  const inicioAtraso = [somarDias(dia, -DIAS_ATRASO), INICIO_ROTINA].sort()[1];
  const segunda = somarDias(dia, -((diaSemana(dia) + 6) % 7));
  const sexta = somarDias(segunda, 4);
  const proxDe = somarDias(dia, 1);
  const proxAte = somarDias(dia, 10);

  const de = [inicioAtraso, segunda].sort()[0];
  // Tarefas sem dia fixo (nutricionista): as deste mês e as do mês passado que ficaram sem fazer.
  const mesAtual = dia.slice(0, 8) + '01';
  const mesPassado = somarDias(mesAtual, -1).slice(0, 8) + '01';
  // Documentos que vencem em até 10 dias (ou vencidos): aviso no topo até a data ser atualizada (dono, 13/12/2026).
  const avisoDocumentos = blocoDocumentosRotina(ctx);
  const { data: execs, error } = await supabase.from('rotina_execucoes').select('*')
    .eq('unidade', unidade).eq('sob_demanda', false)
    .gte('referencia', [somarDias(de, -3), mesPassado].sort()[0]).lte('referencia', somarDias(proxAte, 31));
  if (error) {
    alvo.append(el('section', {}, el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar a rotina: ' + error.message)));
    return;
  }
  const feitas = new Map((execs ?? []).map((x) => [chave(x.tarefa, x.referencia), x]));
  const exec = (o) => feitas.get(chave(o.tarefa.id, o.referencia)) ?? null;

  const deHoje = ocorrencias(dia, dia);
  const atrasadas = inicioAtraso <= somarDias(dia, -1)
    ? ocorrencias(inicioAtraso, somarDias(dia, -1)).filter((o) => !exec(o) && o.prazo < dia)
    : [];
  const doMes = ocorrenciasDoMes(mesAtual);
  if (somarDias(mesAtual, -1) >= INICIO_ROTINA) atrasadas.push(...ocorrenciasDoMes(mesPassado).filter((o) => !exec(o)));
  const pendentesHoje = deHoje.filter((o) => !exec(o)).length;

  // Tarefas de hoje: as do caixa agrupadas pelo dia do caixa; as outras num grupo só.
  const grupos = new Map();
  for (const o of deHoje) {
    const nome = o.tarefa.regra === 'caixa' ? `Caixa de ${nomeDia(o.referencia)}, ${dataCurta(o.referencia)}` : 'Outras tarefas de hoje';
    if (!grupos.has(nome)) grupos.set(nome, []);
    grupos.get(nome).push(o);
  }

  const resumo = deHoje.length
    ? (pendentesHoje ? `${deHoje.length - pendentesHoje} de ${deHoje.length} feitas` : `Todas as ${deHoje.length} tarefas de hoje estão feitas`)
    : 'Nenhuma tarefa marcada para hoje';

  const docs = await avisoDocumentos;
  const principal = el('section', { class: 'rt-hoje' },
    el('div', { class: 'rt-topo' },
      el('h2', { class: 'rt-dia' }, `${maiuscula(nomeDia(dia))}, ${dataLonga(dia)}`),
      el('p', { class: 'rt-resumo' + (deHoje.length && !pendentesHoje ? ' rt-resumo-ok' : '') }, resumo)),
    dia < INICIO_ROTINA && el('p', { class: 'aviso rt-aviso' },
      `A rotina passa a contar em ${dataCurta(INICIO_ROTINA)}. Até lá nada aparece como atrasado.`),
    docs,
    atrasadas.length > 0 && el('div', { class: 'rt-grupo rt-grupo-atraso' },
      el('h3', { class: 'rt-grupo-titulo' }, `Atrasadas (${atrasadas.length})`),
      atrasadas.map((o) => itemTarefa({ ctx, o, exec: null, aoMudar: recarregar, atrasada: true }))),
    [...grupos].map(([nome, lista]) => el('div', { class: 'rt-grupo' },
      el('h3', { class: 'rt-grupo-titulo' }, nome),
      lista.map((o) => itemTarefa({ ctx, o, exec: exec(o), aoMudar: recarregar, mostrarRef: o.tarefa.regra !== 'caixa' })))),
    el('div', { class: 'rt-grupo' },
      el('h3', { class: 'rt-grupo-titulo' }, 'Neste mês, sem dia fixo'),
      doMes.map((o) => itemTarefa({ ctx, o, exec: exec(o), aoMudar: recarregar, mostrarRef: false }))),
    !deHoje.length && !atrasadas.length && el('p', { class: 'rt-vazio' },
      [0, 6].includes(diaSemana(dia)) ? 'Fim de semana: a rotina volta na segunda.' : 'Sem tarefas para hoje. Veja ao lado o que vem nos próximos dias.'),
  );

  // Esta semana: de segunda a sexta, quantas feitas de quantas.
  const semana = el('section', { class: 'rt-semana-sec' },
    el('h3', { class: 'rt-lado-titulo' }, 'Esta semana'),
    el('ol', { class: 'rt-semana' }, [0, 1, 2, 3, 4].map((i) => {
      const d = somarDias(segunda, i);
      const lista = d < INICIO_ROTINA && d < dia ? [] : ocorrencias(d, d);
      const ok = lista.filter((o) => exec(o)).length;
      const estado = d === dia ? ' rt-dia-hoje' : d < dia ? (ok < lista.length ? ' rt-dia-falta' : ' rt-dia-ok') : '';
      return el('li', { class: 'rt-semana-dia' + estado, 'aria-current': d === dia ? 'date' : null },
        el('span', { class: 'rt-semana-nome' }, nomeDia(d).slice(0, 3)),
        el('span', { class: 'rt-semana-data' }, dataCurta(d)),
        el('span', { class: 'rt-semana-conta' }, lista.length ? `${ok}/${lista.length}` : '—'));
    })),
    el('p', { class: 'rt-legenda' }, `Feitas / tarefas do dia, de ${dataCurta(segunda)} a ${dataCurta(sexta)}.`));

  // Próximos dias: o que não é do caixa (semanais e mensais), para se programar.
  const proximas = ocorrencias(proxDe, proxAte).filter((o) => o.tarefa.regra !== 'caixa' && !exec(o)).slice(0, 8);
  const proximos = el('section', {},
    el('h3', { class: 'rt-lado-titulo' }, 'Próximos dias'),
    proximas.length
      ? el('ul', { class: 'rt-proximas' }, proximas.map((o) => {
        const ref = rotuloReferencia(o);
        return el('li', {},
          el('span', { class: 'rt-proxima-dia' }, `${nomeDia(o.mostrar).slice(0, 3)} ${dataCurta(o.mostrar)}`),
          el('span', {}, o.tarefa.titulo, ref && el('span', { class: 'rt-ref' }, ref)));
      }))
      : el('p', { class: 'rt-legenda' }, 'Nada além das tarefas de todo dia.'));

  // Quando acontecer: registrar na hora.
  const demanda = el('section', {},
    el('h3', { class: 'rt-lado-titulo' }, 'Quando acontecer'),
    el('div', { class: 'rt-demandas' }, tarefasAtivas().filter((t) => t.regra === 'demanda').map((t) => {
      const corpo = el('div', { class: 'rt-painel', hidden: true });
      let montado = false;
      const botao = el('button', {
        type: 'button', class: 'rt-demanda', 'aria-expanded': 'false',
        onclick: () => {
          const abrir = corpo.hidden;
          corpo.hidden = !abrir;
          botao.setAttribute('aria-expanded', String(abrir));
          if (abrir && !montado) {
            corpo.append(...[
              el('p', { class: 'rt-legenda' }, t.quando),
              el('ol', { class: 'rt-passos' }, t.passos.map((p) => el('li', {}, p))),
              t.aba && el('a', { class: 'btn-sec rt-atalho', href: '#' + t.aba[0] }, t.aba[1]),
              formularioConclusao({ ctx, tarefa: t, referencia: dia, aoMudar: recarregar, sobDemanda: true }),
            ].filter(Boolean));
            montado = true;
          }
        },
      }, t.titulo);
      return el('div', { class: 'rt-demanda-item' }, botao, corpo);
    })));

  alvo.append(el('div', { class: 'rt-grade' }, principal, el('div', { class: 'rt-lado' }, semana, proximos, demanda)));
}

// ---------- Histórico ----------
async function telaHistorico(alvo, ctx) {
  const unidade = ctx.unidade.codigo;
  const filtro = el('select', { class: 'form-input rt-filtro', 'aria-label': 'Tarefa' },
    el('option', { value: '' }, 'Todas as tarefas'),
    TAREFAS.map((t) => el('option', { value: t.id }, t.titulo)));
  const lista = el('div', { class: 'rt-hist' });
  const carregar = async () => {
    lista.replaceChildren(el('p', { class: 'et-carregando' }, 'Carregando…'));
    let q = supabase.from('rotina_execucoes').select('*').eq('unidade', unidade);
    if (filtro.value) q = q.eq('tarefa', filtro.value);
    const { data, error } = await q.order('feita_em', { ascending: false }).limit(100);
    if (error) return lista.replaceChildren(el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar: ' + error.message));
    if (!data?.length) return lista.replaceChildren(el('p', { class: 'rt-vazio' }, 'Nada registrado ainda.'));
    lista.replaceChildren(...data.map((x) => {
      const t = POR_ID[x.tarefa];
      const o = { tarefa: t ?? { regra: 'demanda' }, referencia: x.referencia, mostrar: x.referencia };
      const ref = t?.regra === 'demanda' ? `em ${dataCurta(x.referencia)}` : (rotuloReferencia(o) || dataCurta(x.referencia));
      return el('article', { class: 'rt-hist-item' + (x.status === 'nao_se_aplica' ? ' rt-na' : ' rt-feita') },
        el('span', { class: 'rt-marca', 'aria-hidden': 'true' }),
        el('div', { class: 'rt-hist-corpo' },
          el('p', { class: 'rt-hist-titulo' }, t?.titulo ?? x.tarefa, el('span', { class: 'rt-ref' }, ref)),
          el('p', { class: 'rt-hist-meta' },
            `${x.status === 'nao_se_aplica' ? 'Não se aplica' : 'Feita'} por ${x.feita_por_nome ?? '—'} em ${diaHora(x.feita_em)}`),
          x.observacao && el('p', { class: 'rt-obs' }, x.observacao),
          listaAnexos(x.arquivos)));
    }));
  };
  filtro.addEventListener('change', carregar);
  alvo.append(el('section', {},
    el('div', { class: 'rt-hist-topo' },
      el('div', {},
        el('h2', { class: 'section-title' }, 'Histórico da rotina'),
        el('p', { class: 'section-desc' }, 'Os 100 registros mais recentes desta unidade, do mais novo para o mais antigo.')),
      filtro),
    lista),
  blocoAlteracoes(ctx));
  carregar();
}

// ---------- Todas as tarefas (manual) ----------
function telaManual(alvo) {
  alvo.append(...GRUPOS.map((g) => el('section', { class: 'rt-manual' },
    el('h2', { class: 'section-title' }, g),
    tarefasAtivas().filter((t) => t.grupo === g).map((t) => el('details', { class: 'rt-manual-item' },
      el('summary', {}, el('span', { class: 'rt-nome' }, t.titulo, el('span', { class: 'rt-ref' }, t.quando))),
      el('ol', { class: 'rt-passos' }, t.passos.map((p) => el('li', {}, p))))))));
}

// ---------- Aba ----------
const PARTES = [['hoje', 'Hoje'], ['caixas', 'Caixas'], ['folha', 'Variáveis da folha'], ['historico', 'Histórico'], ['manual', 'Todas as tarefas']];

export function telaRotina(conteudo, ctx, parte = 'hoje') {
  usarUnidade(ctx.unidade.codigo);
  const alvo = el('div');
  const desenhar = (p) => {
    parte = p;
    botoes.forEach((b) => b.classList.toggle('active', b.dataset.sub === p));
    alvo.replaceChildren();
    if (p === 'hoje') telaHoje(alvo, ctx, () => desenhar('hoje'));
    else if (p === 'caixas') telaCaixas(alvo, ctx);
    else if (p === 'folha') telaFolha(alvo, ctx);
    else if (p === 'historico') telaHistorico(alvo, ctx);
    else telaManual(alvo);
  };
  const botoes = PARTES.map(([id, rotulo]) => el('button', { type: 'button', 'data-sub': id, onclick: () => desenhar(id) }, rotulo));
  conteudo.append(el('div', { class: 'et-subtabs', role: 'tablist', 'aria-label': 'Partes da rotina' }, botoes), alvo);
  desenhar(parte);
}
