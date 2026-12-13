// Aba Documentos (dono e assistente administrativo; dono, 13/12/2026): documentos obrigatórios da unidade
// (vigilância, prefeitura, bombeiros, empresa, funcionários) com a cópia digitalizada, a data de realização,
// a de vencimento, a empresa/contato e observação. Faltando DIAS_AVISO dias ou menos para vencer (ou vencido),
// o documento aparece na Rotina do assistente (blocoDocumentosRotina) até a data de vencimento ser atualizada.
// Tabela documentos; arquivos no bucket privado "rotina", pasta <unidade>/documentos/.
// Ao escolher o arquivo, ele já é enviado e a IA (função ler-validade-documento) sugere as datas; a pessoa confere e salva.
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
// Documento nominal (exames, cursos; dono, 13/12/2026): pessoas = [{nome, realizado_em, vencimento}]. O vencimento do
// documento passa a ser o da pessoa que vence primeiro, e a Rotina avisa por pessoa.
const chaveNome = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const menorVencimento = (pessoas) => pessoas.map((p) => p.vencimento).filter(Boolean).sort()[0] ?? null;
// Junta a leitura nova com a lista que já existe: mesmo nome atualiza as datas; nome novo entra.
function juntarPessoas(antigas, novas) {
  const lista = antigas.map((p) => ({ ...p }));
  for (const n of novas) {
    const igual = lista.find((p) => chaveNome(p.nome) === chaveNome(n.nome));
    if (igual) Object.assign(igual, { realizado_em: n.realizado_em ?? igual.realizado_em, vencimento: n.vencimento ?? igual.vencimento });
    else lista.push({ nome: n.nome, realizado_em: n.realizado_em ?? null, vencimento: n.vencimento ?? null });
  }
  return lista.sort((a, b) => chaveNome(a.nome).localeCompare(chaveNome(b.nome)));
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
  const { data, error } = await supabase.from('documentos').select('id, nome, categoria, vencimento, pessoas')
    .eq('unidade', ctx.unidade.codigo).not('vencimento', 'is', null).lte('vencimento', somarDias(hoje(), DIAS_AVISO))
    .order('vencimento');
  if (error || !data?.length) return null;
  // Documento nominal: uma linha por pessoa que vence em até DIAS_AVISO dias.
  const limite = somarDias(hoje(), DIAS_AVISO);
  const itens = data.flatMap((d) => (d.pessoas?.length
    ? d.pessoas.filter((p) => p.vencimento && p.vencimento <= limite).sort((a, b) => a.vencimento.localeCompare(b.vencimento))
      .map((p) => ({ titulo: `${d.nome} — ${p.nome}`, ref: d.categoria, texto: situacao(p).texto }))
    : [{ titulo: d.nome, ref: d.categoria, texto: situacao(d).texto }]));
  if (!itens.length) return null;
  return el('div', { class: 'rt-grupo rt-grupo-atraso' },
    el('h3', { class: 'rt-grupo-titulo' }, `Documentos para renovar (${itens.length})`),
    itens.map((i) => el('a', { class: 'rt-item rt-atrasada doc-aviso', href: '#documentos' },
      el('span', { class: 'rt-nome' }, i.titulo, el('span', { class: 'rt-ref' }, i.ref)),
      el('span', { class: 'rt-prazo rt-prazo-atraso' }, i.texto))),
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
    const leitura = el('div', { class: 'doc-leitura', role: 'status' });
    let pessoas = (d.pessoas ?? []).map((p) => ({ ...p }));
    const listaPessoas = el('div', { class: 'doc-pessoas-edit' });
    const desenharPessoas = () => {
      listaPessoas.replaceChildren(...pessoas.map((p, i) => {
        const n = el('input', { class: 'form-input', type: 'text', maxLength: 80, value: p.nome ?? '', placeholder: 'Nome', 'aria-label': 'Nome' });
        const r = el('input', { class: 'form-input', type: 'date', value: p.realizado_em ?? '', 'aria-label': `Realizado (${p.nome || 'pessoa'})` });
        const v = el('input', { class: 'form-input', type: 'date', value: p.vencimento ?? '', 'aria-label': `Vencimento (${p.nome || 'pessoa'})` });
        n.addEventListener('input', () => { p.nome = n.value; });
        r.addEventListener('change', () => { p.realizado_em = r.value || null; });
        v.addEventListener('change', () => { p.vencimento = v.value || null; });
        return el('div', { class: 'doc-pessoa-linha' }, n, r, v,
          el('button', { type: 'button', class: 'btn-sec btn-perigo', 'aria-label': 'Tirar', onclick: () => { pessoas.splice(i, 1); desenharPessoas(); } }, '×'));
      }));
    };
    desenharPessoas();
    // Arquivo escolhido: envia na hora e pede à IA as datas. O envio fica guardado para o Salvar.
    let enviado = null;
    arquivo.addEventListener('change', async () => {
      enviado = null;
      leitura.replaceChildren();
      const arq = arquivo.files[0];
      if (!arq) return;
      salvar.disabled = true;
      try {
        situacaoTxt.textContent = 'Enviando o arquivo…';
        const este = await enviarArquivo(unidade, d.id, arq);
        if (arquivo.files[0] !== arq) return; // trocou de arquivo no meio
        enviado = este;
        situacaoTxt.textContent = 'Lendo a validade do documento…';
        const { data: r, error: e } = await supabase.functions.invoke('ler-validade-documento', {
          body: { unidade, caminho: este.caminho, documento: nome.value.trim(), observacao: obs.value.trim() },
        });
        if (arquivo.files[0] !== arq) return;
        if (e || !r || r.erro) {
          leitura.replaceChildren(el('p', { class: 'doc-leitura-aviso' }, r?.erro ?? 'Não deu para ler a validade. Preencha as datas à mão.'));
        } else {
          if (r.realizado_em) realizado.value = r.realizado_em;
          if (r.vencimento) vencimento.value = r.vencimento;
          if (r.pessoas?.length) {
            pessoas = juntarPessoas(pessoas, r.pessoas);
            desenharPessoas();
            vencimento.value = menorVencimento(pessoas) ?? vencimento.value;
          }
          leitura.replaceChildren(...[
            el('p', {}, el('strong', {}, 'Lido pela IA: '), r.vencimento
              ? `vence em ${dataBR(r.vencimento)}${r.realizado_em ? `, realizado em ${dataBR(r.realizado_em)}` : ''}. Confira antes de salvar.`
              : 'não achei a validade no arquivo. Preencha a data de vencimento à mão.'),
            r.como && el('p', { class: 'rt-legenda' }, r.como),
            r.pessoas?.length > 0 && el('p', {}, `Documento com nome de pessoas: ${r.pessoas.map((p) => p.nome).join(', ')}. A validade de cada uma está na lista abaixo.`),
            r.duvida && el('p', { class: 'doc-leitura-aviso' }, 'Conferir: ' + r.duvida),
            r.outro_documento && el('p', { class: 'doc-leitura-aviso' }, `Este arquivo não parece ser "${nome.value.trim()}". Confira se escolheu o arquivo certo.`),
          ].filter(Boolean));
        }
      } catch (e) {
        leitura.replaceChildren(el('p', { class: 'doc-leitura-aviso' }, 'Não foi possível enviar: ' + e.message));
        arquivo.value = '';
      } finally {
        situacaoTxt.textContent = '';
        salvar.disabled = false;
      }
    });
    const form = el('form', { class: 'doc-form' },
      el('div', { class: 'form-row-pair' }, campo('Nome', nome), campo('Categoria', categoria)),
      el('div', { class: 'form-row-pair' }, campo('Data de realização', realizado), campo('Data de vencimento', vencimento)),
      campo('Empresa / contato', contato),
      campo('Observação', obs),
      campo(d.arquivos?.length ? 'Trocar a cópia digitalizada (PDF ou foto, até 20 MB)' : 'Cópia digitalizada (PDF ou foto, até 20 MB)', arquivo),
      el('p', { class: 'rt-legenda' }, 'Ao escolher o arquivo, o sistema lê e preenche as datas sozinho. Confira antes de salvar.'),
      leitura,
      el('p', { class: 'rt-legenda' }, 'Sem vencimento (ex.: contrato social)? Deixe a data em branco.'),
      el('div', { class: 'doc-pessoas-bloco' },
        el('p', { class: 'form-label' }, 'Validade por pessoa (exames e certificados com nome)'),
        el('p', { class: 'rt-legenda' }, 'Nome · realizado · vencimento. Com pessoas, o vencimento do documento é o de quem vence primeiro, e a Rotina avisa por pessoa.'),
        listaPessoas,
        el('button', { type: 'button', class: 'btn-sec', onclick: () => { pessoas.push({ nome: '', realizado_em: null, vencimento: null }); desenharPessoas(); } }, '+ Pessoa')),
      el('div', { class: 'rt-botoes' }, salvar, el('button', { type: 'button', class: 'btn-sec', onclick: aoFechar }, 'Cancelar')),
      situacaoTxt);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!nome.value.trim()) return avisar('Digite o nome do documento.', 'erro');
      if (realizado.value && vencimento.value && vencimento.value < realizado.value) {
        return avisar('O vencimento está antes da data de realização. Confira as datas.', 'erro');
      }
      const comNome = pessoas.filter((p) => p.nome?.trim()).map((p) => ({ nome: p.nome.trim(), realizado_em: p.realizado_em || null, vencimento: p.vencimento || null }));
      const venc = menorVencimento(comNome) ?? (vencimento.value || null);
      salvar.disabled = true;
      try {
        const arquivos = [...(d.arquivos ?? [])];
        if (arquivo.files.length) {
          if (!enviado) {
            situacaoTxt.textContent = 'Enviando o arquivo…';
            enviado = await enviarArquivo(unidade, d.id, arquivo.files[0]);
          }
          arquivos.push(enviado);
        }
        const { error: e } = await supabase.from('documentos').update({
          nome: nome.value.trim(), categoria: categoria.value,
          realizado_em: realizado.value || null, vencimento: venc, pessoas: comNome,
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
      d.pessoas?.length > 0 && el('ul', { class: 'doc-pessoas' }, [...d.pessoas]
        .sort((a, b) => (a.vencimento ?? '9999').localeCompare(b.vencimento ?? '9999'))
        .map((p) => { const sp = situacao(p); return el('li', { class: 'doc-pessoa doc-' + sp.tipo }, el('span', {}, p.nome), el('span', { class: 'doc-pessoa-data' }, sp.texto), selo(sp)); })),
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
