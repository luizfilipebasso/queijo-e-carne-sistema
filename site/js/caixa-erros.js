// Erros do dia dentro do "Fechar o caixa" (dono, 07/12/2026).
// A assistente cola o texto do fechamento que vem pelo WhatsApp (dono, 12/12/2026) ou envia o PDF da Saipos;
// a função ler-erros-caixa (IA) devolve os erros descritos nele.
// A lista é sempre conferida por ela antes de fechar. Ao fechar, o banco grava os totais em erros_diarios.
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { lerValor } from './caixa.js';

const BUCKET = 'rotina';
const LIMITE_MB = 20;
const SETORES = [['cozinha', 'Cozinha'], ['atendimento', 'Atendimento']];
const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const escrever = (v) => (v === null || v === undefined ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

async function abrir(caminho) {
  const aba = window.open('', '_blank');
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(caminho, 300);
  if (error || !data?.signedUrl) { aba?.close(); return avisar('Não foi possível abrir o PDF: ' + (error?.message ?? ''), 'erro'); }
  if (aba) aba.location.href = data.signedUrl; else window.location.href = data.signedUrl;
}

// Totais por setor de uma lista de erros.
export function totaisErros(erros) {
  const t = { cozinha: { qtd: 0, custo: 0 }, atendimento: { qtd: 0, custo: 0 } };
  for (const e of erros ?? []) if (t[e.setor]) { t[e.setor].qtd += 1; t[e.setor].custo = Math.round((t[e.setor].custo + Number(e.valor || 0)) * 100) / 100; }
  return t;
}

const resumoTotais = (erros) => {
  const t = totaisErros(erros);
  return SETORES.map(([id, nome]) => `${nome}: ${t[id].qtd} ${t[id].qtd === 1 ? 'erro' : 'erros'} (${brl(t[id].custo)})`).join(' · ');
};

// Bloco editável. Devolve { elemento, obter } — obter() dá { erros, semErros, pdf } ou { problema }.
export function blocoErros({ valores, lancado }) {
  const linhas = [];
  const lista = el('div', { class: 'ce-lista' });
  const totais = el('p', { class: 'ce-totais' });
  const semErros = el('input', { type: 'checkbox', checked: Boolean(valores.sem_erros) });

  const atualizarTotais = () => {
    const erros = linhas.map((l) => l.ler()).filter((e) => e);
    totais.textContent = erros.length ? resumoTotais(erros) : '';
    semErros.disabled = linhas.length > 0;
    if (linhas.length) semErros.checked = false;
  };

  const novaLinha = (e = {}) => {
    const setor = el('select', { class: 'form-input ce-setor', 'aria-label': 'Setor', onchange: atualizarTotais },
      el('option', { value: '' }, 'Setor'),
      SETORES.map(([id, nome]) => el('option', { value: id, selected: e.setor === id }, nome)));
    const descricao = el('input', { class: 'form-input ce-desc', type: 'text', maxLength: 300, value: e.descricao ?? '', placeholder: 'O que aconteceu', 'aria-label': 'O que aconteceu' });
    const valor = el('input', {
      class: 'form-input cx-input ce-valor', type: 'text', inputMode: 'decimal', autocomplete: 'off', value: escrever(e.valor), placeholder: '0,00', 'aria-label': 'Custo do erro',
      oninput: atualizarTotais, onblur: () => { const n = lerValor(valor.value); if (n !== null && !Number.isNaN(n)) valor.value = escrever(n); },
    });
    const linha = el('div', { class: 'ce-linha' + (e.duvida ? ' ce-duvida' : '') }, setor, descricao, valor);
    const item = {
      linha,
      ler: () => {
        const n = lerValor(valor.value);
        if (!setor.value && !descricao.value.trim() && (n === null || Number.isNaN(n))) return null;
        return { setor: setor.value, descricao: descricao.value.trim(), valor: n };
      },
      foco: () => (!setor.value ? setor : valor).focus(),
    };
    const apagar = el('button', {
      type: 'button', class: 'btn-link ce-apagar', 'aria-label': 'Tirar este erro',
      onclick: () => { linhas.splice(linhas.indexOf(item), 1); linha.remove(); atualizarTotais(); },
    }, 'Tirar');
    linha.append(apagar);
    if (e.duvida) linha.append(el('p', { class: 'ce-duvida-txt' }, `Confira: ${e.duvida}`));
    linhas.push(item);
    lista.append(linha);
    atualizarTotais();
    return item;
  };
  (valores.erros ?? []).forEach((e) => novaLinha(e));

  const elemento = el('fieldset', { class: 'cx-bloco ce' }, el('legend', {}, 'Erros do dia'),
    el('p', { class: 'cx-dica cx-dica-grupo' }, 'Cada erro com setor, o que aconteceu e o custo. Ao fechar o caixa, os totais vão para o Desempenho.'),
    lancado && el('p', { class: 'ce-lancado' }, `Já lançado para este dia: Cozinha ${lancado.erros_cozinha} (${brl(lancado.custo_cozinha)}) · Atendimento ${lancado.erros_atendimento} (${brl(lancado.custo_atendimento)}). Ao fechar o caixa, a lista abaixo substitui esses números.`),
    lista,
    el('button', { type: 'button', class: 'btn-link ce-incluir', onclick: () => novaLinha().foco() }, '+ Incluir um erro'),
    totais,
    el('label', { class: 'ce-sem' }, semErros, 'Nenhum erro neste dia'));

  const obter = () => {
    const erros = [];
    for (const l of linhas) {
      const e = l.ler();
      if (!e) continue;
      if (!e.setor) { l.foco(); return { problema: 'Escolha o setor de cada erro.' }; }
      if (e.valor === null || Number.isNaN(e.valor) || e.valor < 0) { l.foco(); return { problema: 'Digite o custo de cada erro (use 0,00 se não teve custo).' }; }
      erros.push(e);
    }
    return { erros, semErros: semErros.checked && !erros.length };
  };
  const preencher = (achados) => {
    linhas.splice(0).forEach((l) => l.linha.remove());
    achados.forEach((e) => novaLinha(e));
    if (!achados.length) semErros.checked = true;
    atualizarTotais();
  };
  return { elemento, obter, preencher, tem: () => linhas.some((l) => l.ler()) };
}

// Fechamento enviado pela equipe: o texto do WhatsApp colado aqui (jeito principal, dono 12/12/2026) ou o PDF da Saipos.
// Pede a leitura à IA (função ler-erros-caixa).
// aoLer(resposta) recebe { erros, retiradas, frees, entregadores, observacao } e decide o que preencher.
export const LIMITE_TEXTO = 20000;
export function blocoPdf({ ctx, dia, valores, aoLer }) {
  const unidade = ctx.unidade.codigo;
  let pdf = valores.pdf ?? null;
  const situacao = el('p', { class: 'cx-dica', role: 'status' });
  // Texto do WhatsApp
  const texto = el('textarea', {
    class: 'form-input rt-textarea ce-texto', rows: 7, maxLength: LIMITE_TEXTO, 'aria-label': 'Texto do fechamento',
    placeholder: 'Cole aqui o texto do fechamento que a atendente mandou no WhatsApp',
  });
  texto.value = valores.texto_fechamento ?? '';
  const botaoTexto = el('button', { type: 'button', class: 'btn-sec' }, 'Ler o texto');
  // PDF do fechamento da Saipos
  const nomePdf = el('span', { class: 'ce-pdf-nome' });
  const desenharPdf = () => { botaoLer.hidden = !pdf; nomePdf.replaceChildren(pdf
    ? el('button', { type: 'button', class: 'btn-link', onclick: () => abrir(pdf.caminho) }, pdf.nome)
    : 'Nenhum PDF enviado.'); };
  const arquivo = el('input', { type: 'file', accept: 'application/pdf', class: 'ce-arquivo', 'aria-label': 'PDF do fechamento da Saipos' });
  const botaoEnviar = el('button', { type: 'button', class: 'btn-sec' }, 'Enviar o PDF e ler');
  const botaoLer = el('button', { type: 'button', class: 'btn-link' }, 'Ler de novo');
  desenharPdf();

  const pedir = async (corpo, oque) => {
    situacao.textContent = `Lendo ${oque}… pode levar alguns segundos.`;
    botaoEnviar.disabled = true; botaoLer.disabled = true; botaoTexto.disabled = true;
    const { data, error } = await supabase.functions.invoke('ler-erros-caixa', { body: { unidade, dia, ...corpo } });
    botaoEnviar.disabled = false; botaoLer.disabled = false; botaoTexto.disabled = false;
    const msg = error ? (await error.context?.json?.().catch(() => null))?.erro ?? error.message : data?.erro;
    if (msg) { situacao.textContent = ''; return avisar(`Não foi possível ler ${oque}: ${msg} Preencha abaixo à mão.`, 'erro'); }
    situacao.textContent = aoLer(data) ?? '';
  };
  const ler = () => (pdf ? pedir({ caminho: pdf.caminho }, 'o PDF') : null);
  botaoLer.addEventListener('click', ler);
  botaoTexto.addEventListener('click', () => {
    const t = texto.value.trim();
    if (t.length < 20) { texto.focus(); return avisar('Cole o texto do fechamento antes de ler.', 'erro'); }
    pedir({ texto: t }, 'o texto');
  });
  botaoEnviar.addEventListener('click', () => arquivo.click());
  arquivo.addEventListener('change', async () => {
    const arq = arquivo.files?.[0];
    arquivo.value = '';
    if (!arq) return;
    if (arq.type !== 'application/pdf') return avisar('Envie o PDF do fechamento da Saipos.', 'erro');
    if (arq.size > LIMITE_MB * 1024 * 1024) return avisar(`O PDF passa de ${LIMITE_MB} MB.`, 'erro');
    const caminho = `${unidade}/${dia.slice(0, 7)}/caixa-${dia}-${crypto.randomUUID().slice(0, 8)}.pdf`;
    situacao.textContent = 'Enviando o PDF…';
    botaoEnviar.disabled = true;
    const { error } = await supabase.storage.from(BUCKET).upload(caminho, arq, { contentType: 'application/pdf', cacheControl: '60' });
    botaoEnviar.disabled = false;
    if (error) { situacao.textContent = ''; return avisar('Não foi possível enviar o PDF: ' + error.message, 'erro'); }
    pdf = { caminho, nome: arq.name };
    desenharPdf();
    await ler();
  });


  const elemento = el('fieldset', { class: 'cx-bloco ce' }, el('legend', {}, 'Fechamento enviado pela equipe'),
    el('p', { class: 'cx-dica cx-dica-grupo' }, 'Cole o texto do fechamento do WhatsApp e toque em "Ler o texto": o sistema lê os erros, as retiradas, os frees e os entregadores e preenche o caixa. Confira tudo antes de fechar.'),
    texto,
    el('div', { class: 'ce-pdf' }, botaoTexto),
    el('details', { class: 'ce-pdf-det', open: pdf ? true : null },
      el('summary', {}, 'Ou envie o PDF do fechamento da Saipos'),
      el('div', { class: 'ce-pdf' }, nomePdf, botaoEnviar, botaoLer, arquivo)),
    situacao);
  return { elemento, obter: () => ({ pdf, texto: texto.value.trim() || null }) };
}

// Lista só para ver (caixa fechado).
export function resumoErros(valores) {
  if (!valores?.erros && !valores?.sem_erros) return null;
  const erros = valores.erros ?? [];
  const nome = Object.fromEntries(SETORES);
  return el('div', { class: 'ce-resumo' },
    el('p', { class: 'cx-res-titulo' }, 'Erros do dia'),
    erros.length
      ? [el('ul', { class: 'ce-resumo-lista' }, erros.map((e) => el('li', {},
        el('span', {}, el('strong', {}, nome[e.setor] ?? e.setor), ' · ', e.descricao || '—'), el('span', { class: 'cx-num' }, brl(e.valor))))),
      el('p', { class: 'ce-totais' }, resumoTotais(erros))]
      : el('p', { class: 'cx-dica' }, 'Nenhum erro neste dia.'),
    valores.pdf && el('button', { type: 'button', class: 'btn-link', onclick: () => abrir(valores.pdf.caminho) }, 'Abrir o PDF do fechamento'),
    valores.texto_fechamento && el('details', { class: 'ce-pdf-det' }, el('summary', {}, 'Ver o texto do fechamento'),
      el('pre', { class: 'ce-texto-salvo' }, valores.texto_fechamento)));
}
