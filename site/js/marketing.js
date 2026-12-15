// Aba Marketing (dono; 15/12/2026): esqueleto do módulo de marketing (plano no Google Doc do dono).
// Por enquanto só o dono vê (regras do banco); o assistente de marketing ganha acesso depois. Tudo por unidade.
// Partes:
// - Planejamento: posts do mês (reels, posts, stories, campanhas, ações) com frente, status e material; ritmo da semana
//   (meta: reels todo dia e 2 a 3 posts por semana) e as datas comemorativas do mês.
// - Datas: datas comemorativas dos próximos 12 meses; as "grandes" pedem material com antecedência (ANTECEDENCIA dias).
// - Materiais: banco de imagens e vídeos (os arquivos ficam no Google Drive; aqui só o link).
// - Gastos: orçamento do mês por frente e gastos (online e offline).
// - Resultados: gasto do mês ao lado das vendas. Clientes novos e métricas do Instagram (API da Meta) virão depois.
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { cabecalho } from './painel.js';
import { lerValor } from './caixa.js';
import { nomeMes } from './meses.js';
import { hoje, somarDias } from './rotina-tarefas.js';

export const FRENTES = [
  'Instagram e Facebook (Meta)', 'WhatsApp (Alloy)', 'Aniversariantes', 'Google Ads', 'TikTok', 'Mídia offline',
  'Panfletagem', 'Patrocínios', 'Eventos próprios', 'Ações em datas', 'Rádio', 'Google Meu Negócio',
  'Plataformas (iFood e outras)', 'Influenciadores', 'Outros',
];
const TIPOS = [['reels', 'Reels'], ['post', 'Post'], ['story', 'Story'], ['campanha', 'Campanha'], ['acao', 'Ação']];
const STATUS = [['ideia', 'Ideia'], ['producao', 'Em produção'], ['agendado', 'Agendado'], ['publicado', 'Publicado'], ['cancelado', 'Cancelado']];
const TIPOS_MATERIAL = [['foto', 'Foto'], ['video', 'Vídeo'], ['arte', 'Arte'], ['outro', 'Outro']];
const META_POSTS_SEMANA = 2;
const ANTECEDENCIA = 45;

const nome = (lista, id) => lista.find(([k]) => k === id)?.[1] ?? id;
const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const centavos = (v) => Math.round(Number(v || 0) * 100) / 100;
const dataBR = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const fimDoMes = (mes01) => somarDias(somarDias(mes01, 32).slice(0, 7) + '-01', -1);
const diaSemana = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
const campo = (rotulo, entrada) => el('label', { class: 'qb-campo' }, rotulo, entrada);
const opcoes = (lista, atual) => lista.map(([v, n]) => el('option', { value: v, selected: v === atual }, n));
const erroTela = (alvo, e) => alvo.append(el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar: ' + e.message));
const botaoApagar = (rotulo, acao) => el('button', {
  type: 'button', class: 'btn-link', 'aria-label': `Apagar ${rotulo}`,
  onclick: async () => {
    if (!confirm(`Apagar "${rotulo}"?`)) return;
    const { error } = await acao();
    if (error) avisar('Não foi possível apagar: ' + error.message, 'erro');
  },
}, 'Apagar');

// Semanas (segunda a domingo) que tocam o mês, com a contagem de reels e posts (função pura, usada no teste).
export function ritmoDasSemanas(posts, mes01) {
  const fim = fimDoMes(mes01);
  let seg = somarDias(mes01, -((new Date(mes01 + 'T12:00:00').getDay() + 6) % 7));
  const semanas = [];
  while (seg <= fim) {
    const dom = somarDias(seg, 6);
    const daSemana = posts.filter((p) => p.data >= seg && p.data <= dom && p.status !== 'cancelado');
    semanas.push({
      inicio: seg, fim: dom,
      reelsDias: new Set(daSemana.filter((p) => p.tipo === 'reels').map((p) => p.data)).size,
      posts: daSemana.filter((p) => p.tipo === 'post').length,
    });
    seg = somarDias(seg, 7);
  }
  return semanas;
}

// ----- Planejamento -----
async function telaPlanejamento(alvo, ctx, recarregar) {
  const unidade = ctx.unidade.codigo, mes = ctx.mes, fim = fimDoMes(mes);
  const semanaIni = somarDias(mes, -7), semanaFim = somarDias(fim, 7);
  const [postsR, datasR, matR] = await Promise.all([
    supabase.from('mkt_posts').select('*').eq('unidade', unidade).gte('data', semanaIni).lte('data', semanaFim).order('data').order('id'),
    supabase.from('mkt_datas').select('*').gte('dia', mes).lte('dia', fim).order('dia'),
    supabase.from('mkt_materiais').select('id, titulo, data, tipo, link').eq('unidade', unidade).order('data', { ascending: false }).limit(200),
  ]);
  const erro = [postsR, datasR, matR].find((r) => r.error)?.error;
  if (erro) return erroTela(alvo, erro);
  const datas = datasR.data.filter((d) => !d.unidade || d.unidade === unidade);
  const materiais = matR.data;
  const matPorId = new Map(materiais.map((m) => [m.id, m]));
  const posts = postsR.data;
  const doMes = posts.filter((p) => p.data >= mes && p.data <= fim);

  const semanas = ritmoDasSemanas(posts, mes);
  const ritmo = el('section', { class: 'qb' },
    el('h3', { class: 'section-title' }, 'Ritmo das semanas'),
    el('p', { class: 'section-desc' }, `Meta: reels todos os dias e ${META_POSTS_SEMANA} a 3 posts por semana (contam os que não foram cancelados).`),
    el('div', { class: 'mk-semanas' }, semanas.map((s) => {
      const ok = s.reelsDias >= 7 && s.posts >= META_POSTS_SEMANA;
      return el('div', { class: 'mk-semana' + (ok ? ' mk-ok' : '') },
        el('div', { class: 'stat-label' }, `${dataBR(s.inicio)} a ${dataBR(s.fim)}`),
        el('div', {}, `Reels: ${s.reelsDias} de 7 dias`),
        el('div', {}, `Posts: ${s.posts} (meta ${META_POSTS_SEMANA} a 3)`));
    })));

  const listaDatas = el('section', { class: 'qb' },
    el('h3', { class: 'section-title' }, `Datas do mês (${datas.length})`),
    datas.length
      ? el('ul', { class: 'qb-lista mk-lista' }, datas.map((d) => el('li', {}, el('strong', {}, `${dataBR(d.dia)} ${diaSemana(d.dia)}`), ` · ${d.nome}`, d.camada === 'grande' && el('span', { class: 'mk-selo' }, 'data grande'))))
      : el('p', { class: 'rt-vazio' }, 'Nenhuma data comemorativa cadastrada neste mês.'));

  // Formulário de post
  const dataEl = el('input', { class: 'form-input', type: 'date', value: hoje() >= mes && hoje() <= fim ? hoje() : mes, 'aria-label': 'Data' });
  const tipoEl = el('select', { class: 'form-input', 'aria-label': 'Tipo' }, opcoes(TIPOS, 'reels'));
  const frenteEl = el('select', { class: 'form-input', 'aria-label': 'Frente' }, opcoes(FRENTES.map((f) => [f, f]), FRENTES[0]));
  const tituloEl = el('input', { class: 'form-input', type: 'text', maxLength: 200, placeholder: 'Ex.: Reels do Double Flip saindo da chapa', 'aria-label': 'Título' });
  const statusEl = el('select', { class: 'form-input', 'aria-label': 'Situação' }, opcoes(STATUS, 'ideia'));
  const matEl = el('select', { class: 'form-input', 'aria-label': 'Material' }, el('option', { value: '' }, 'Sem material ainda'),
    materiais.map((m) => el('option', { value: m.id }, `${dataBR(m.data)} · ${nome(TIPOS_MATERIAL, m.tipo)} · ${m.titulo}`)));
  const obsEl = el('input', { class: 'form-input', type: 'text', maxLength: 1000, placeholder: 'Legenda, roteiro, observação', 'aria-label': 'Observação' });
  const salvar = el('button', { type: 'submit', class: 'btn-primary' }, 'Incluir no planejamento');
  const form = el('form', { class: 'fl-form' },
    campo('Data', dataEl), campo('Tipo', tipoEl), campo('Frente', frenteEl), campo('Situação', statusEl),
    el('div', { class: 'fl-obs' }, campo('Título', tituloEl)), campo('Material', matEl), el('div', { class: 'fl-obs' }, campo('Observação', obsEl)), salvar);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!dataEl.value) return avisar('Escolha a data.', 'erro');
    if (!tituloEl.value.trim()) { tituloEl.focus(); return avisar('Escreva o título.', 'erro'); }
    salvar.disabled = true;
    const { error } = await supabase.from('mkt_posts').insert({
      unidade, data: dataEl.value, tipo: tipoEl.value, frente: frenteEl.value, titulo: tituloEl.value.trim(),
      status: statusEl.value, material_id: matEl.value ? Number(matEl.value) : null, observacao: obsEl.value.trim() || null,
    });
    if (error) { salvar.disabled = false; return avisar('Não foi possível incluir: ' + error.message, 'erro'); }
    avisar('Incluído no planejamento.');
    recarregar();
  });

  const porDia = new Map();
  for (const p of doMes) { if (!porDia.has(p.data)) porDia.set(p.data, []); porDia.get(p.data).push(p); }
  const itemPost = (p) => {
    const st = el('select', { class: 'form-input mk-status', 'aria-label': `Situação de ${p.titulo}` }, opcoes(STATUS, p.status));
    st.addEventListener('change', async () => {
      const { error } = await supabase.from('mkt_posts').update({ status: st.value }).eq('id', p.id);
      if (error) { st.value = p.status; return avisar('Não foi possível mudar: ' + error.message, 'erro'); }
      p.status = st.value;
      avisar('Situação atualizada.');
    });
    const m = p.material_id && matPorId.get(p.material_id);
    return el('li', { class: 'mk-post mk-st-' + p.status },
      el('span', { class: 'mk-post-txt' },
        el('span', { class: 'mk-selo' }, nome(TIPOS, p.tipo)), ' ', el('strong', {}, p.titulo),
        el('span', { class: 'mk-sub' }, ` · ${p.frente}`, p.observacao ? ` · ${p.observacao}` : ''),
        m && el('a', { href: m.link, target: '_blank', rel: 'noopener', class: 'mk-link' }, ' · material')),
      el('span', { class: 'cofre-acoes' }, st, botaoApagar(p.titulo, async () => {
        const r = await supabase.from('mkt_posts').delete().eq('id', p.id); if (!r.error) recarregar(); return r;
      })));
  };
  const lista = el('section', { class: 'qb' },
    el('h3', { class: 'section-title' }, `Planejamento de ${nomeMes(mes).toLowerCase()} (${doMes.length})`),
    porDia.size
      ? [...porDia.entries()].map(([dia, ps]) => el('div', { class: 'mk-dia' },
        el('p', { class: 'cs-titulo' }, el('strong', {}, `${dataBR(dia)} ${diaSemana(dia)}`)),
        el('ul', { class: 'qb-lista mk-lista' }, ps.map(itemPost))))
      : el('p', { class: 'rt-vazio' }, 'Nada planejado neste mês ainda.'));

  alvo.append(ritmo, listaDatas, el('section', { class: 'qb' }, el('h3', { class: 'section-title' }, 'Incluir no planejamento'), form), lista);
}

// ----- Datas -----
async function telaDatas(alvo, ctx, recarregar) {
  const unidade = ctx.unidade.codigo;
  const ate = somarDias(hoje(), 366);
  const { data, error } = await supabase.from('mkt_datas').select('*').gte('dia', hoje()).lte('dia', ate).order('dia');
  if (error) return erroTela(alvo, error);
  const datas = data.filter((d) => !d.unidade || d.unidade === unidade);
  const diasAte = (iso) => Math.round((Date.parse(iso + 'T12:00:00') - Date.parse(hoje() + 'T12:00:00')) / 86400000);

  const diaEl = el('input', { class: 'form-input', type: 'date', min: hoje(), 'aria-label': 'Data' });
  const nomeEl = el('input', { class: 'form-input', type: 'text', maxLength: 80, placeholder: 'Ex.: Dia do Bacon', 'aria-label': 'Nome' });
  const camadaEl = el('select', { class: 'form-input', 'aria-label': 'Tipo de data' },
    el('option', { value: 'mensal' }, 'Data do mês'), el('option', { value: 'grande' }, `Data grande (material com ${ANTECEDENCIA} dias)`));
  const ondeEl = el('select', { class: 'form-input', 'aria-label': 'Unidades' },
    el('option', { value: '' }, 'As duas unidades'), el('option', { value: unidade }, `Só ${ctx.unidade.nome ?? unidade}`));
  const salvar = el('button', { type: 'submit', class: 'btn-primary' }, 'Incluir data');
  const form = el('form', { class: 'fl-form' }, campo('Data', diaEl), campo('Nome', nomeEl), campo('Tipo', camadaEl), campo('Vale para', ondeEl), salvar);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!diaEl.value || !nomeEl.value.trim()) return avisar('Preencha a data e o nome.', 'erro');
    salvar.disabled = true;
    const { error: erro } = await supabase.from('mkt_datas').insert({ dia: diaEl.value, nome: nomeEl.value.trim(), camada: camadaEl.value, unidade: ondeEl.value || null });
    if (erro) { salvar.disabled = false; return avisar('Não foi possível incluir: ' + erro.message, 'erro'); }
    avisar('Data incluída.');
    recarregar();
  });
  const preparar = datas.filter((d) => d.camada === 'grande' && diasAte(d.dia) <= ANTECEDENCIA);
  alvo.append(
    preparar.length > 0 && el('p', { class: 'aviso mk-alerta' }, `Preparar material agora (faltam ${ANTECEDENCIA} dias ou menos): `
      + preparar.map((d) => `${d.nome} (${dataBR(d.dia)}, em ${diasAte(d.dia)} dias)`).join('; ') + '.'),
    el('section', { class: 'qb' },
      el('h3', { class: 'section-title' }, `Próximos 12 meses (${datas.length})`),
      el('p', { class: 'section-desc' }, 'Datas grandes pedem material personalizado com antecedência. Datas que mudam de dia a cada ano (Páscoa, Dia das Mães, Black Friday) precisam ser incluídas de novo para o ano seguinte.'),
      datas.length ? el('ul', { class: 'qb-lista mk-lista' }, datas.map((d) => el('li', {},
        el('span', {}, el('strong', {}, `${dataBR(d.dia)}/${d.dia.slice(2, 4)} ${diaSemana(d.dia)}`), ` · ${d.nome}`,
          d.camada === 'grande' && el('span', { class: 'mk-selo' }, 'data grande'), d.unidade && el('span', { class: 'mk-sub' }, ` · só ${d.unidade}`)),
        botaoApagar(d.nome, async () => { const r = await supabase.from('mkt_datas').delete().eq('id', d.id); if (!r.error) recarregar(); return r; }))))
        : el('p', { class: 'rt-vazio' }, 'Nenhuma data cadastrada.')),
    el('section', { class: 'qb' }, el('h3', { class: 'section-title' }, 'Incluir data'), form));
}

// ----- Materiais -----
async function telaMateriais(alvo, ctx, recarregar) {
  const unidade = ctx.unidade.codigo;
  const { data, error } = await supabase.from('mkt_materiais').select('*').eq('unidade', unidade).order('data', { ascending: false }).limit(200);
  if (error) return erroTela(alvo, error);
  const dataEl = el('input', { class: 'form-input', type: 'date', value: hoje(), 'aria-label': 'Data' });
  const tipoEl = el('select', { class: 'form-input', 'aria-label': 'Tipo' }, opcoes(TIPOS_MATERIAL, 'video'));
  const tituloEl = el('input', { class: 'form-input', type: 'text', maxLength: 200, placeholder: 'Ex.: Vídeos da chapa, dezembro', 'aria-label': 'Título' });
  const linkEl = el('input', { class: 'form-input', type: 'url', maxLength: 500, placeholder: 'https://drive.google.com/...', 'aria-label': 'Link do Google Drive' });
  const salvar = el('button', { type: 'submit', class: 'btn-primary' }, 'Guardar link');
  const form = el('form', { class: 'fl-form' }, campo('Data', dataEl), campo('Tipo', tipoEl), campo('Título', tituloEl), el('div', { class: 'fl-obs' }, campo('Link do Google Drive', linkEl)), salvar);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!tituloEl.value.trim()) { tituloEl.focus(); return avisar('Escreva o título.', 'erro'); }
    if (!/^https:\/\//.test(linkEl.value.trim())) { linkEl.focus(); return avisar('Cole o link (começa com https://).', 'erro'); }
    salvar.disabled = true;
    const { error: erro } = await supabase.from('mkt_materiais').insert({ unidade, data: dataEl.value || hoje(), tipo: tipoEl.value, titulo: tituloEl.value.trim(), link: linkEl.value.trim() });
    if (erro) { salvar.disabled = false; return avisar('Não foi possível guardar: ' + erro.message, 'erro'); }
    avisar('Link guardado.');
    recarregar();
  });
  alvo.append(
    el('section', { class: 'qb' },
      el('h3', { class: 'section-title' }, 'Guardar material'),
      el('p', { class: 'section-desc' }, 'Fotos e vídeos ficam no Google Drive (vídeo pesa muito para o sistema). Aqui fica o link, organizado por data e tipo, para cada post apontar o material que vai usar.'),
      form),
    el('section', { class: 'qb' },
      el('h3', { class: 'section-title' }, `Materiais (${data.length})`),
      data.length ? el('ul', { class: 'qb-lista mk-lista' }, data.map((m) => el('li', {},
        el('span', {}, el('strong', {}, dataBR(m.data)), ` · ${nome(TIPOS_MATERIAL, m.tipo)} · `,
          el('a', { href: m.link, target: '_blank', rel: 'noopener' }, m.titulo)),
        botaoApagar(m.titulo, async () => { const r = await supabase.from('mkt_materiais').delete().eq('id', m.id); if (!r.error) recarregar(); return r; }))))
        : el('p', { class: 'rt-vazio' }, 'Nenhum material guardado ainda.')));
}

// ----- Gastos e orçamento -----
async function dadosGastos(unidade, mes) {
  const [gR, oR] = await Promise.all([
    supabase.from('mkt_gastos').select('*').eq('unidade', unidade).gte('data', mes).lte('data', fimDoMes(mes)).order('data', { ascending: false }),
    supabase.from('mkt_orcamentos').select('*').eq('unidade', unidade).eq('mes', mes),
  ]);
  const erro = gR.error ?? oR.error;
  if (erro) return { erro };
  const porFrente = new Map(FRENTES.map((f) => [f, { gasto: 0, orcamento: null }]));
  for (const g of gR.data) { const x = porFrente.get(g.frente) ?? { gasto: 0, orcamento: null }; x.gasto = centavos(x.gasto + Number(g.valor)); porFrente.set(g.frente, x); }
  for (const o of oR.data) { const x = porFrente.get(o.frente) ?? { gasto: 0, orcamento: null }; x.orcamento = Number(o.valor); porFrente.set(o.frente, x); }
  const total = centavos(gR.data.reduce((s, g) => s + Number(g.valor), 0));
  const orcado = centavos(oR.data.reduce((s, o) => s + Number(o.valor), 0));
  return { gastos: gR.data, porFrente, total, orcado };
}

async function telaGastos(alvo, ctx, recarregar) {
  const unidade = ctx.unidade.codigo, mes = ctx.mes, fim = fimDoMes(mes);
  const d = await dadosGastos(unidade, mes);
  if (d.erro) return erroTela(alvo, d.erro);

  const linhasFrente = [...d.porFrente.entries()].map(([frente, x]) => {
    const orc = el('input', { class: 'form-input cx-input', type: 'text', inputMode: 'decimal', autocomplete: 'off', placeholder: '0,00',
      value: x.orcamento != null ? x.orcamento.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '', 'aria-label': `Orçamento de ${frente}` });
    orc.addEventListener('change', async () => {
      const v = lerValor(orc.value);
      const r = v === null
        ? await supabase.from('mkt_orcamentos').delete().eq('unidade', unidade).eq('mes', mes).eq('frente', frente)
        : Number.isNaN(v) || v < 0 ? { error: { message: 'valor inválido' } }
          : await supabase.from('mkt_orcamentos').upsert({ unidade, mes, frente, valor: centavos(v) });
      if (r.error) return avisar('Não foi possível salvar o orçamento: ' + r.error.message, 'erro');
      avisar('Orçamento salvo.');
      recarregar();
    });
    const passou = x.orcamento != null && x.gasto > x.orcamento;
    return el('div', { class: 'mk-frente' + (passou ? ' mk-passou' : '') },
      el('span', { class: 'mk-frente-nome' }, frente), el('span', { class: 'mk-frente-gasto' }, brl(x.gasto)), orc);
  });

  const dataEl = el('input', { class: 'form-input', type: 'date', value: hoje() >= mes && hoje() <= fim ? hoje() : mes, 'aria-label': 'Data' });
  const frenteEl = el('select', { class: 'form-input', 'aria-label': 'Frente' }, opcoes(FRENTES.map((f) => [f, f]), FRENTES[0]));
  const descEl = el('input', { class: 'form-input', type: 'text', maxLength: 200, placeholder: 'Ex.: Plaquinhas da cidade, campanha Black Friday', 'aria-label': 'Descrição' });
  const valorEl = el('input', { class: 'form-input cx-input', type: 'text', inputMode: 'decimal', autocomplete: 'off', placeholder: '0,00', 'aria-label': 'Valor' });
  const salvar = el('button', { type: 'submit', class: 'btn-primary' }, 'Lançar gasto');
  const form = el('form', { class: 'fl-form' }, campo('Data', dataEl), campo('Frente', frenteEl), campo('Descrição', descEl), campo('Valor (R$)', valorEl), salvar);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = lerValor(valorEl.value);
    if (!descEl.value.trim()) { descEl.focus(); return avisar('Escreva a descrição.', 'erro'); }
    if (v === null || Number.isNaN(v) || v <= 0) { valorEl.focus(); return avisar('Digite o valor.', 'erro'); }
    salvar.disabled = true;
    const { error } = await supabase.from('mkt_gastos').insert({ unidade, data: dataEl.value, frente: frenteEl.value, descricao: descEl.value.trim(), valor: centavos(v) });
    if (error) { salvar.disabled = false; return avisar('Não foi possível lançar: ' + error.message, 'erro'); }
    avisar('Gasto lançado.');
    recarregar();
  });

  alvo.append(
    el('section', { class: 'qb' },
      el('h3', { class: 'section-title' }, `Orçamento e gasto de ${nomeMes(mes).toLowerCase()}`),
      el('p', { class: 'section-desc' }, `Gasto ${brl(d.total)} de ${brl(d.orcado)} orçados. Digite o orçamento de cada frente (online e offline somados); passou do orçamento fica em vermelho.`),
      el('div', { class: 'mk-frente mk-frente-cab' }, el('span', {}, 'Frente'), el('span', {}, 'Gasto'), el('span', {}, 'Orçamento')),
      linhasFrente),
    el('section', { class: 'qb' }, el('h3', { class: 'section-title' }, 'Lançar gasto'), form),
    el('section', { class: 'qb' },
      el('h3', { class: 'section-title' }, `Gastos do mês (${d.gastos.length})`),
      d.gastos.length ? el('ul', { class: 'qb-lista mk-lista' }, d.gastos.map((g) => el('li', {},
        el('span', {}, el('strong', {}, `${dataBR(g.data)} · ${brl(g.valor)}`), ` · ${g.frente} · ${g.descricao}`),
        botaoApagar(g.descricao, async () => { const r = await supabase.from('mkt_gastos').delete().eq('id', g.id); if (!r.error) recarregar(); return r; }))))
        : el('p', { class: 'rt-vazio' }, 'Nenhum gasto lançado neste mês.')));
}

// ----- Resultados -----
async function telaResultados(alvo, ctx) {
  const unidade = ctx.unidade.codigo, mes = ctx.mes;
  const [d, fatR] = await Promise.all([dadosGastos(unidade, mes), supabase.rpc('dre_faturamento', { p_unidade: unidade, p_mes: mes })]);
  if (d.erro || fatR.error) return erroTela(alvo, d.erro ?? fatR.error);
  const fat = fatR.data ?? {};
  const pedidos = Number(fat.pedidos || 0), vendas = Number(fat.total || 0);
  const ativos = [...d.porFrente.entries()].filter(([, x]) => x.gasto > 0).sort((a, b) => b[1].gasto - a[1].gasto);
  alvo.append(
    el('section', { class: 'cofre-saldo' },
      cabecalho('Resultados do marketing', nomeMes(mes).toLowerCase(), 'alvo'),
      el('div', { class: 'cofre-numeros' },
        el('div', {}, el('div', { class: 'stat-label' }, 'Gasto em marketing'), el('div', { class: 'stat-value' }, brl(d.total))),
        el('div', {}, el('div', { class: 'stat-label' }, 'Vendas no mês'), el('div', { class: 'stat-value' }, brl(vendas))),
        el('div', {}, el('div', { class: 'stat-label' }, 'Marketing sobre as vendas'), el('div', { class: 'stat-value' }, vendas ? (d.total / vendas * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' : '—')),
        el('div', {}, el('div', { class: 'stat-label' }, 'Gasto por pedido'), el('div', { class: 'stat-value' }, pedidos ? brl(d.total / pedidos) : '—'))),
      ativos.length > 0 && el('ul', { class: 'qb-lista cofre-grupos' }, ativos.map(([f, x]) => el('li', {}, el('span', {}, f), el('strong', {}, brl(x.gasto))))),
      el('p', { class: 'section-desc' }, `${pedidos.toLocaleString('pt-BR')} pedidos no mês (Saipos, sem cancelados).`)),
    el('section', { class: 'qb' },
      el('h3', { class: 'section-title' }, 'Em breve'),
      el('ul', { class: 'qb-lista' },
        el('li', {}, 'Clientes novos no mês, para comparar com o gasto de cada frente.'),
        el('li', {}, 'Métricas do Instagram de cada unidade, direto da Meta (sem Metricool), ao lado do gasto do mês.'),
        el('li', {}, 'Acesso próprio para o assistente de marketing.'))));
}

const PARTES = [['planejamento', 'Planejamento'], ['datas', 'Datas'], ['materiais', 'Materiais'], ['gastos', 'Gastos'], ['resultados', 'Resultados']];
let parte = 'planejamento';

export function telaMarketing(conteudo, ctx) {
  const alvo = el('div', { class: 'cofre mk' });
  const desenhar = (p) => {
    parte = p;
    botoes.forEach((b) => b.classList.toggle('active', b.dataset.sub === p));
    alvo.replaceChildren();
    const recarregar = () => desenhar(p);
    if (p === 'datas') telaDatas(alvo, ctx, recarregar);
    else if (p === 'materiais') telaMateriais(alvo, ctx, recarregar);
    else if (p === 'gastos') telaGastos(alvo, ctx, recarregar);
    else if (p === 'resultados') telaResultados(alvo, ctx);
    else telaPlanejamento(alvo, ctx, recarregar);
  };
  const botoes = PARTES.map(([id, rotulo]) => el('button', { type: 'button', 'data-sub': id, onclick: () => desenhar(id) }, rotulo));
  conteudo.append(el('div', { class: 'et-subtabs', role: 'tablist', 'aria-label': 'Partes do marketing' }, botoes), alvo);
  desenhar(parte);
}
