// Financeiro › Conciliação (dono; 22/12/2026; financeiro, passo 5): cada linha do extrato do mês vira uma destas coisas:
// - ligada a uma ou mais notas fiscais (de compra ou de serviço), com a conta do DRE;
// - "sem nota": pagamento sem nota fiscal, com a conta do DRE (acontece bastante);
// - "não entra no DRE": transferência, recebimento de vendas, já lançado pelo caixa...
// O sistema sugere (pagamentos.js): a nota de mesmo valor e fornecedor, ou o que foi escolhido antes para o mesmo favorecido.
// Quando entra: no DRE a nota conta pela data dela e o pagamento sem nota pelo mês de referência; no DFC, tudo pelo dia do pagamento. Montada sem extratos reais: conferir com os primeiros OFX.
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { cabecalho } from './painel.js';
import { nomeMes } from './meses.js';
import { MOTIVOS, EMPRESTIMO } from './lancamentos-dre.js';
import { lerValor } from './caixa.js';
import { buscarTudo, carregarPagamentos, notaValida, parcelasDaNota, sugerirNotas, fornecedorBate, distribuir, dataBR } from './pagamentos.js';

const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const centavos = (v) => Math.round(Number(v || 0) * 100) / 100;
const dataCurta = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const somar = (lista, f) => centavos(lista.reduce((s, x) => s + Number(f(x) || 0), 0));
const maisMeses = (mes01, n) => { const [a, m] = mes01.split('-').map(Number); return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 10); };
const fimDoMes = (mes01) => { const [a, m] = mes01.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };
const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const POR_VEZ = 50;
let filtro = 'pendentes';
let limite = POR_VEZ;

const nomeItem = (i) => `${i.fornecedor}${i.numero ? ` · nº ${i.numero}` : ''}${i.total > 1 ? ` · parcela ${i.parcela} de ${i.total}` : ''}`;
const venceItem = (i) => (i.total > 1 || i.vencimento !== i.emitida ? `vencimento ${dataBR(i.vencimento)}` : `emitida em ${dataBR(i.emitida)}`);

export async function telaConciliacao(conteudo, ctx) {
  // Caixa própria: ao salvar, a tela antiga fica até a nova chegar (não perde o lugar da rolagem).
  const caixa = el('div', {});
  conteudo.append(caixa);
  limite = POR_VEZ;
  await desenhar(caixa, ctx);
}

async function desenhar(caixa, ctx) {
  const unidade = ctx.unidade.codigo;
  const nomeUn = ctx.unidade.nome ?? unidade;
  const mes = ctx.mes, fim = fimDoMes(mes);
  const recarregar = () => desenhar(caixa, ctx);
  // Notas de até 6 meses antes: cobre as parcelas e os atrasos comuns. Até o mês seguinte, por causa de pagamento adiantado.
  const de = maisMeses(mes, -6), ate = maisMeses(mes, 2);

  const [dreR, contasR, linhasR, regrasR, comprasR, servicosR, fornR, pag] = await Promise.all([
    supabase.from('dre_contas').select('id, grupo, nome, ordem, fonte').eq('ativo', true).order('ordem'),
    supabase.from('extrato_contas').select('id, nome').eq('unidade', unidade),
    buscarTudo(() => supabase.from('extrato_lancamentos').select('*').eq('unidade', unidade).gte('data', mes).lte('data', fim).order('data').order('id')),
    buscarTudo(() => supabase.from('extrato_regras').select('*').eq('unidade', unidade).order('chave')),
    buscarTudo(() => supabase.from('notas_compra').select('chave, cnpj_emitente, emitente, numero, emitida_em, valor, tipo_nf, situacao, duplicatas, dre_conta_id, dre_fora')
      .eq('unidade', unidade).gte('emitida_em', `${de}T00:00:00-03:00`).lt('emitida_em', `${ate}T00:00:00-03:00`).order('emitida_em').order('chave')),
    buscarTudo(() => supabase.from('notas_servico').select('id, cnpj_prestador, prestador, numero, emitida_em, valor, situacao, dre_conta_id, dre_fora')
      .eq('unidade', unidade).eq('situacao', 'ok').gte('emitida_em', de).lt('emitida_em', ate).order('emitida_em').order('id')),
    buscarTudo(() => supabase.from('fornecedor_regras').select('*').eq('unidade', unidade).order('cnpj').order('chave')),
    carregarPagamentos(unidade),
  ]);
  const erro = [dreR, contasR, linhasR, regrasR, comprasR, servicosR, fornR, pag].find((r) => r.error)?.error;
  if (erro) {
    caixa.replaceChildren(el('section', {}, el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar a conciliação: ' + erro.message)));
    return;
  }

  // Contas que o sistema já preenche sozinho (Saipos, caixa) ficam fora da escolha.
  const dre = dreR.data.filter((c) => !c.fonte);
  const drePorId = new Map(dreR.data.map((c) => [c.id, c]));
  const nomeConta = new Map(contasR.data.map((c) => [c.id, c.nome]));
  const linhas = linhasR.data;
  const regras = new Map(regrasR.data.map((r) => [r.chave, r]));
  const { pagamentos, inicioExtrato } = pag;
  const parcelas = [
    ...comprasR.data.filter((n) => notaValida('compra', n)).flatMap((n) => parcelasDaNota('compra', n, pagamentos)),
    ...servicosR.data.filter((n) => notaValida('servico', n)).flatMap((n) => parcelasDaNota('servico', n, pagamentos)),
  ];
  const abertas = parcelas.filter((p) => p.aberto > 0);
  const pendentes = linhas.filter((l) => l.situacao === 'pendente');
  const sugeridas = sugerirNotas(pendentes, abertas, fornR.data);

  // Conta do DRE usada da última vez para este fornecedor.
  const contaDoFornecedor = (cnpj) => {
    const r = cnpj && fornR.data.filter((x) => x.cnpj === cnpj).sort((a, b) => b.atualizada_em.localeCompare(a.atualizada_em))[0];
    return r && dre.some((c) => c.id === r.dre_conta_id) ? r.dre_conta_id : null;
  };
  // A conta é a da nota; se ela ainda não tem, a do fornecedor. Só precisa escolher quando falta em alguma nota.
  const contaDosItens = (itens) => itens.find((i) => !i.fora && !i.conta) ? itens.map((i) => i.conta ?? contaDoFornecedor(i.cnpj)).find(Boolean) ?? null : null;
  const faltaConta = (itens) => itens.some((i) => !i.fora && !i.conta);
  const nomeContas = (itens) => [...new Set(itens.map((i) => (i.fora ? 'não entra no DRE' : drePorId.get(i.conta)?.nome ?? '—')))].join(', ');
  // Ordem das sugestões: nota com valor e fornecedor iguais; depois o histórico do favorecido; por último, só o valor igual.
  const sugestao = (l) => {
    const nota = sugeridas.get(l.id), hist = l.chave ? regras.get(l.chave) : null;
    if (nota?.forte || (nota && !hist)) return { tipo: 'nota', ...nota, conta: contaDosItens(nota.itens) };
    return hist ? { tipo: 'historico', regra: hist } : null;
  };
  const sugestoes = new Map(pendentes.map((l) => [l.id, sugestao(l)]));
  const prontas = pendentes.filter((l) => { const s = sugestoes.get(l.id); return s && (s.tipo === 'historico' ? s.regra.motivo !== EMPRESTIMO : s.forte && (s.conta || !faltaConta(s.itens))); });

  const opcoesDre = (prefixo, rotulo) => [...new Set(dre.map((c) => c.grupo))].map((g) => el('optgroup', { label: rotulo + g },
    dre.filter((c) => c.grupo === g).map((c) => el('option', { value: `${prefixo}${c.id}` }, c.nome))));
  const contaEl = (escolhida) => {
    const s = el('select', { class: 'form-input', 'aria-label': 'Conta do DRE' }, el('option', { value: '' }, 'Conta do DRE'), ...opcoesDre('', ''));
    if (escolhida) s.value = String(escolhida);
    return s;
  };

  // ----- Gravar -----
  const salvarEscolha = async (l, escolha, obs, mesesAntes = 0, juros = null) => {
    const dados = escolha.startsWith('c:')
      ? { situacao: 'sem_nota', dre_conta_id: Number(escolha.slice(2)), motivo: null }
      : { situacao: 'ignorar', dre_conta_id: null, motivo: escolha.slice(2) };
    const { error } = await supabase.from('extrato_lancamentos').update({ ...dados, observacao: obs || null, competencia: dados.situacao === 'sem_nota' ? maisMeses(l.data, -mesesAntes) : null, juros }).eq('id', l.id);
    if (error) throw new Error(error.message);
    if (l.chave) {
      const r = await supabase.from('extrato_regras').upsert({ unidade, chave: l.chave, ...dados, meses_antes: dados.situacao === 'sem_nota' ? mesesAntes : 0, atualizada_em: new Date().toISOString() });
      if (r.error) throw new Error(r.error.message);
    }
  };
  const ligar = async (l, itens, conta, parcial = false, obs = null) => {
    const { error } = await supabase.rpc('conciliar', {
      p_lancamento: l.id, p_conta_dre: conta ? Number(conta) : null, p_itens: distribuir(itens, -l.valor, parcial), p_observacao: obs,
    });
    if (error) throw new Error(error.message);
  };
  const valorRegra = (r) => (r.situacao === 'sem_nota' ? `c:${r.dre_conta_id}` : `m:${r.motivo}`);
  const rotuloRegra = (r) => (r.situacao === 'sem_nota' ? `Sem nota · ${drePorId.get(r.dre_conta_id)?.nome ?? '—'}${r.meses_antes ? ` · ${r.meses_antes < 0 ? 'mês seguinte' : r.meses_antes === 1 ? 'mês anterior' : `${r.meses_antes} meses antes`}` : ''}` : `Não entra no DRE · ${r.motivo}`);
  const tentar = async (botao, acao) => {
    botao.disabled = true;
    try { await acao(); await recarregar(); } catch (e) { botao.disabled = false; avisar('Não foi possível salvar: ' + e.message, 'erro'); }
  };

  // ----- Escolher as notas à mão -----
  const painelNotas = (l) => {
    const alvo = centavos(-l.valor);
    const marcadas = new Set();
    const bate = new Map(abertas.map((i) => [i, fornecedorBate(l, i, fornR.data)]));
    const ordem = [...abertas].sort((a, b) => (bate.get(b) - bate.get(a)) || (Math.abs(a.aberto - alvo) - Math.abs(b.aberto - alvo)));
    const busca = el('input', { class: 'form-input', type: 'search', placeholder: 'Buscar fornecedor, número ou valor', 'aria-label': 'Buscar nota' });
    const lista = el('div', { class: 'cc-notas' });
    const resumo = el('p', { class: 'section-desc', role: 'status' });
    const conta = contaEl(null);
    const diferenca = el('select', { class: 'form-input', 'aria-label': 'O que é a diferença' },
      el('option', { value: 'parcial' }, 'Paguei só uma parte: o resto continua em aberto'),
      el('option', { value: 'desconto' }, 'Foi desconto: a nota fica quitada'));
    const botao = el('button', { type: 'button', class: 'btn-primary' }, 'Ligar às notas');
    const atualizar = () => {
      const soma = somar([...marcadas], (i) => i.aberto), dif = centavos(alvo - soma);
      diferenca.hidden = !(marcadas.size && dif < 0);
      resumo.textContent = !marcadas.size ? `Marque uma ou mais notas para somar ${brl(alvo)}.`
        : `Notas marcadas: ${brl(soma)} · pagamento: ${brl(alvo)}` + (dif === 0 ? ' · bate certinho.' : dif > 0 ? ` · pagou ${brl(dif)} a mais (juros ou multa).` : ` · faltam ${brl(-dif)}.`);
      const itens = [...marcadas];
      conta.hidden = itens.length > 0 && !faltaConta(itens);
      if (itens.length && conta.hidden) resumo.textContent += ` Conta do DRE: ${nomeContas(itens)}.`;
      if (itens.length && !conta.value) { const c = contaDosItens(itens); if (c) conta.value = String(c); }
    };
    const listar = () => {
      const t = semAcento(busca.value.trim());
      const achadas = ordem.filter((i) => marcadas.has(i) || !t || semAcento(`${nomeItem(i)} ${brl(i.aberto)}`).includes(t));
      lista.replaceChildren(...achadas.slice(0, 20).map((i) => el('label', { class: 'cc-nota' },
        el('input', { type: 'checkbox', checked: marcadas.has(i), onchange: (e) => { if (e.target.checked) marcadas.add(i); else marcadas.delete(i); atualizar(); } }),
        el('span', { class: 'cc-nota-txt' }, nomeItem(i), el('span', { class: 'cofre-conta' }, ` · ${venceItem(i)}`)),
        el('strong', { class: 'nt-valor' }, brl(i.aberto)))));
      if (!achadas.length) lista.append(el('p', { class: 'rt-vazio' }, 'Nenhuma nota em aberto encontrada.'));
      else if (achadas.length > 20) lista.append(el('p', { class: 'section-desc' }, `Mais ${achadas.length - 20} notas: use a busca para achar.`));
    };
    busca.addEventListener('input', listar);
    botao.addEventListener('click', () => {
      if (!marcadas.size) return avisar('Marque pelo menos uma nota.', 'erro');
      if (!conta.hidden && !conta.value) { conta.focus(); return avisar('Escolha a conta do DRE.', 'erro'); }
      const parcial = !diferenca.hidden && diferenca.value === 'parcial';
      if (parcial && distribuir([...marcadas], alvo, true).length < marcadas.size) return avisar('O pagamento não chega em todas as notas marcadas. Desmarque alguma.', 'erro');
      tentar(botao, () => ligar(l, [...marcadas], conta.hidden ? null : conta.value, parcial));
    });
    listar(); atualizar();
    return el('div', { class: 'cc-painel' }, busca, lista, resumo, diferenca, el('div', { class: 'cofre-acoes' }, conta, botao));
  };

  // ----- Linha pendente -----
  const linhaPendente = (l) => {
    const sug = sugestoes.get(l.id);
    const corpo = el('div', { class: 'cc-corpo' });
    const formulario = () => {
      const fora = el('optgroup', { label: 'Não entra no DRE' }, MOTIVOS.map((m) => el('option', { value: `m:${m}` }, m)));
      const sel = el('select', { class: 'form-input', 'aria-label': `O que é ${l.descricao || 'esta linha'}` }, el('option', { value: '' }, 'O que é?'),
        ...(l.valor > 0 ? [fora, ...opcoesDre('c:', 'Sem nota fiscal · ')] : [...opcoesDre('c:', 'Sem nota fiscal · '), fora]));
      if (sug?.tipo === 'historico') sel.value = valorRegra(sug.regra);
      const obs = el('input', { class: 'form-input', type: 'text', maxLength: 300, placeholder: 'Observação (opcional)', 'aria-label': 'Observação' });
      // Mês de referência (DRE) para pagamento sem nota; juros para parcela de empréstimo.
      const ref = el('select', { class: 'form-input', 'aria-label': 'Mês de referência no DRE' },
        [0, 1, 2, 3, -1].map((n) => el('option', { value: String(n) }, `Gasto de ${nomeMes(maisMeses(l.data, -n)).toLowerCase()}${n === 0 ? ' (mês do pagamento)' : ''}`)));
      ref.value = String(sug?.tipo === 'historico' ? sug.regra.meses_antes ?? 0 : 0);
      const juros = el('input', { class: 'form-input', type: 'text', inputMode: 'decimal', autocomplete: 'off', placeholder: 'Juros desta parcela (vão para o DRE; opcional)', 'aria-label': 'Juros desta parcela' });
      const ajustar = () => { ref.hidden = !sel.value.startsWith('c:'); juros.hidden = !(sel.value === `m:${EMPRESTIMO}` && l.valor < 0); };
      sel.addEventListener('change', ajustar); ajustar();
      const botao = el('button', { type: 'button', class: 'btn-primary' }, 'Salvar');
      botao.addEventListener('click', () => {
        if (!sel.value) { sel.focus(); return avisar('Escolha o que é este pagamento.', 'erro'); }
        const j = juros.hidden || !juros.value.trim() ? null : lerValor(juros.value);
        if (j !== null && (Number.isNaN(j) || j < 0 || j > -l.valor)) { juros.focus(); return avisar('Confira o valor dos juros.', 'erro'); }
        tentar(botao, () => salvarEscolha(l, sel.value, obs.value.trim(), ref.hidden ? 0 : Number(ref.value), j));
      });
      const painel = el('div', {});
      const abrir = l.valor < 0 && el('button', {
        type: 'button', class: 'btn-sec', 'aria-expanded': 'false', onclick: (e) => {
          const fechado = !painel.firstChild;
          painel.replaceChildren(...(fechado ? [painelNotas(l)] : []));
          e.target.setAttribute('aria-expanded', String(fechado));
        },
      }, 'Ligar a uma nota');
      corpo.replaceChildren(...[
        sug?.tipo === 'historico' && el('div', { class: 'cofre-conta' }, `Sugestão pelo histórico: ${rotuloRegra(sug.regra)}`),
        el('div', { class: 'cofre-acoes' }, sel, ref, juros, botao, abrir), obs, painel].filter(Boolean));
    };
    if (sug?.tipo === 'nota') {
      const conta = contaEl(sug.conta);
      conta.hidden = !faltaConta(sug.itens);
      const botao = el('button', { type: 'button', class: 'btn-primary' }, 'Confirmar');
      botao.addEventListener('click', () => {
        if (!conta.hidden && !conta.value) { conta.focus(); return avisar('Escolha a conta do DRE deste fornecedor (só na primeira vez).', 'erro'); }
        tentar(botao, () => ligar(l, sug.itens, conta.hidden ? null : conta.value));
      });
      corpo.append(
        el('div', { class: 'cc-sugestao' },
          el('div', { class: 'cofre-conta' }, sug.forte ? 'Parece ser o pagamento de:' : 'Mesmo valor e data próxima; confira se é este fornecedor:'),
          sug.itens.map((i) => el('div', { class: 'nt-linha' }, el('div', {}, el('strong', {}, nomeItem(i)), el('span', { class: 'cofre-conta' }, ` · ${venceItem(i)}`)), el('span', { class: 'nt-valor' }, brl(i.aberto)))),
          conta.hidden && el('div', { class: 'cofre-conta' }, `Conta do DRE: ${nomeContas(sug.itens)}`)),
        el('div', { class: 'cofre-acoes' }, conta, botao, el('button', { type: 'button', class: 'btn-link', onclick: formulario }, 'Não é isso')));
    } else formulario();
    return el('li', { class: 'cofre-pendente ex-linha' },
      el('div', { class: 'nt-linha' },
        el('div', {}, el('strong', {}, dataCurta(l.data)), ` · ${l.descricao || '(sem descrição)'}`, el('div', { class: 'cofre-conta' }, nomeConta.get(l.conta_id) ?? '—')),
        el('strong', { class: 'nt-valor' + (l.valor < 0 ? '' : ' ex-entrada') }, (l.valor < 0 ? '− ' : '+ ') + brl(Math.abs(l.valor)))),
      corpo);
  };

  // ----- Linha já resolvida -----
  const nomeParcela = new Map(parcelas.map((p) => [`${p.tipo}|${p.id}|${p.parcela}`, nomeItem(p)]));
  const notasDaLinha = (l) => pagamentos.filter((p) => p.lancamento_id === l.id)
    .map((p) => nomeParcela.get(`${p.nota_compra ? 'compra' : 'servico'}|${p.nota_compra ?? p.nota_servico}|${p.parcela}`)
      ?? nomeParcela.get(`${p.nota_compra ? 'compra' : 'servico'}|${p.nota_compra ?? p.nota_servico}|1`) ?? 'nota').join(' + ');
  const linhaFeita = (l) => el('li', { class: 'cofre-item' },
    el('span', { class: 'cofre-item-txt' },
      el('strong', {}, `${dataCurta(l.data)} · ${l.valor < 0 ? '−' : '+'} ${brl(Math.abs(l.valor))}`), ` · ${l.descricao || '(sem descrição)'}`,
      el('span', { class: 'cofre-conta' }, ' · ' + (l.situacao === 'sem_nota' ? `Sem nota · ${drePorId.get(l.dre_conta_id)?.nome ?? '—'}${l.competencia && l.competencia !== mes ? ` · gasto de ${nomeMes(l.competencia).toLowerCase()}` : ''}`
        : l.situacao === 'ignorar' ? `${Number(l.juros) > 0 ? `Só os juros (${brl(l.juros)}) entram no DRE` : 'Não entra no DRE'} · ${l.motivo}` : `Nota: ${notasDaLinha(l)}`) + (l.observacao ? ` · ${l.observacao}` : ''))),
    el('span', { class: 'cofre-acoes' }, el('button', {
      type: 'button', class: 'btn-link', 'aria-label': `Desfazer a escolha de ${l.descricao}`,
      onclick: (e) => tentar(e.target, async () => {
        const { error } = await supabase.from('extrato_lancamentos').update({ situacao: 'pendente', dre_conta_id: null, motivo: null }).eq('id', l.id);
        if (error) throw new Error(error.message);
      }),
    }, 'Desfazer')));

  const confirmarProntas = prontas.length > 0 && el('button', {
    type: 'button', class: 'btn-sec', onclick: async (e) => {
      const comNota = prontas.filter((l) => sugestoes.get(l.id).tipo === 'nota').length;
      if (!confirm(`Confirmar ${prontas.length === 1 ? 'a sugestão' : `as ${prontas.length} sugestões`}? ${comNota} com nota e ${prontas.length - comNota} pelo histórico.`)) return;
      e.target.disabled = true;
      let feitas = 0;
      try {
        for (const l of prontas) {
          const s = sugestoes.get(l.id);
          if (s.tipo === 'nota') await ligar(l, s.itens, s.conta); else await salvarEscolha(l, valorRegra(s.regra), l.observacao, s.regra.meses_antes ?? 0);
          feitas++;
        }
        avisar('Sugestões confirmadas.');
      } catch (err) { avisar(`Parou depois de ${feitas}: ${err.message}`, 'erro'); }
      await recarregar();
    },
  }, prontas.length === 1 ? 'Confirmar a sugestão' : `Confirmar as ${prontas.length} sugestões`);

  const mostradas = filtro === 'pendentes' ? pendentes : linhas;
  const botoesFiltro = [['pendentes', `Pendentes (${pendentes.length})`], ['todas', `Todas (${linhas.length})`]].map(([id, rot]) =>
    el('button', { type: 'button', class: 'btn-sec' + (filtro === id ? ' active' : ''), 'aria-pressed': String(filtro === id), onclick: () => { filtro = id; limite = POR_VEZ; recarregar(); } }, rot));
  const saidas = linhas.filter((l) => l.valor < 0);

  // Notas em aberto da unidade: só as que vencem depois do começo do 1º extrato (antes disso não dá para saber).
  const aPagar = inicioExtrato ? abertas.filter((p) => p.vencimento >= inicioExtrato).sort((a, b) => a.vencimento.localeCompare(b.vencimento)) : [];

  caixa.replaceChildren(el('div', { class: 'cofre' },
    el('section', { class: 'cofre-saldo' },
      cabecalho('Conciliação', nomeMes(mes).toLowerCase(), 'planilha'),
      el('div', { class: 'cofre-numeros' },
        el('div', {}, el('div', { class: 'stat-label' }, 'Saídas do banco no mês'), el('div', { class: 'stat-value' }, brl(somar(saidas, (l) => -l.valor)))),
        el('div', {}, el('div', { class: 'stat-label' }, 'Ligadas a notas'), el('div', { class: 'stat-value' }, brl(somar(saidas.filter((l) => l.situacao === 'nota'), (l) => -l.valor)))),
        el('div', {}, el('div', { class: 'stat-label' }, 'Sem nota'), el('div', { class: 'stat-value' }, brl(somar(saidas.filter((l) => l.situacao === 'sem_nota'), (l) => -l.valor)))),
        el('div', {}, el('div', { class: 'stat-label' }, 'Linhas pendentes'), el('div', { class: 'stat-value' }, String(pendentes.length)))),
      el('p', { class: 'section-desc' }, 'Diga o que é cada linha do extrato: pagamento de nota, pagamento sem nota ou algo que não entra no DRE. '
        + 'O sistema sugere e aprende com as suas escolhas. No DRE, a nota conta pela data dela e o pagamento sem nota pelo mês que você escolher; no DFC, tudo conta no dia do pagamento.')),
    el('section', { class: 'qb' },
      el('h3', { class: 'section-title' }, `Extrato de ${nomeMes(mes).toLowerCase()} · ${nomeUn}`),
      el('div', { class: 'cofre-acoes ex-filtros' }, botoesFiltro, confirmarProntas),
      mostradas.length
        ? el('ul', { class: 'qb-lista' }, mostradas.slice(0, limite).map((l) => (l.situacao === 'pendente' ? linhaPendente(l) : linhaFeita(l))))
        : el('p', { class: 'rt-vazio' }, linhas.length ? 'Nenhuma linha pendente neste mês.' : 'Nenhuma linha de extrato desta unidade neste mês. Envie o arquivo OFX na parte Extratos.'),
      mostradas.length > limite && el('button', { type: 'button', class: 'btn-sec', onclick: () => { limite += POR_VEZ; recarregar(); } }, `Mostrar mais (${mostradas.length - limite})`)),
    el('section', { class: 'qb' },
      el('h3', { class: 'section-title' }, 'Notas em aberto'),
      !inicioExtrato
        ? el('p', { class: 'section-desc' }, 'Aparecem aqui depois do primeiro extrato: sem ele, não dá para saber quais notas já foram pagas.')
        : el('details', { class: 'qb-ferias' },
          el('summary', {}, `${aPagar.length} ${aPagar.length === 1 ? 'nota ou parcela' : 'notas ou parcelas'} · ${brl(somar(aPagar, (p) => p.aberto))}`),
          el('p', { class: 'section-desc' }, `Com vencimento desde ${dataBR(inicioExtrato)}, começo do primeiro extrato. Se alguma foi paga de outro jeito, marque em Notas de compra ou Notas de serviço.`),
          el('ul', { class: 'qb-lista' }, aPagar.map((p) => el('li', { class: 'cofre-pendente' }, el('div', { class: 'nt-linha' },
            el('div', {}, nomeItem(p), el('div', { class: 'cofre-conta' }, venceItem(p))), el('strong', { class: 'nt-valor' }, brl(p.aberto))))))))));
}
