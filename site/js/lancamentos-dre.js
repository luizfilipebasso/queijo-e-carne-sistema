// Contas do DRE e do DFC (funções puras; dono, 22/12/2026).
// DRE = data da nota (mês da emissão), como na planilha antiga. DFC = data em que o dinheiro entrou ou saiu.
const centavos = (v) => Math.round(Number(v || 0) * 100) / 100;
const somar = (lista, f) => centavos(lista.reduce((s, x) => s + Number(f(x) || 0), 0));
const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

export const EMPRESTIMO = 'Empréstimo (parcela ou entrada)';
export const APORTE = 'Aporte de sócio';
export const MOTIVOS = [
  'Transferência entre contas próprias',
  'Recebimento de vendas (cartão, Pix, plataformas)',
  'Já lançado pelo caixa (frees, entregadores)',
  'Fatura do cartão (itens no extrato do cartão)',
  EMPRESTIMO, APORTE,
  'Aplicação ou resgate',
  'Outro',
];

// Nota que conta no DRE: compra autorizada (devolução, tpNF 0, desconta) ou serviço conferido.
const contaNoDre = (tipo, n) => !n.dre_fora && Number(n.valor) > 0 && (tipo === 'compra' ? n.situacao === 'autorizada' : n.situacao === 'ok');
// Mês da emissão (horário de Brasília) e mês em que a nota de compra conta no DRE: o da emissão, ou o que o dono escolheu
// porque a mercadoria chegou no mês seguinte (dre_mes).
export const mesEmissao = (n) => new Date(n.emitida_em).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7) + '-01';
export const mesNoDre = (n) => n.dre_mes ?? mesEmissao(n);
export const somarMes = (mes01, k) => { const [a, m] = mes01.split('-').map(Number); return new Date(Date.UTC(a, m - 1 + k, 1)).toISOString().slice(0, 10); };
export const valorNoDre = (tipo, n) => (tipo === 'compra' && n.tipo_nf === '0' ? -1 : 1) * Number(n.valor);

// Tudo o que entra no DRE além de Saipos, caixa e digitado: [{conta_id, valor (custo positivo), origem}].
// linhas: do extrato; as "sem nota" pelo mês de referência, as "nota" e "ignorar" pelo dia do pagamento (só juros e descontos).
export function lancamentosDre({ mes, fim, contas, compras, servicos, linhas, pagamentos, cofre }) {
  const l1 = [];
  for (const n of compras) if (contaNoDre('compra', n) && n.dre_conta_id) l1.push({ conta_id: n.dre_conta_id, valor: valorNoDre('compra', n), origem: 'notas' });
  for (const n of servicos) if (contaNoDre('servico', n) && n.dre_conta_id) l1.push({ conta_id: n.dre_conta_id, valor: valorNoDre('servico', n), origem: 'notas' });
  const juros = contas.find((c) => c.grupo === 'Despesas Financeiras' && semAcento(c.nome) === 'JUROS')?.id;
  const pagoPorLinha = new Map(), pagoPorCofre = new Map();
  for (const p of pagamentos) {
    if (p.lancamento_id) pagoPorLinha.set(p.lancamento_id, centavos((pagoPorLinha.get(p.lancamento_id) ?? 0) + Number(p.valor)));
    if (p.cofre_id) pagoPorCofre.set(p.cofre_id, centavos((pagoPorCofre.get(p.cofre_id) ?? 0) + Number(p.valor)));
  }
  for (const l of linhas) {
    if (l.situacao === 'sem_nota' && l.competencia === mes) l1.push({ conta_id: l.dre_conta_id, valor: -Number(l.valor), origem: 'banco' });
    if (l.data < mes || l.data > fim) continue;
    // Pagou a mais que as notas = juros; a menos (com a nota quitada) = desconto, na conta da nota.
    // Pagamento parcial não aparece aqui: nele o valor ligado é igual ao pago.
    if (l.situacao === 'nota') {
      const dif = centavos(-l.valor - (pagoPorLinha.get(l.id) ?? 0));
      const conta = dif > 0 ? juros ?? l.dre_conta_id : l.dre_conta_id;
      if (dif && conta) l1.push({ conta_id: conta, valor: dif, origem: 'banco' });
    }
    if (l.situacao === 'ignorar' && Number(l.juros) > 0 && juros) l1.push({ conta_id: juros, valor: Number(l.juros), origem: 'banco' });
  }
  // Gasto do cofre que pagou uma nota já está no DRE pela nota: só conta a sobra.
  for (const g of cofre) {
    const resta = centavos(Number(g.valor) - (pagoPorCofre.get(g.id) ?? 0));
    if (resta) l1.push({ conta_id: g.conta_id, valor: resta, origem: 'cofre' });
  }
  return l1;
}

// Balanço de estoque do mês (dono, 22/12/2026, como na planilha antiga): estoque do começo − estoque do fim, das quinzenas do CMV.
// O fim de um mês é o começo do outro: se um dos dois não foi lançado, vale o vizinho. Só itens de CMV entram na contagem.
export function balancoEstoque(cmv, mes) {
  const q = (inicio, campo) => { const v = cmv.find((c) => c.inicio === inicio)?.[campo]; return v === null || v === undefined ? null : Number(v); };
  const dia16 = (m) => m.slice(0, 8) + '16';
  const inicial = q(mes, 'estoque_inicial') ?? q(dia16(somarMes(mes, -1)), 'estoque_final');
  const final = q(dia16(mes), 'estoque_final') ?? q(somarMes(mes, 1), 'estoque_inicial');
  return { inicial, final, valor: inicial === null || final === null ? null : centavos(inicial - final) };
}

// Gastos do cofre que parecem ser de uma nota do mês (mesmo valor, até 10 dias) e ainda não foram ligados a ela.
export function cofreRepetido({ compras, servicos, cofre, pagamentos }) {
  const ligados = new Set(pagamentos.map((p) => p.cofre_id).filter(Boolean));
  const notas = [...compras.filter((n) => contaNoDre('compra', n) && n.tipo_nf !== '0').map((n) => ({ nome: n.emitente, ...n })), ...servicos.filter((n) => contaNoDre('servico', n)).map((n) => ({ nome: n.prestador, ...n }))];
  return cofre.filter((g) => !ligados.has(g.id)).flatMap((g) => {
    const n = notas.find((x) => centavos(x.valor) === centavos(g.valor) && Math.abs(Date.parse(String(x.emitida_em).slice(0, 10)) - Date.parse(g.data)) <= 10 * 864e5);
    return n ? [{ gasto: g, nota: n }] : [];
  });
}

// Conta do DRE com nome parecido com o do fornecedor (só sugestão). Precisa de uma palavra própria; empate = sem sugestão.
const SEM_PESO = new Set(('SANTA SERVICO SERVICOS PRODUTO PRODUTOS MERCADO TRANSPORTE OUTROS OUTRAS CUSTO CUSTOS DESPESA DESPESAS ALIMENTOS COMERCIO DISTRIBUIDORA EQUIPE '
  + 'BRASIL COZINHA SOCIAIS PAGOS CAIXA MAO OBRA STOCK CENTER COM').split(' '));
export function sugerirConta(fornecedor, contas) {
  const palavras = (t) => new Set(semAcento(t).split(/[^A-Z0-9]+/).filter((p) => p.length >= 3 && !['LTDA', 'DOS', 'DAS', 'EPP', 'CIA'].includes(p)));
  const nome = palavras(fornecedor);
  const notas = contas.map((c) => {
    const iguais = [...palavras(c.nome)].filter((p) => nome.has(p));
    return { c, pontos: iguais.some((p) => !SEM_PESO.has(p)) ? iguais.length : 0 };
  }).filter((x) => x.pontos).sort((a, b) => b.pontos - a.pontos);
  return notas.length && notas[0].pontos !== notas[1]?.pontos ? notas[0].c.id : null;
}

// ----- DFC -----
const INVESTIMENTOS = /EQUIPAMENTO|REFORMA/;
const MOTIVO_DFC = {
  [MOTIVOS[0]]: ['transferencias', 'Transferências entre contas próprias'],
  [MOTIVOS[1]]: ['operacional', 'Recebimento de vendas'],
  [MOTIVOS[2]]: ['operacional', 'Frees e entregadores pagos pelo banco'],
  [MOTIVOS[3]]: ['operacional', 'Fatura do cartão de crédito'],
  [EMPRESTIMO]: ['financiamento', 'Empréstimos'],
  [APORTE]: ['financiamento', 'Aportes de sócios'],
  'Aplicação ou resgate': ['investimento', 'Aplicações e resgates'],
  Outro: ['outros', 'Outros'],
};
const lugarDaConta = (c) => (!c ? ['outros', 'Notas fora do DRE'] : c.grupo === 'Distribuição' ? ['financiamento', c.nome]
  : INVESTIMENTOS.test(semAcento(c.nome)) ? ['investimento', c.nome] : ['operacional', c.nome, c.grupo]);
export const SECOES_DFC = [['operacional', 'Dia a dia do negócio'], ['investimento', 'Investimentos'], ['financiamento', 'Sócios e empréstimos'],
  ['transferencias', 'Transferências entre contas'], ['outros', 'Outros'], ['pendente', 'Ainda não classificado']];

// linhas: do extrato, desde o começo do mês, só de contas do banco (o cartão entra quando a fatura é paga).
// contaDaNota(pagamento) = conta do DRE da nota paga, null se ela não entra no DRE, undefined se não achou a nota.
export function montarDfc({ mes, fim, contasDre, contasBanco, linhas, pagamentos, contaDaNota, cofre, sangrias }) {
  const porId = new Map(contasDre.map((c) => [c.id, c]));
  const banco = new Set(contasBanco.filter((c) => !c.cartao).map((c) => c.id));
  const doBanco = linhas.filter((l) => banco.has(l.conta_id));
  const doMes = doBanco.filter((l) => l.data >= mes && l.data <= fim);
  const itens = new Map();
  const por = ([secao, nome, grupo], valor) => {
    const k = `${secao}|${grupo ?? ''}|${nome}`;
    const x = itens.get(k) ?? { secao, nome, grupo: grupo ?? null, valor: 0 };
    x.valor = centavos(x.valor + valor); itens.set(k, x);
  };
  const pagos = new Map();
  for (const p of pagamentos) if (p.lancamento_id) pagos.set(p.lancamento_id, [...(pagos.get(p.lancamento_id) ?? []), p]);
  for (const l of doMes) {
    const v = Number(l.valor);
    if (l.situacao === 'pendente') por(['pendente', v < 0 ? 'Saídas pendentes na Conciliação' : 'Entradas pendentes na Conciliação'], v);
    else if (l.situacao === 'sem_nota') por(lugarDaConta(porId.get(l.dre_conta_id)), v);
    else if (l.situacao === 'nota') {
      // Um pagamento de várias notas se divide pela conta de cada uma; juros ou desconto ficam com a última.
      const ps = pagos.get(l.id) ?? [];
      let resta = v;
      ps.forEach((p, i) => {
        const parte = i === ps.length - 1 ? resta : -Number(p.valor);
        resta = centavos(resta - parte);
        const conta = contaDaNota(p);
        por(lugarDaConta(porId.get(conta === undefined ? l.dre_conta_id : conta)), parte);
      });
      if (!ps.length) por(lugarDaConta(porId.get(l.dre_conta_id)), v);
    } else por(MOTIVO_DFC[l.motivo] ?? ['outros', l.motivo || 'Outros'], v);
  }
  // Cofre: entra o dinheiro das sangrias, saem os gastos. O "Saldo inicial" lançado pelo dono não é movimento do mês.
  const abertura = (c) => c.tipo === 'entrada' && /saldo inicial/i.test(c.descricao);
  const cofreAte = (d) => centavos(somar(sangrias.filter((s) => s.dia <= d), (s) => s.recebido) + somar(cofre.filter((c) => c.data <= d), (c) => (c.tipo === 'entrada' ? c.valor : -c.valor)));
  for (const s of sangrias) if (s.dia >= mes && s.dia <= fim) por(['operacional', 'Dinheiro das vendas (sangrias para o cofre)'], Number(s.recebido));
  for (const c of cofre) {
    if (c.data < mes || c.data > fim || abertura(c)) continue;
    if (c.tipo === 'entrada') por(['financiamento', 'Outras entradas do cofre'], Number(c.valor));
    else por(lugarDaConta(porId.get(c.conta_id)), -Number(c.valor));
  }
  const cofreFinal = cofreAte(fim);
  const mexeuCofre = centavos(somar(sangrias.filter((s) => s.dia >= mes && s.dia <= fim), (s) => s.recebido)
    + somar(cofre.filter((c) => c.data >= mes && c.data <= fim && !abertura(c)), (c) => (c.tipo === 'entrada' ? c.valor : -c.valor)));
  // Saldo de cada conta no fim do mês: parte do saldo que veio no OFX e anda para trás ou para a frente pelas linhas.
  const saldos = contasBanco.filter((c) => !c.cartao).map((c) => {
    const ls = doBanco.filter((l) => l.conta_id === c.id);
    const mexeu = somar(ls.filter((l) => l.data >= mes && l.data <= fim), (l) => l.valor);
    if (c.saldo === null || c.saldo === undefined || !c.saldo_em) return { nome: c.nome, inicial: null, final: null };
    const final = c.saldo_em >= fim ? centavos(c.saldo - somar(ls.filter((l) => l.data > fim && l.data <= c.saldo_em), (l) => l.valor))
      : centavos(Number(c.saldo) + somar(ls.filter((l) => l.data > c.saldo_em && l.data <= fim), (l) => l.valor));
    return { nome: c.nome, inicial: centavos(final - mexeu), final };
  });
  saldos.push({ nome: 'Cofre', inicial: centavos(cofreFinal - mexeuCofre), final: cofreFinal });
  const secoes = SECOES_DFC.map(([id, nome]) => {
    const lista = [...itens.values()].filter((i) => i.secao === id && i.valor).sort((a, b) => b.valor - a.valor);
    return { id, nome, itens: lista, total: somar(lista, (i) => i.valor) };
  }).filter((s) => s.itens.length || s.id === 'operacional');
  return { secoes, saldos, variacao: somar(secoes, (s) => s.total), inicial: somar(saldos, (s) => s.inicial), final: somar(saldos, (s) => s.final), semSaldo: saldos.some((s) => s.final === null) };
}
