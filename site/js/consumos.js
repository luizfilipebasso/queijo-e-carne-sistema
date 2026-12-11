// Rotina › Consumos (dono, 08/12/2026): consumos da equipe no fiado da Saipos + vales do caixa, por funcionário no mês.
// - O robô da Saipos grava em consumos_fiado cada venda com FIADO e o cliente da venda.
// - Cada cadastro de cliente da Saipos é ligado uma vez a um funcionário (consumo_clientes) ou marcado como comanda geral.
// - Venda de comanda geral ou sem cliente ("Consumidor não identificado") é dividida à mão (consumo_atribuicoes).
// - Vales: retiradas do tipo "vale" dos caixas fechados do mês.
// - Entregadores (FIADO ENTREGADORES) não têm cadastro: só o total, para descontar no Pix das teles.
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { somarDias, dataCurta, hoje } from './rotina-tarefas.js';
import { nomeMes } from './meses.js';
import { lerValor } from './caixa.js';

const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const escrever = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const centavos = (v) => Math.round(Number(v || 0) * 100) / 100;
const fimDoMes = (mes) => somarDias(somarDias(`${mes}-01`, 32).slice(0, 7) + '-01', -1);

// Junta tudo do mês. Devolve por pessoa, o que falta atribuir e os entregadores.
export function calcularConsumos({ vendas, clientes, atribuicoes, fechados }) {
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
  const semDono = new Map();   // cliente sem ligação → { cliente_id, nome, vendas, total }
  const dividir = [];          // vendas de comanda geral com valor ainda sem dono
  const entregadores = new Map();
  for (const v of vendas) {
    if (v.cancelada) continue;
    if (Number(v.valor_ent) > 0) entregadores.set(v.data, centavos((entregadores.get(v.data) ?? 0) + Number(v.valor_ent)));
    if (!(Number(v.valor_func) > 0)) continue;
    const c = v.cliente_id != null ? ligado.get(String(v.cliente_id)) : null;
    if (c?.pessoa_id) { somar(c.pessoa_id, 'consumos', v.valor_func); continue; }
    if (v.cliente_id != null && !c) {
      const k = String(v.cliente_id);
      const s = semDono.get(k) ?? { cliente_id: v.cliente_id, nome: v.cliente_nome || 'Cliente sem nome', vendas: 0, total: 0 };
      s.vendas += 1; s.total = centavos(s.total + Number(v.valor_func));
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
    if (r.tipo === 'vale' && r.pessoa_id) somar(r.pessoa_id, 'vales', r.valor);
  }
  return {
    pessoas: [...pessoas.values()].map((p) => ({ ...p, total: centavos(p.consumos + p.vales) })),
    semDono: [...semDono.values()],
    dividir: dividir.sort((a, b) => a.data.localeCompare(b.data)),
    entregadores: [...entregadores.entries()].map(([dia, valor]) => ({ dia, valor })).sort((a, b) => a.dia.localeCompare(b.dia)),
  };
}

export function telaConsumos(alvo, ctx) {
  const unidade = ctx.unidade.codigo;
  const mesAtual = hoje().slice(0, 7);
  const seletor = el('input', { class: 'form-input cx-mes', type: 'month', value: mesAtual, max: mesAtual, min: '2026-11', 'aria-label': 'Mês' });
  const corpo = el('div');

  const carregar = async () => {
    const mes = seletor.value || mesAtual;
    corpo.replaceChildren(el('p', { class: 'et-carregando' }, 'Carregando…'));
    const inicio = `${mes}-01`, fim = fimDoMes(mes);
    const [vendasR, clientesR, vinc, caixasR] = await Promise.all([
      supabase.from('consumos_fiado').select('id_sale, data, cliente_id, cliente_nome, valor_func, valor_ent, partes_func, cancelada')
        .eq('unidade', unidade).gte('data', inicio).lte('data', fim).order('data'),
      supabase.from('consumo_clientes').select('cliente_id, pessoa_id, geral').eq('unidade', unidade),
      supabase.from('pessoa_unidades').select('pessoa_id, papel, ativo, pessoas(nome, ativo)').eq('unidade', unidade),
      supabase.from('caixa_fechamentos').select('dia, status, valores').eq('unidade', unidade).eq('status', 'fechado')
        .gte('dia', inicio).lte('dia', fim),
    ]);
    const erro = vendasR.error || clientesR.error || vinc.error || caixasR.error;
    if (erro) return corpo.replaceChildren(el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar: ' + erro.message));
    const vendas = vendasR.data ?? [];
    const ids = vendas.map((v) => v.id_sale);
    const atribR = ids.length
      ? await supabase.from('consumo_atribuicoes').select('id, id_sale, pessoa_id, valor').eq('unidade', unidade).in('id_sale', ids)
      : { data: [] };
    if (atribR.error) return corpo.replaceChildren(el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar: ' + atribR.error.message));
    const clientes = clientesR.data ?? [];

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

    const r = calcularConsumos({ vendas, clientes, atribuicoes: atribR.data ?? [], fechados: caixasR.data ?? [] });
    r.pessoas.sort((a, b) => nomeDe(a.pessoa_id).localeCompare(nomeDe(b.pessoa_id), 'pt-BR'));
    const pendentes = r.semDono.length + r.dividir.length;
    const totalEnt = centavos(r.entregadores.reduce((s, x) => s + x.valor, 0));

    // ----- A atribuir: cadastros de cliente sem dono -----
    const blocoClientes = r.semDono.map((c) => {
      const sel = selPessoa(`De quem é o cliente ${c.nome}`, [el('option', { value: 'geral' }, 'É uma comanda geral (dividir cada venda)')]);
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
        el('div', { class: 'qb-form' }, sel, salvar));
    });

    // ----- A atribuir: vendas de comanda geral para dividir -----
    const blocoVendas = r.dividir.map((v) => {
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
        el('p', { class: 'cs-titulo' }, el('strong', {}, `${dataCurta(v.data)} · ${v.cliente_nome || 'Consumidor não identificado'}`),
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

    // ----- Por funcionário -----
    const texto = [`Consumos e vales — ${ctx.unidade.nome || unidade} — ${nomeMes(mes)}`,
      ...r.pessoas.filter((p) => p.total > 0).map((p) => `${nomeDe(p.pessoa_id)}: consumos ${brl(p.consumos)} + vales ${brl(p.vales)} = ${brl(p.total)}`)].join('\n');
    const copiar = el('button', { type: 'button', class: 'btn-sec', disabled: !r.pessoas.length || undefined }, 'Copiar texto para o contador');
    copiar.addEventListener('click', async () => {
      if (pendentes && !confirm(`Ainda há ${pendentes} ${pendentes === 1 ? 'item' : 'itens'} a atribuir: o texto sai sem eles. Copiar assim mesmo?`)) return;
      try { await navigator.clipboard.writeText(texto); avisar('Texto copiado. É só colar no WhatsApp do contador.'); }
      catch { prompt('Copie o texto abaixo:', texto); }
    });

    // ----- Clientes já ligados (para desfazer) -----
    const ligados = clientes.map((c) => {
      const desfazer = el('button', { type: 'button', class: 'btn-link' }, 'Desfazer');
      desfazer.addEventListener('click', async () => {
        if (!confirm('Desfazer esta ligação? Os consumos desse cliente voltam para "A atribuir".')) return;
        const { error } = await supabase.from('consumo_clientes').delete().eq('unidade', unidade).eq('cliente_id', c.cliente_id);
        if (error) return avisar('Não foi possível desfazer: ' + error.message, 'erro');
        carregar();
      });
      const nomeCliente = vendas.find((v) => String(v.cliente_id) === String(c.cliente_id))?.cliente_nome || `cliente ${c.cliente_id}`;
      return el('li', {}, `${nomeCliente} → ${c.geral ? 'comanda geral' : nomeDe(c.pessoa_id)} `, desfazer);
    });

    corpo.replaceChildren(
      el('section', { class: 'qb' },
        el('h3', { class: 'section-title' }, `A atribuir (${pendentes})`),
        el('p', { class: 'section-desc' }, 'Fiado de funcionário que o sistema ainda não sabe de quem é. Cadastro de cliente: escolha o funcionário uma vez só. '
          + 'Comanda geral ou "Consumidor não identificado": divida cada venda entre quem consumiu (o burger do dia, com valor zero, não aparece).'),
        pendentes ? [...blocoClientes, ...blocoVendas] : el('p', { class: 'rt-vazio' }, 'Nada a atribuir neste mês.')),
      el('section', { class: 'qb' },
        el('h3', { class: 'section-title' }, 'Por funcionário'),
        el('p', { class: 'section-desc' }, 'Consumos no fiado + vales dos caixas fechados = desconto no salário.'),
        mes >= mesAtual && el('p', { class: 'qb-nota' }, 'Mês em andamento: os valores ainda podem mudar.'),
        r.pessoas.length
          ? el('table', { class: 'qb-tabela' },
            el('thead', {}, el('tr', {}, el('th', {}, 'Funcionário'), el('th', {}, 'Consumos'), el('th', {}, 'Vales'), el('th', {}, 'Total'))),
            el('tbody', {}, r.pessoas.map((p) => el('tr', {},
              el('td', {}, nomeDe(p.pessoa_id)), el('td', {}, brl(p.consumos)), el('td', {}, brl(p.vales)), el('td', {}, brl(p.total))))))
          : el('p', { class: 'rt-vazio' }, 'Nenhum consumo ou vale neste mês ainda.'),
        el('div', { class: 'qb-acoes' }, copiar),
        clientes.length > 0 && el('details', { class: 'qb-ferias' },
          el('summary', {}, `Clientes da Saipos ligados (${clientes.length})`),
          el('ul', { class: 'qb-lista' }, ligados))),
      el('section', { class: 'qb' },
        el('h3', { class: 'section-title' }, 'Entregadores'),
        el('p', { class: 'section-desc' }, 'Fiado dos entregadores (FIADO ENTREGADORES). Eles não têm cadastro: o consumo é descontado no Pix das teles.'),
        el('p', {}, 'Total no mês: ', el('strong', {}, brl(totalEnt))),
        r.entregadores.length > 0 && el('details', { class: 'qb-ferias' },
          el('summary', {}, 'Por dia'),
          el('ul', { class: 'qb-lista' }, r.entregadores.map((x) => el('li', {}, `${dataCurta(x.dia)}: ${brl(x.valor)}`))))));
  };
  seletor.addEventListener('change', carregar);
  alvo.append(el('section', {},
    el('div', { class: 'rt-hist-topo' },
      el('div', {},
        el('h2', { class: 'section-title' }, 'Consumos'),
        el('p', { class: 'section-desc' }, 'Consumos da equipe no fiado da Saipos e vales do caixa, por funcionário no mês.')),
      seletor),
    corpo));
  carregar();
}
