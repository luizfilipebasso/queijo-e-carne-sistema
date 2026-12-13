// Aba Documentos (dono e assistente administrativo; dono, 13/12/2026): documentos obrigatórios da unidade
// (vigilância, prefeitura, bombeiros, empresa, funcionários) com a cópia digitalizada, a data de realização,
// a de vencimento, a empresa/contato e observação. Faltando DIAS_AVISO dias ou menos para vencer (ou vencido),
// o documento aparece na Rotina do assistente (blocoDocumentosRotina) até a data de vencimento ser atualizada.
// Tabela documentos; arquivos no bucket privado "rotina", pasta <unidade>/documentos/.
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { cabecalho } from './painel.js';
import { hoje, somarDias } from './rotina-tarefas.js';

export const DIAS_AVISO = 10;
const BUCKET = 'rotina';
const LIMITE_MB = 20;
const CATEGORIAS = ['Vigilância Sanitária', 'Prefeitura', 'Bombeiros', 'Empresa', 'Funcionários', 'Outros'];

const dataBR = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const diasAte = (iso) => Math.round((Date.parse(iso + 'T12:00:00') - Date.parse(hoje() + 'T12:00:00')) / 86400000);

// Situação do vencimento: vencido, a vencer (até DIAS_AVISO dias), em dia ou sem data.
export function situacao(doc) {
  if (!doc.vencimento) return { tipo: 'sem', texto: 'Sem vencimento cadastrado' };
  const d = diasAte(doc.vencimento);
  if (d < 0) return { tipo: 'vencido', texto: `Venceu em ${dataBR(doc.vencimento)} (há ${-d} ${d === -1 ? 'dia' : 'dias'})` };
  if (d <= DIAS_AVISO) return { tipo: 'avencer', texto: d === 0 ? 'Vence hoje' : `Vence em ${d} ${d === 1 ? 'dia' : 'dias'} (${dataBR(doc.vencimento)})` };
  return { tipo: 'ok', texto: `Vence em ${dataBR(doc.vencimento)}` };
}
const SELO = { vencido: ['fora', 'Vencido'], avencer: ['avencer', 'Renovar'], ok: ['meta', 'Em dia'], sem: ['pending', 'Sem data'] };
const selo = (s) => el('span', { class: `kpi-status ${SELO[s.tipo][0]}` }, SELO[s.tipo][1]);

async function abrirArquivo(caminho) {
  const aba = window.open('', '_blank');
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(caminho, 300);
  if (error || !data?.signedUrl) {
    aba?.close();
    throw new Error(error?.message ?? 'Não foi possível abrir o arquivo.');
  }
  if (aba) aba.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}

async function enviarArquivo(unidade, docId, arq) {
  if (arq.size > LIMITE_MB * 1024 * 1024) throw new Error(`${arq.name} passa de ${LIMITE_MB} MB.`);
  const nomeLimpo = arq.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').slice(-60);
  const caminho = `${unidade}/documentos/${docId}-${crypto.randomUUID().slice(0, 8)}-${nomeLimpo}`;
  const { error } = await supabase.storage.from(BUCKET).upload(caminho, arq, { contentType: arq.type || undefined, cacheControl: '60' });
  if (error) throw new Error(`${arq.name}: ${error.message}`);
  return { caminho, nome: arq.name, enviado_em: new Date().toISOString() };
}

const botaoAbrir = (a, rotulo) => el('button', {
  type: 'button', class: 'btn-link',
  onclick: async () => { try { await abrirArquivo(a.caminho); } catch (e) { avisar(e.message, 'erro'); } },
}, rotulo ?? a.nome);

// Na Rotina do assistente: os documentos vencidos ou que vencem em até DIAS_AVISO dias. null se não há nenhum.
export async function blocoDocumentosRotina(ctx) {
  const { data, error } = await supabase.from('documentos').select('id, nome, categoria, vencimento')
    .eq('unidade', ctx.unidade.codigo).not('vencimento', 'is', null).lte('vencimento', somarDias(hoje(), DIAS_AVISO))
    .order('vencimento');
  if (error || !data?.length) return null;
  return el('div', { class: 'rt-grupo rt-grupo-atraso' },
    el('h3', { class: 'rt-grupo-titulo' }, `Documentos para renovar (${data.length})`),
    data.map((d) => el('a', { class: 'rt-item rt-atrasada doc-aviso', href: '#documentos' },
      el('span', { class: 'rt-nome' }, d.nome, el('span', { class: 'rt-ref' }, d.categoria)),
      el('span', { class: 'rt-prazo rt-prazo-atraso' }, situacao(d).texto))),
    el('p', { class: 'rt-legenda' }, 'Renove e atualize a data de vencimento (e a cópia) na aba Documentos; o aviso some sozinho.'));
}

export async function telaDocumentos(conteudo, ctx) {
  const unidade = ctx.unidade.codigo;
  const { data, error } = await supabase.from('documentos').select('*').eq('unidade', unidade).order('nome');
  if (error) {
    conteudo.append(el('section', {}, el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar os documentos: ' + error.message)));
    return;
  }
  const recarregar = () => { conteudo.replaceChildren(); telaDocumentos(conteudo, ctx); };
  const docs = data.map((d) => ({ ...d, sit: situacao(d) }));
  const conta = (tipo) => docs.filter((d) => d.sit.tipo === tipo).length;
  const semArquivo = docs.filter((d) => !d.arquivos?.length).length;

  // Formulário de um documento (editar). Novo arquivo entra como a cópia vigente; os anteriores ficam guardados.
  const formulario = (d, aoFechar) => {
    const campo = (rotulo, entrada) => el('label', { class: 'form-label' }, rotulo, entrada);
    const nome = el('input', { class: 'form-input', type: 'text', maxLength: 80, value: d.nome });
    const categoria = el('select', { class: 'form-input' }, CATEGORIAS.map((c) => el('option', { value: c, selected: c === d.categoria }, c)));
    const realizado = el('input', { class: 'form-input', type: 'date', value: d.realizado_em ?? '' });
    const vencimento = el('input', { class: 'form-input', type: 'date', value: d.vencimento ?? '' });
    const contato = el('input', { class: 'form-input', type: 'text', maxLength: 300, value: d.contato ?? '', placeholder: 'Empresa que faz, telefone' });
    const obs = el('textarea', { class: 'form-input rt-textarea', rows: 2, maxLength: 2000, placeholder: 'Ex.: renovar a cada 6 meses' }, d.observacao ?? '');
    const arquivo = el('input', { class: 'form-input', type: 'file', accept: 'application/pdf,image/*' });
    const salvar = el('button', { type: 'submit', class: 'btn-primary' }, 'Salvar');
    const situacaoTxt = el('p', { class: 'form-situacao', role: 'status' });
    const form = el('form', { class: 'doc-form' },
      el('div', { class: 'form-row-pair' }, campo('Nome', nome), campo('Categoria', categoria)),
      el('div', { class: 'form-row-pair' }, campo('Data de realização', realizado), campo('Data de vencimento', vencimento)),
      campo('Empresa / contato', contato),
      campo('Observação', obs),
      campo(d.arquivos?.length ? 'Trocar a cópia digitalizada (PDF ou foto, até 20 MB)' : 'Cópia digitalizada (PDF ou foto, até 20 MB)', arquivo),
      el('p', { class: 'rt-legenda' }, 'Sem vencimento (ex.: contrato social)? Deixe a data em branco.'),
      el('div', { class: 'rt-botoes' }, salvar, el('button', { type: 'button', class: 'btn-sec', onclick: aoFechar }, 'Cancelar')),
      situacaoTxt);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!nome.value.trim()) return avisar('Digite o nome do documento.', 'erro');
      if (realizado.value && vencimento.value && vencimento.value < realizado.value) {
        return avisar('O vencimento está antes da data de realização. Confira as datas.', 'erro');
      }
      salvar.disabled = true;
      try {
        const arquivos = [...(d.arquivos ?? [])];
        if (arquivo.files.length) {
          situacaoTxt.textContent = 'Enviando o arquivo…';
          arquivos.push(await enviarArquivo(unidade, d.id, arquivo.files[0]));
        }
        const { error: e } = await supabase.from('documentos').update({
          nome: nome.value.trim(), categoria: categoria.value,
          realizado_em: realizado.value || null, vencimento: vencimento.value || null,
          contato: contato.value.trim() || null, observacao: obs.value.trim() || null, arquivos,
        }).eq('id', d.id);
        if (e) throw new Error(e.code === '23505' ? 'Já existe um documento com esse nome nesta unidade.' : e.message);
        avisar(`${nome.value.trim()}: salvo.`);
        recarregar();
      } catch (e) {
        situacaoTxt.textContent = '';
        salvar.disabled = false;
        avisar('Não foi possível salvar: ' + e.message, 'erro');
      }
    });
    return form;
  };

  const linha = (d) => {
    const atual = d.arquivos?.at(-1);
    const anteriores = (d.arquivos ?? []).slice(0, -1).reverse();
    const corpo = el('div', { class: 'doc-corpo' },
      el('div', { class: 'doc-topo' },
        el('div', { class: 'doc-info' },
          el('p', { class: 'doc-nome' }, d.nome),
          el('p', { class: 'doc-meta' + (['vencido', 'avencer'].includes(d.sit.tipo) ? ' doc-meta-alerta' : '') }, d.sit.texto,
            d.realizado_em ? ` · realizado em ${dataBR(d.realizado_em)}` : '')),
        selo(d.sit)),
      (d.contato || d.observacao) && el('p', { class: 'doc-extra' }, [d.contato, d.observacao].filter(Boolean).join(' · ')),
      el('div', { class: 'doc-acoes' },
        atual ? botaoAbrir(atual, 'Abrir a cópia') : el('span', { class: 'doc-sem-arquivo' }, 'Sem cópia digitalizada'),
        el('button', { type: 'button', class: 'btn-sec', onclick: () => { item.replaceChildren(formulario(d, () => item.replaceChildren(corpo))); } }, 'Atualizar'),
        el('button', {
          type: 'button', class: 'btn-sec btn-perigo',
          onclick: async () => {
            if (!confirm(`Apagar "${d.nome}" da lista? As cópias enviadas continuam guardadas no sistema.`)) return;
            const { error: e } = await supabase.from('documentos').delete().eq('id', d.id);
            if (e) return avisar('Não foi possível apagar: ' + e.message, 'erro');
            avisar('Documento apagado da lista.');
            recarregar();
          },
        }, 'Apagar')),
      anteriores.length > 0 && el('details', { class: 'doc-antigos' },
        el('summary', {}, `Cópias anteriores (${anteriores.length})`),
        el('ul', { class: 'rt-anexos' }, anteriores.map((a) => el('li', {}, botaoAbrir(a, `${a.nome}${a.enviado_em ? ` · enviada em ${dataBR(a.enviado_em.slice(0, 10))}` : ''}`))))));
    const item = el('div', { class: 'doc-item doc-' + d.sit.tipo }, corpo);
    return item;
  };

  // Ordem: vencidos, a vencer, sem data, em dia (cada grupo pelo vencimento e pelo nome).
  const ORDEM = { vencido: 0, avencer: 1, sem: 2, ok: 3 };
  const ordenar = (a, b) => ORDEM[a.sit.tipo] - ORDEM[b.sit.tipo] || (a.vencimento ?? '').localeCompare(b.vencimento ?? '') || a.nome.localeCompare(b.nome, 'pt-BR');

  // Incluir um documento novo (nome + categoria); datas e cópia em seguida, no "Atualizar".
  const novoNome = el('input', { class: 'form-input', type: 'text', maxLength: 80, placeholder: 'Ex.: Licença ambiental' });
  const novaCategoria = el('select', { class: 'form-input' }, CATEGORIAS.map((c) => el('option', { value: c }, c)));
  const incluir = el('form', { class: 'qb-form' },
    el('label', { class: 'qb-campo' }, 'Nome', novoNome),
    el('label', { class: 'qb-campo' }, 'Categoria', novaCategoria),
    el('button', { type: 'submit', class: 'btn-sec btn-forte' }, 'Incluir'));
  incluir.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!novoNome.value.trim()) return avisar('Digite o nome do documento.', 'erro');
    const { error: e } = await supabase.from('documentos').insert({ unidade, nome: novoNome.value.trim(), categoria: novaCategoria.value });
    if (e) return avisar(e.code === '23505' ? 'Já existe um documento com esse nome nesta unidade.' : 'Não foi possível incluir: ' + e.message, 'erro');
    avisar('Documento incluído. Use "Atualizar" para as datas e a cópia.');
    recarregar();
  });

  const resumo = [
    conta('vencido') && `${conta('vencido')} vencido(s)`,
    conta('avencer') && `${conta('avencer')} para renovar em até ${DIAS_AVISO} dias`,
    conta('sem') && `${conta('sem')} sem data de vencimento`,
    semArquivo && `${semArquivo} sem cópia digitalizada`,
  ].filter(Boolean);

  conteudo.append(
    el('section', {},
      cabecalho(`Documentos · ${ctx.unidade.nome}`, null, 'planilha'),
      el('p', { class: 'section-desc' },
        `Documentos obrigatórios da unidade. Faltando ${DIAS_AVISO} dias ou menos para vencer, o documento aparece na Rotina do assistente até a data de vencimento ser atualizada.`),
      el('p', { class: 'aviso' + (conta('vencido') ? ' doc-resumo-alerta' : '') }, resumo.length ? resumo.join(' · ') : 'Todos os documentos em dia, com cópia.')),
    ...CATEGORIAS.map((c) => {
      const lista = docs.filter((d) => d.categoria === c).sort(ordenar);
      return lista.length > 0 && el('section', { class: 'doc-cat' },
        el('h2', { class: 'section-title' }, c),
        el('div', { class: 'doc-lista' }, lista.map(linha)));
    }).filter(Boolean),
    el('section', {},
      el('h2', { class: 'section-title' }, 'Incluir documento'),
      el('p', { class: 'section-desc' }, 'Para um documento que não está na lista.'),
      incluir),
  );
}
