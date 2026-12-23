// Aba Links importantes: atalhos da unidade (todos os cadastros).
// - Link (ex.: Planilha de consumos no Google Drive): campo "url". Dono, gerente e assistente administrativo incluem,
//   alteram e apagam pela própria aba (dono, 12/12/2026); o banco só deixa a equipe da unidade.
// - PDF guardado no sistema (Escala mensal, Guia de montagem): campo "arquivo"; dono e gerente enviam por aqui.
// - Relatórios da Nutricionista: os 2 PDFs do mês mais recente, enviados na Rotina (dono, 15/10/2026; antes em Lançamentos).
//   Desde 22/12/2026 (dono) também por aqui: dono, gerente e administrativo enviam ou trocam o relatório do mês atual
//   ou do anterior, com o mesmo formulário da Rotina (a IA lê a nota e a data; Salvar lança no Desempenho).
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { icone } from './icones.js';
import { cabecalho } from './painel.js';
import { abrirPdf, enviarPdf } from './documentos.js';
import { nomeMes } from './meses.js';
import { formLancamento, hojeBrasil } from './lancar.js';

export async function telaLinks(conteudo, ctx) {
  const unidade = ctx.unidade.codigo;
  const [{ data, error }, { data: visitas }] = await Promise.all([
    supabase.from('links_importantes').select('*').eq('unidade', unidade).order('ordem'),
    supabase.from('nutri_visitas').select('mes, visita, data_visita, arquivo')
      .eq('unidade', unidade).not('arquivo', 'is', null).order('mes', { ascending: false }).limit(2),
  ]);
  if (error) {
    conteudo.append(el('section', {}, el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar os links: ' + error.message)));
    return;
  }
  const podeEnviar = ['dono', 'gerente', 'administrativo'].includes(ctx.papel);

  const abrir = async (caminho) => {
    try { await abrirPdf(caminho); } catch (e) { avisar(e.message, 'erro'); }
  };

  // Linha clicável (ou "Em breve"), com botão de envio opcional ao lado.
  const linha = ({ titulo, nomeIcone, sub, acao, extra }) => {
    const corpo = [
      el('span', { class: 'link-icone' }, icone(nomeIcone)),
      el('span', { class: 'link-texto' }, el('span', { class: 'link-titulo' }, titulo), el('span', { class: 'link-sub' }, sub)),
    ];
    const item = acao
      ? (typeof acao === 'string'
        ? el('a', { class: 'link-item', href: acao, target: '_blank', rel: 'noopener noreferrer' }, ...corpo, icone('externo'))
        : el('button', { class: 'link-item', type: 'button', onclick: acao }, ...corpo, icone('externo')))
      : el('div', { class: 'link-item link-item-vazio', 'aria-disabled': 'true' }, ...corpo);
    return extra ? el('div', { class: 'link-com-envio' }, item, extra) : item;
  };

  const botaoEnviar = (l) => {
    const entrada = el('input', { type: 'file', accept: 'application/pdf', hidden: true });
    const botao = el('button', { class: 'btn-sec', type: 'button', onclick: () => entrada.click() }, l.arquivo_em ? 'Trocar PDF' : 'Enviar PDF');
    entrada.addEventListener('change', async () => {
      const arquivo = entrada.files?.[0];
      if (!arquivo) return;
      botao.disabled = true;
      botao.textContent = 'Enviando…';
      try {
        await enviarPdf(l.arquivo, arquivo);
        const { error: e } = await supabase.rpc('marcar_arquivo_enviado', { p_id: l.id });
        if (e) throw new Error(e.message);
        avisar(`${l.titulo}: PDF enviado.`);
        conteudo.replaceChildren();
        telaLinks(conteudo, ctx);
      } catch (e) {
        avisar('Não foi possível enviar: ' + e.message, 'erro');
        botao.disabled = false;
        botao.textContent = l.arquivo_em ? 'Trocar PDF' : 'Enviar PDF';
      }
    });
    return el('span', { class: 'link-envio' }, botao, entrada);
  };

  const recarregar = () => { conteudo.replaceChildren(); telaLinks(conteudo, ctx); };

  // Formulário de link (nome + endereço): novo (l = null) ou alterar um existente.
  const formularioLink = (l, aoCancelar) => {
    const nome = el('input', { class: 'form-input', type: 'text', maxLength: 60, value: l?.titulo ?? '', placeholder: 'Ex.: Planilha de consumos', 'aria-label': 'Nome do link' });
    const endereco = el('input', { class: 'form-input', type: 'url', value: l?.url ?? '', placeholder: 'https://…', 'aria-label': 'Endereço do link' });
    const salvar = el('button', { type: 'submit', class: 'btn-sec btn-forte' }, 'Salvar');
    const form = el('form', { class: 'link-form' },
      el('label', { class: 'form-label' }, 'Nome', nome),
      el('label', { class: 'form-label' }, 'Endereço (copie e cole o link)', endereco),
      el('div', { class: 'link-form-acoes' }, salvar,
        aoCancelar && el('button', { type: 'button', class: 'btn-sec', onclick: aoCancelar }, 'Cancelar')));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const titulo = nome.value.trim();
      const url = endereco.value.trim();
      if (!titulo) return avisar('Digite o nome do link.', 'erro');
      if (!/^https:\/\/\S+$/.test(url)) return avisar('O endereço precisa começar com https://', 'erro');
      salvar.disabled = true;
      const ordem = Math.max(0, ...data.map((x) => x.ordem)) + 1;
      const { error: e } = l
        ? await supabase.from('links_importantes').update({ titulo, url }).eq('id', l.id)
        : await supabase.from('links_importantes').insert({ unidade, titulo, url, icone: 'link', ordem });
      salvar.disabled = false;
      if (e) return avisar(e.code === '23505' ? 'Já existe um link com esse nome nesta unidade.' : 'Não foi possível salvar: ' + e.message, 'erro');
      avisar(l ? 'Link alterado.' : 'Link incluído.');
      recarregar();
    });
    return form;
  };

  // Botões Alterar e Apagar de um link (não PDF), para quem pode editar.
  const botoesLink = (l, lugar) => {
    const alterar = el('button', { type: 'button', class: 'btn-sec' }, 'Alterar');
    alterar.addEventListener('click', () => {
      const original = lugar.firstChild;
      const form = formularioLink(l, () => form.replaceWith(original));
      original.replaceWith(form);
    });
    const apagar = el('button', { type: 'button', class: 'btn-sec btn-perigo' }, 'Apagar');
    apagar.addEventListener('click', async () => {
      if (!confirm(`Apagar o link "${l.titulo}" desta unidade?`)) return;
      const { error: e } = await supabase.from('links_importantes').delete().eq('id', l.id);
      if (e) return avisar('Não foi possível apagar: ' + e.message, 'erro');
      avisar('Link apagado.');
      recarregar();
    });
    return el('span', { class: 'link-envio link-botoes' }, alterar, apagar);
  };

  const dataCurta = (iso) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
  const itens = data.map((l) => {
    if (l.arquivo) {
      return linha({
        titulo: l.titulo, nomeIcone: l.icone,
        sub: l.arquivo_em ? `Abrir PDF · atualizado em ${dataCurta(l.arquivo_em)}` : 'Em breve',
        acao: l.arquivo_em ? () => abrir(l.arquivo) : null,
        extra: podeEnviar ? botaoEnviar(l) : null,
      });
    }
    const sub = l.url ? (/drive\.google\.com|docs\.google\.com/.test(l.url) ? 'Abrir no Google Drive' : 'Abrir o link') : 'Em breve';
    const item = linha({ titulo: l.titulo, nomeIcone: l.icone, sub, acao: l.url || null });
    if (!podeEnviar) return item;
    const lugar = el('div', { class: 'link-com-envio' }, item);
    lugar.append(botoesLink(l, lugar));
    return lugar;
  });

  // Relatórios da Nutricionista: sempre as 2 visitas do mês mais recente com relatório enviado.
  const mesNutri = visitas?.[0]?.mes ?? null;
  for (const n of [1, 2]) {
    const v = visitas?.find((x) => x.mes === mesNutri && x.visita === n);
    itens.push(linha({
      titulo: `Relatório da Nutricionista — ${n}ª visita`, nomeIcone: 'planilha',
      sub: v ? `Abrir PDF · ${nomeMes(v.mes).toLowerCase()}` : 'Em breve',
      acao: v ? () => abrir(v.arquivo) : null,
    }));
  }

  conteudo.append(el('section', { class: 'sec-links' },
    cabecalho(`Links importantes · ${ctx.unidade.nome}`, null, 'link'),
    el('p', { class: 'section-desc' }, podeEnviar
      ? 'Toque para abrir. Os PDFs ficam guardados no sistema; use "Enviar PDF" para trocar. Os outros links você inclui, altera ou apaga aqui. Os relatórios da nutricionista você envia em "Enviar relatório da nutricionista" (ou na Rotina).'
      : 'Toque para abrir. Os PDFs abrem direto; a planilha abre no Google Drive com o mesmo e-mail que você usa aqui.'),
    el('div', { class: 'link-lista' }, itens),
    podeEnviar && el('details', { class: 'link-novo' },
      el('summary', { class: 'btn-sec' }, '+ Incluir link'),
      formularioLink(null, null)),
    podeEnviar && blocoNutri(ctx, recarregar),
  ));
}

// Enviar ou trocar o relatório da nutricionista (mês atual ou anterior, 1ª ou 2ª visita).
function blocoNutri(ctx, recarregar) {
  const atual = hojeBrasil().slice(0, 7) + '-01';
  const d = new Date(atual + 'T12:00:00'); d.setMonth(d.getMonth() - 1);
  const anterior = d.toISOString().slice(0, 7) + '-01';
  const mes = el('select', { class: 'form-input', 'aria-label': 'Mês do relatório' },
    el('option', { value: atual }, nomeMes(atual)), el('option', { value: anterior }, nomeMes(anterior)));
  const visita = el('select', { class: 'form-input', 'aria-label': 'Visita' },
    el('option', { value: '1' }, '1ª visita'), el('option', { value: '2' }, '2ª visita'));
  const lugar = el('div');
  const abrir = el('button', { type: 'button', class: 'btn-sec btn-forte' }, 'Abrir');
  abrir.addEventListener('click', async () => {
    lugar.replaceChildren(el('p', { class: 'et-carregando' }, 'Carregando…'));
    try {
      const form = await formLancamento({ ctx, tipo: 'nutri', referencia: mes.value, visita: Number(visita.value), aoSalvar: recarregar });
      lugar.replaceChildren(form);
    } catch (e) {
      lugar.replaceChildren(el('p', { class: 'aviso aviso-erro' }, 'Erro ao abrir: ' + e.message));
    }
  });
  return el('details', { class: 'link-novo' },
    el('summary', { class: 'btn-sec' }, 'Enviar relatório da nutricionista'),
    el('div', { class: 'form-row' }, mes, visita, abrir),
    lugar);
}
