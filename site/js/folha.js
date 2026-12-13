// Rotina › Variáveis da folha (dono, 12/12/2026): tudo o que vai ao contador no último dia do mês, por funcionário.
// - Registrados à mão pelo assistente (folha_registros): faltas, atrasos, atestados (com a foto ou o PDF),
//   feriados trabalhados e observações.
// - Quebra de caixa: as faltas dos caixas fechados divididas entre as atendentes (quebra.js; antes ficava em Caixas).
// - Vales: retiradas do tipo "vale" dos caixas fechados do mês.
// - Consumos: fiado de funcionário na Saipos (consumos_fiado). Cada cadastro de cliente é ligado uma vez a um
//   funcionário (consumo_clientes); comanda geral e "Consumidor não identificado" são divididos à mão (consumo_atribuicoes).
// "Copiar para o contador" junta tudo num texto para o WhatsApp.
// Em SP a equipe não tem cadastro no sistema (dono, 12/12/2026): o registro leva o nome digitado, os vales seguem o nome
// escrito na retirada, os consumos seguem o cadastro de cliente da Saipos e a quebra vai para "Atendente".
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { somarDias, dataCurta, hoje } from './rotina-tarefas.js';
import { nomeMes } from './meses.js';
import { lerValor } from './caixa.js';
import { blocoQuebra, SEM_CADASTRO, ATENDENTE } from './quebra.js';

const BUCKET = 'rotina';
const LIMITE_MB = 20;
const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const escrever = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const centavos = (v) => Math.round(Number(v || 0) * 100) / 100;
const fimDoMes = (mes) => somarDias(somarDias(`${mes}-01`, 32).slice(0, 7) + '-01', -1);
const normal = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
const chaveNome = (s) => 'nome:' + normal(s);
const diasEntre = (de, ate) => Math.round((Date.parse(ate) - Date.parse(de)) / 86400000) + 1;

export const TIPOS_FOLHA = [
  ['falta', 'Falta'],
  ['atraso', 'Atraso'],
  ['atestado', 'Atestado'],
  ['feriado', 'Feriado trabalhado'],
  ['observacao', 'Observação'],
];
const NOME_TIPO = Object.fromEntries(TIPOS_FOLHA);

// Consumos no fiado + vales do caixa, por pessoa; e o que ainda falta atribuir.
export function calcularConsumos({ vendas, clientes, atribuicoes, fechados, semCadastro = false }) {
  const ligado = new Map(clientes.map((c) => [String(c.cliente_id), c]));
  const porVenda = new Map();
  for (const a of atribuicoes) {
    const k = String(a.id_sale);
    if (!porVenda.has(k)) porVenda.set(k, []);
    porVenda.get(k).push(a);
  }
  const pessoas = new Map();
  const somar = (id, campo, valor) => {
    if (!pessoas.has(id)) pessoas.set(id, { pessoa_id: id, consumos: 0, vales: 0 });
    pessoas.get(id)[campo] = centavos(pessoas.get(id)[campo] + Number(valor));
  };
  const semDono = new Map();
  const dividir = [];
  const nomes = new Map();
  const semCliente = [];
  for (const v of vendas) {
    if (v.cancelada || !(Number(v.valor_func) > 0)) continue;
    if (semCadastro) {
      // Sem equipe cadastrada: cada cadastro de cliente da Saipos é uma pessoa ("Malu QUEIJO").
      if (v.cliente_id == null) { semCliente.push(v); continue; }
      const k = 'cliente:' + v.cliente_id;
      nomes.set(k, v.cliente_nome || `Cliente ${v.cliente_id}`);
      somar(k, 'consumos', v.valor_func);
      continue;
    }
    const c = v.cliente_id != null ? ligado.get(String(v.cliente_id)) : null;
    if (c?.pessoa_id) { somar(c.pessoa_id, 'consumos', v.valor_func); continue; }
    if (v.cliente_id != null && !c) {
      const k = String(v.cliente_id);
      const s = semDono.get(k) ?? { cliente_id: v.cliente_id, nome: v.cliente_nome || 'Cliente sem nome', vendas: 0, total: 0, pedidos: [] };
      s.vendas += 1; s.total = centavos(s.total + Number(v.valor_func));
      s.pedidos.push(v);
      semDono.set(k, s);
      continue;
    }
    const feitas = porVenda.get(String(v.id_sale)) ?? [];
    for (const a of feitas) somar(a.pessoa_id, 'consumos', a.valor);
    const falta = centavos(Number(v.valor_func) - feitas.reduce((s, a) => s + Number(a.valor), 0));
    if (falta >= 0.01 || feitas.length === 0) dividir.push({ ...v, feitas, falta });
    else if (falta <= -0.01) dividir.push({ ...v, feitas, falta, passou: true });
  }
  for (const x of fechados) for (const r of x.valores?.retiradas_lista ?? []) {
    if (r.tipo !== 'vale') continue;
    if (r.pessoa_id) somar(r.pessoa_id, 'vales', r.valor);
    else if (semCadastro && r.pessoa) { nomes.set(chaveNome(r.pessoa), r.pessoa.trim()); somar(chaveNome(r.pessoa), 'vales', r.valor); }
  }
  return {
    nomes, semCliente,
    pessoas: [...pessoas.values()],
    semDono: [...semDono.values()],
    dividir: dividir.sort((a, b) => a.data.localeCompare(b.data)),
  };
}

// Texto de um registro (sem o nome da pessoa).
export function textoRegistro(r) {
  const periodo = r.ate && r.ate !== r.data ? `${dataCurta(r.data)} a ${dataCurta(r.ate)} (${diasEntre(r.data, r.ate)} dias)` : dataCurta(r.data);
  const obs = r.observacao ? ` — ${r.observacao}` : '';
  if (r.tipo === 'atraso') return `Atraso em ${dataCurta(r.data)}: ${r.minutos} min${obs}`;
  if (r.tipo === 'observacao') return `Obs.: ${r.observacao}`;
  return `${NOME_TIPO[r.tipo]}: ${periodo}${obs}${r.tipo === 'atestado' && r.anexo ? ' (atestado anexado)' : ''}`;
}

// Texto para o contador. linhas: { pessoa_id → { registros, quebra, vales, consumos } }.
export function textoContador({ titulo, nomes, porPessoa, gerais }) {
  const partes = [titulo];
  const ids = [...porPessoa.keys()].sort((a, b) => (nomes.get(a) || '').localeCompare(nomes.get(b) || '', 'pt-BR'));
  for (const id of ids) {
    const p = porPessoa.get(id);
    const linhas = [...p.registros.map((r) => '- ' + textoRegistro(r))];
    const atrasos = p.registros.filter((r) => r.tipo === 'atraso');
    if (atrasos.length > 1) linhas.push(`- Total de atrasos: ${atrasos.reduce((s, r) => s + r.minutos, 0)} min`);
    if (p.quebra > 0) linhas.push(`- Quebra de caixa: ${brl(p.quebra)}`);
    if (p.vales > 0) linhas.push(`- Vales: ${brl(p.vales)}`);
    if (p.consumos > 0) linhas.push(`- Consumos: ${brl(p.consumos)}`);
    if (linhas.length) partes.push('', nomes.get(id) || '—', ...linhas);
  }
  if (gerais.length) partes.push('', 'Observações gerais', ...gerais.map((r) => '- ' + r.observacao));
  if (partes.length === 1) partes.push('', 'Nenhuma variável neste mês.');
  return partes.join('\n');
}

async function abrirAnexo(caminho) {
  const aba = window.open('', '_blank');
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(caminho, 300);
  if (error || !data?.signedUrl) { aba?.close(); return avisar('Não foi possível abrir o anexo: ' + (error?.message ?? ''), 'erro'); }
  if (aba) aba.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}

export function telaFolha(alvo, ctx) {
  const unidade = ctx.unidade.codigo;
  const mesAtual = hoje().slice(0, 7);
  const seletor = el('input', { class: 'form-input cx-mes', type: 'month', value: mesAtual, max: mesAtual, min: '2026-11', 'aria-label': 'Mês' });
  const corpo = el('div');

  const carregar = async () => {
    const mes = seletor.value || mesAtual;
    corpo.replaceChildren(el('p', { class: 'et-carregando' }, 'Carregando…'));
    const inicio = `${mes}-01`, fim = fimDoMes(mes);
    const ontem = somarDias(hoje(), -1);
    const [regR, vinc, caixasR, vendasR, clientesR] = await Promise.all([
      supabase.from('folha_registros').select('id, pessoa_id, nome, tipo, data, ate, minutos, observacao, anexo')
        .eq('unidade', unidade).gte('data', inicio).lte('data', fim).order('data'),
      supabase.from('pessoa_unidades').select('pessoa_id, papel, ativo, pessoas(nome, ativo)').eq('unidade', unidade),
      supabase.from('caixa_fechamentos').select('dia, status, resultado, valores').eq('unidade', unidade)
        .gte('dia', inicio).lte('dia', fim),
      supabase.from('consumos_fiado').select('id_sale, numero, data, cliente_id, cliente_nome, valor_func, partes_func, cancelada')
        .eq('unidade', unidade).gte('data', inicio).lte('data', fim).order('data'),
      supabase.from('consumo_clientes').select('cliente_id, pessoa_id, geral').eq('unidade', unidade),
    ]);
    const erro = regR.error || vinc.error || caixasR.error || vendasR.error || clientesR.error;
    if (erro) return corpo.replaceChildren(el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar: ' + erro.message));
    const vendas = vendasR.data ?? [];
    const ids = vendas.map((v) => v.id_sale);
    const atribR = ids.length
      ? await supabase.from('consumo_atribuicoes').select('id, id_sale, pessoa_id, valor').eq('unidade', unidade).in('id_sale', ids)
      : { data: [] };
    if (atribR.error) return corpo.replaceChildren(el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar: ' + atribR.error.message));
    const clientes = clientesR.data ?? [];
    const registros = regR.data ?? [];
    const fechados = (caixasR.data ?? []).filter((x) => x.status === 'fechado');
    let diasCaixa = 0;
    for (let d = inicio; d <= fim && d <= ontem; d = somarDias(d, 1)) diasCaixa += 1;

    // Nomes de todos que já tiveram vínculo; na escolha, só quem está ativo (sem o dono).
    const nome = new Map();
    const vistos = new Set();
    const escolhiveis = [];
    for (const v of vinc.data ?? []) {
      if (v.pessoas?.nome) nome.set(v.pessoa_id, v.pessoas.nome);
      if (v.papel !== 'dono' && v.ativo && v.pessoas?.ativo !== false && v.pessoas?.nome && !vistos.has(v.pessoa_id)) {
        vistos.add(v.pessoa_id); escolhiveis.push({ pessoa_id: v.pessoa_id, nome: v.pessoas.nome });
      }
    }
    escolhiveis.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    const nomeDe = (id) => nome.get(id) || '—';
    const selPessoa = (rotulo, extra = []) => el('select', { class: 'form-input', 'aria-label': rotulo },
      el('option', { value: '' }, 'Escolha o funcionário'),
      escolhiveis.map((p) => el('option', { value: p.pessoa_id }, p.nome)), extra);

    const semCadastro = SEM_CADASTRO.includes(unidade);
    const cons = calcularConsumos({ vendas, clientes, atribuicoes: atribR.data ?? [], fechados, semCadastro });
    for (const [k, n] of cons.nomes) nome.set(k, n);
    nome.set(ATENDENTE.pessoa_id, ATENDENTE.nome);
    const chaveDe = (r) => r.pessoa_id ?? (r.nome ? chaveNome(r.nome) : null);
    for (const r of registros) if (!r.pessoa_id && r.nome) nome.set(chaveNome(r.nome), r.nome.trim());
    const pendentes = cons.semDono.length + cons.dividir.length + cons.semCliente.length;
    const quebra = await blocoQuebra({ ctx, mes, fechados, diasSemFechar: diasCaixa - fechados.length, aoMudar: carregar });

    // Tudo por pessoa, para a tabela e o texto.
    const porPessoa = new Map();
    const da = (id) => {
      if (!porPessoa.has(id)) porPessoa.set(id, { registros: [], quebra: 0, vales: 0, consumos: 0 });
      return porPessoa.get(id);
    };
    for (const r of registros) if (chaveDe(r)) da(chaveDe(r)).registros.push(r);
    for (const q of quebra.pessoas) if (q.total > 0) da(q.pessoa_id).quebra = q.total;
    for (const p of cons.pessoas) { if (p.vales > 0) da(p.pessoa_id).vales = p.vales; if (p.consumos > 0) da(p.pessoa_id).consumos = p.consumos; }
    const gerais = registros.filter((r) => !chaveDe(r));
    const texto = textoContador({ titulo: `Variáveis da folha — ${ctx.unidade.nome || unidade} — ${nomeMes(mes)}`, nomes: nome, porPessoa, gerais });

    // ----- Copiar para o contador -----
    const copiar = el('button', { type: 'button', class: 'btn-sec btn-forte' }, 'Copiar para o contador');
    copiar.addEventListener('click', async () => {
      const avisos = [];
      if (pendentes) avisos.push(`${pendentes} ${pendentes === 1 ? 'consumo ainda sem dono' : 'consumos ainda sem dono'} (saem do texto)`);
      if (diasCaixa > fechados.length) avisos.push(`${diasCaixa - fechados.length} ${diasCaixa - fechados.length === 1 ? 'caixa ainda não fechado' : 'caixas ainda não fechados'} (quebra e vales podem mudar)`);
      if (avisos.length && !confirm(`Atenção: ${avisos.join('; ')}. Copiar assim mesmo?`)) return;
      try { await navigator.clipboard.writeText(texto); avisar('Texto copiado. É só colar no WhatsApp do contador.'); }
      catch { prompt('Copie o texto abaixo:', texto); }
    });

    // ----- Registrar -----
    const pessoaEl = semCadastro
      ? el('input', { class: 'form-input', type: 'text', maxLength: 80, list: 'fl-nomes', autocomplete: 'off', placeholder: 'Nome (vazio = observação geral)', 'aria-label': 'Funcionário' })
      : selPessoa('Funcionário', [el('option', { value: 'geral' }, 'Observação geral (sem funcionário)')]);
    const listaNomes = semCadastro && el('datalist', { id: 'fl-nomes' },
      [...new Set([...nome.entries()].filter(([k]) => k.startsWith('nome:') || k.startsWith('cliente:')).map(([, n]) => n))].sort().map((n) => el('option', { value: n })));
    const tipoEl = el('select', { class: 'form-input', 'aria-label': 'Tipo' }, TIPOS_FOLHA.map(([id, n]) => el('option', { value: id }, n)));
    const padraoData = mes === mesAtual ? hoje() : inicio;
    const dataEl = el('input', { class: 'form-input', type: 'date', value: padraoData, min: inicio, max: fim, 'aria-label': 'Dia' });
    const ateEl = el('input', { class: 'form-input', type: 'date', min: inicio, 'aria-label': 'Até o dia' });
    const minEl = el('input', { class: 'form-input cx-input', type: 'number', min: 1, max: 600, inputMode: 'numeric', 'aria-label': 'Minutos de atraso' });
    const obsEl = el('textarea', { class: 'form-input rt-textarea', rows: 2, maxLength: 500, placeholder: 'Observação (opcional)', 'aria-label': 'Observação' });
    const arqEl = el('input', { type: 'file', accept: 'application/pdf,image/*', class: 'form-input', 'aria-label': 'Foto ou PDF do atestado' });
    const campoAte = el('label', { class: 'qb-campo' }, 'Até (se for mais de um dia)', ateEl);
    const campoMin = el('label', { class: 'qb-campo' }, 'Minutos', minEl);
    const campoArq = el('label', { class: 'qb-campo' }, 'Foto ou PDF do atestado', arqEl);
    const campoData = el('label', { class: 'qb-campo' }, 'Dia', dataEl);
    const ajustar = () => {
      const t = tipoEl.value;
      campoAte.hidden = !(t === 'falta' || t === 'atestado');
      campoMin.hidden = t !== 'atraso';
      campoArq.hidden = t !== 'atestado';
      obsEl.placeholder = t === 'observacao' ? 'Escreva a observação para o contador' : 'Observação (opcional)';
    };
    tipoEl.addEventListener('change', ajustar);
    pessoaEl.addEventListener('change', () => { if (pessoaEl.value === 'geral' || (semCadastro && !pessoaEl.value.trim())) { tipoEl.value = 'observacao'; ajustar(); } });
    ajustar();
    const registrar = el('button', { type: 'button', class: 'btn-sec btn-forte' }, 'Registrar');
    registrar.addEventListener('click', async () => {
      const t = tipoEl.value;
      const digitado = semCadastro ? pessoaEl.value.trim() : '';
      const geral = semCadastro ? !digitado : pessoaEl.value === 'geral';
      if (!semCadastro && !pessoaEl.value) return avisar('Escolha o funcionário.', 'erro');
      if (geral && t !== 'observacao') return avisar('Sem funcionário, só dá para registrar uma observação.', 'erro');
      if (!dataEl.value || dataEl.value < inicio || dataEl.value > fim) return avisar(`Escolha um dia de ${nomeMes(mes)}.`, 'erro');
      const ate = !campoAte.hidden && ateEl.value ? ateEl.value : null;
      if (ate && ate < dataEl.value) return avisar('O "até" não pode ser antes do dia.', 'erro');
      if (ate && diasEntre(dataEl.value, ate) > 61) return avisar('No máximo 61 dias num registro.', 'erro');
      const minutos = t === 'atraso' ? Number(minEl.value) : null;
      if (t === 'atraso' && !(minutos >= 1 && minutos <= 600)) return avisar('Digite os minutos de atraso.', 'erro');
      const obs = obsEl.value.trim();
      if (t === 'observacao' && !obs) return avisar('Escreva a observação.', 'erro');
      const arq = !campoArq.hidden ? arqEl.files[0] : null;
      if (arq && arq.size > LIMITE_MB * 1024 * 1024) return avisar(`O arquivo passa de ${LIMITE_MB} MB.`, 'erro');
      registrar.disabled = true;
      let anexo = null;
      if (arq) {
        const nomeLimpo = arq.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').slice(-60);
        anexo = `${unidade}/${mes}/folha-${dataEl.value}-${crypto.randomUUID().slice(0, 8)}-${nomeLimpo}`;
        const { error } = await supabase.storage.from(BUCKET).upload(anexo, arq, { contentType: arq.type || undefined, cacheControl: '60' });
        if (error) { registrar.disabled = false; return avisar('Não foi possível enviar o arquivo: ' + error.message, 'erro'); }
      }
      const { error } = await supabase.from('folha_registros').insert({
        unidade, pessoa_id: geral || semCadastro ? null : pessoaEl.value, nome: digitado || null, tipo: t, data: dataEl.value, ate, minutos, observacao: obs || null, anexo,
      });
      registrar.disabled = false;
      if (error) return avisar('Não foi possível registrar: ' + error.message, 'erro');
      avisar('Registro salvo.');
      if (semCadastro) pessoaEl.value = '';
      obsEl.value = ''; minEl.value = ''; ateEl.value = ''; arqEl.value = '';
      carregar();
    });

    const apagarBotao = (r) => {
      const b = el('button', { type: 'button', class: 'btn-link' }, 'Apagar');
      b.addEventListener('click', async () => {
        if (!confirm(`Apagar este registro? (${textoRegistro(r)})`)) return;
        const { error } = await supabase.from('folha_registros').delete().eq('id', r.id);
        if (error) return avisar('Não foi possível apagar: ' + error.message, 'erro');
        if (r.anexo) await supabase.storage.from(BUCKET).remove([r.anexo]);
        avisar('Registro apagado.');
        carregar();
      });
      return b;
    };
    const itemRegistro = (r) => el('li', {}, textoRegistro(r), ' ',
      r.anexo && el('button', { type: 'button', class: 'btn-link', onclick: () => abrirAnexo(r.anexo) }, 'Abrir anexo'), ' ',
      apagarBotao(r));

    // ----- Resumo por funcionário -----
    const idsOrdenados = [...porPessoa.keys()].sort((a, b) => nomeDe(a).localeCompare(nomeDe(b), 'pt-BR'));
    const resumo = idsOrdenados.length
      ? el('div', { class: 'fl-lista' }, idsOrdenados.map((id) => {
        const p = porPessoa.get(id);
        const valores = [['Quebra de caixa', p.quebra], ['Vales', p.vales], ['Consumos', p.consumos]].filter(([, v]) => v > 0);
        return el('div', { class: 'cs-item' },
          el('p', { class: 'cs-titulo' }, el('strong', {}, nomeDe(id))),
          p.registros.length > 0 && el('ul', { class: 'qb-lista' }, p.registros.map(itemRegistro)),
          valores.length > 0 && el('p', { class: 'rt-ref' }, valores.map(([n, v]) => `${n}: ${brl(v)}`).join(' · ')));
      }))
      : el('p', { class: 'rt-vazio' }, 'Nada registrado neste mês ainda.');

    // ----- Consumos a atribuir -----
    // Dia e número do pedido na Saipos, para achar o pedido lá (dono, 12/12/2026). Pedido antigo pode vir sem número.
    const pedido = (v) => `${dataCurta(v.data)}${v.numero ? ` · pedido nº ${v.numero}` : ''}`;
    const blocoClientes = cons.semDono.map((c) => {
      const sel = selPessoa(`De quem é o cliente ${c.nome}`, [el('option', { value: 'geral' }, 'É uma comanda geral (dividir cada venda)')]);
      // Sugestão: cadastro "Nome QUEIJO" → funcionário com o mesmo primeiro nome.
      const primeiro = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().split(/\s+/)[0].toLowerCase();
      const parecidos = escolhiveis.filter((p) => primeiro(p.nome) === primeiro(c.nome));
      if (parecidos.length === 1) sel.value = parecidos[0].pessoa_id;
      const salvar = el('button', { type: 'button', class: 'btn-sec btn-forte' }, 'Salvar');
      salvar.addEventListener('click', async () => {
        if (!sel.value) return avisar('Escolha o funcionário (ou "comanda geral").', 'erro');
        salvar.disabled = true;
        const linha = sel.value === 'geral' ? { unidade, cliente_id: c.cliente_id, geral: true } : { unidade, cliente_id: c.cliente_id, pessoa_id: sel.value };
        const { error } = await supabase.from('consumo_clientes').insert(linha);
        salvar.disabled = false;
        if (error) return avisar('Não foi possível salvar: ' + error.message, 'erro');
        avisar('Cliente ligado. Os próximos consumos dele já caem direto.');
        carregar();
      });
      return el('div', { class: 'cs-item' },
        el('p', { class: 'cs-titulo' }, el('strong', {}, c.nome), el('span', { class: 'rt-ref' }, ` · cadastro de cliente na Saipos · ${c.vendas} ${c.vendas === 1 ? 'venda' : 'vendas'} no mês · ${brl(c.total)}`)),
        el('p', { class: 'rt-ref' }, c.pedidos.map((v) => `${pedido(v)} (${brl(v.valor_func)})`).join(' · ')),
        parecidos.length === 1 && el('p', { class: 'qb-nota' }, 'Sugestão pelo primeiro nome: confira antes de salvar.'),
        el('div', { class: 'qb-form' }, sel, salvar));
    });
    const blocoVendas = cons.dividir.map((v) => {
      const sel = selPessoa('Funcionário');
      const valor = el('input', { class: 'form-input cx-input', type: 'text', inputMode: 'decimal', autocomplete: 'off', value: v.falta > 0 ? escrever(v.falta) : '', 'aria-label': 'Valor' });
      const incluir = el('button', { type: 'button', class: 'btn-sec btn-forte' }, 'Incluir');
      incluir.addEventListener('click', async () => {
        const n = lerValor(valor.value);
        if (!sel.value) return avisar('Escolha o funcionário.', 'erro');
        if (n === null || Number.isNaN(n) || n <= 0) return avisar('Digite o valor do consumo.', 'erro');
        if (n > v.falta + 0.001) return avisar(`O valor passa do que falta atribuir nesta venda (${brl(v.falta)}).`, 'erro');
        incluir.disabled = true;
        const { error } = await supabase.from('consumo_atribuicoes').insert({ unidade, id_sale: v.id_sale, pessoa_id: sel.value, valor: n });
        incluir.disabled = false;
        if (error) return avisar('Não foi possível incluir: ' + error.message, 'erro');
        carregar();
      });
      const partes = (v.partes_func ?? []).map((p) => escrever(p)).join(' + ');
      return el('div', { class: 'cs-item' + (v.passou ? ' cs-passou' : '') },
        el('p', { class: 'cs-titulo' }, el('strong', {}, `${pedido(v)} · ${v.cliente_nome || 'Consumidor não identificado'}`),
          el('span', { class: 'rt-ref' }, ` · fiado de funcionário ${brl(v.valor_func)}${(v.partes_func ?? []).length > 1 ? ` (lançado em partes: ${partes})` : ''}`)),
        v.feitas.length > 0 && el('ul', { class: 'qb-lista' }, v.feitas.map((a) => {
          const tirar = el('button', { type: 'button', class: 'btn-link' }, 'Tirar');
          tirar.addEventListener('click', async () => {
            const { error } = await supabase.from('consumo_atribuicoes').delete().eq('id', a.id);
            if (error) return avisar('Não foi possível tirar: ' + error.message, 'erro');
            carregar();
          });
          return el('li', {}, `${nomeDe(a.pessoa_id)}: ${brl(a.valor)} `, tirar);
        })),
        v.passou
          ? el('p', { class: 'ce-duvida-txt' }, `A divisão passou ${brl(-v.falta)} do valor da venda: tire uma das linhas.`)
          : el('p', { class: 'qb-nota' }, `Falta atribuir ${brl(v.falta)}.`),
        !v.passou && el('div', { class: 'qb-form' }, sel, valor, incluir));
    });
    const ligados = clientes.map((c) => {
      const desfazer = el('button', { type: 'button', class: 'btn-link' }, 'Desfazer');
      desfazer.addEventListener('click', async () => {
        if (!confirm('Desfazer esta ligação? Os consumos desse cliente voltam para "a atribuir".')) return;
        const { error } = await supabase.from('consumo_clientes').delete().eq('unidade', unidade).eq('cliente_id', c.cliente_id);
        if (error) return avisar('Não foi possível desfazer: ' + error.message, 'erro');
        carregar();
      });
      const nomeCliente = vendas.find((v) => String(v.cliente_id) === String(c.cliente_id))?.cliente_nome || `cliente ${c.cliente_id}`;
      return el('li', {}, `${nomeCliente} → ${c.geral ? 'comanda geral' : nomeDe(c.pessoa_id)} `, desfazer);
    });

    // replaceChildren escreveria "false" na tela para os blocos que não aparecem: ficam de fora antes.
    corpo.replaceChildren(...[
      el('section', { class: 'qb' },
        el('h3', { class: 'section-title' }, 'Enviar ao contador'),
        el('p', { class: 'section-desc' }, 'No último dia do mês: copie o texto e mande no WhatsApp do contador, com as fotos dos atestados.'),
        mes >= mesAtual && el('p', { class: 'qb-nota' }, 'Mês em andamento: os valores ainda podem mudar.'),
        el('div', { class: 'qb-acoes' }, copiar),
        el('details', { class: 'ce-pdf-det' }, el('summary', {}, 'Ver o texto'), el('pre', { class: 'ce-texto-salvo' }, texto))),
      el('section', { class: 'qb' },
        el('h3', { class: 'section-title' }, 'Registrar'),
        el('p', { class: 'section-desc' }, 'Faltas, atrasos, atestados, feriados trabalhados e observações para a folha, conforme acontecem.'),
        el('div', { class: 'fl-form' },
          el('label', { class: 'qb-campo' }, 'Funcionário', pessoaEl, listaNomes),
          el('label', { class: 'qb-campo' }, 'Tipo', tipoEl),
          campoData, campoAte, campoMin, campoArq,
          el('label', { class: 'qb-campo fl-obs' }, 'Observação', obsEl),
          el('div', {}, registrar))),
      el('section', { class: 'qb' },
        el('h3', { class: 'section-title' }, 'No mês, por funcionário'),
        resumo,
        gerais.length > 0 && el('div', { class: 'cs-item' },
          el('p', { class: 'cs-titulo' }, el('strong', {}, 'Observações gerais')),
          el('ul', { class: 'qb-lista' }, gerais.map(itemRegistro)))),
      quebra.elemento,
      semCadastro && el('section', { class: 'qb' },
        el('h3', { class: 'section-title' }, `Consumos sem cadastro (${cons.semCliente.length})`),
        el('p', { class: 'section-desc' }, 'Os consumos aparecem pelo cadastro de cliente da Saipos (nome QUEIJO). Estes foram lançados sem cliente: '
          + 'registre acima, como observação com o nome de quem consumiu, para entrarem no texto.'),
        cons.semCliente.length
          ? el('ul', { class: 'qb-lista' }, cons.semCliente.map((v) => el('li', {}, `${pedido(v)} · ${v.cliente_nome || 'Consumidor não identificado'} · ${brl(v.valor_func)}`)))
          : el('p', { class: 'rt-vazio' }, 'Nenhum neste mês.')),
      !semCadastro && el('section', { class: 'qb' },
        el('h3', { class: 'section-title' }, `Consumos a atribuir (${pendentes})`),
        el('p', { class: 'section-desc' }, 'Fiado de funcionário na Saipos que o sistema ainda não sabe de quem é. Cadastro de cliente: escolha o funcionário uma vez só. '
          + 'Comanda geral ou "Consumidor não identificado": divida cada venda entre quem consumiu.'),
        pendentes ? [...blocoClientes, ...blocoVendas] : el('p', { class: 'rt-vazio' }, 'Nada a atribuir neste mês.'),
        clientes.length > 0 && el('details', { class: 'qb-ferias' },
          el('summary', {}, `Clientes da Saipos já ligados (${clientes.length})`),
          el('ul', { class: 'qb-lista' }, ligados))),
    ].filter(Boolean));
  };
  seletor.addEventListener('change', carregar);
  alvo.append(el('section', {},
    el('div', { class: 'rt-hist-topo' },
      el('div', {},
        el('h2', { class: 'section-title' }, 'Variáveis da folha'),
        el('p', { class: 'section-desc' }, 'O que vai ao contador no último dia do mês: faltas, atrasos, atestados, feriados trabalhados, quebra de caixa, vales e consumos.')),
      seletor),
    corpo));
  carregar();
}
