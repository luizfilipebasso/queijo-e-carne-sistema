// Tarefas da rotina do assistente administrativo (levantadas com o dono em 02 e 03/12/2026)
// e as regras de quando cada uma aparece. O banco (rotina_execucoes) guarda só o que foi feito.
// O assistente trabalha de segunda a sexta. Nada aqui tem dado pessoal: o código é público.
//
// Regras ("regra"):
//   caixa      → uma por dia comercial (todos os dias). Aparece no dia útil seguinte; na segunda
//                aparecem as de sexta, sábado e domingo.
//   semanal    → nos dias da semana de "dias" (0 = domingo … 6 = sábado).
//   mensal     → nos dias do mês de "dias" (0 = último dia do mês). Se cair no fim de semana: "ajuste" antes (sexta) ou depois (segunda).
//   dia_util   → prazo no N-ésimo dia útil do mês; aparece desde o 1º dia útil.
//   no_mes     → uma vez no mês, sem dia fixo: fica pendente o mês inteiro (prazo no último dia).
//   demanda    → não tem dia: o assistente registra quando acontece.
// "unidades": só nessas unidades (sem o campo, em todas). SP entrou na rotina em 12/12/2026 (dono) sem
// escala dos motoboys, Pix de teles e frees e planilhas da cozinha (lá a entrega é das plataformas).
// "lancamento" (notas, cmv, nutri): a tarefa abre o formulário do lançamento (lancar.js); salvar marca a
// tarefa como feita (gatilho no banco). Antes esses lançamentos ficavam na aba Lançamentos (dono, 12/12/2026).

export const TAREFAS = [
  // ---------- Todo dia (caixa do dia anterior) ----------
  {
    id: 'fechar-caixa', regra: 'caixa', grupo: 'Todo dia',
    titulo: 'Fechar o caixa', quando: 'Todo dia, o caixa do dia anterior (na segunda: sexta, sábado e domingo). Inclui lançar os erros do dia: tudo sai do mesmo texto do fechamento.',
    passos: [
      'Primeiro, colar no topo da tela o texto do fechamento que a atendente mandou no WhatsApp e tocar em "Ler o texto" (ou enviar o PDF da Saipos): com ele o sistema preenche os erros, as retiradas, os frees e os entregadores.',
      'Abaixo, conferir o troco de abertura (vem do caixa anterior) e lançar o reforço de caixa. O faturamento vem da Saipos.',
      'Lançar o dinheiro na gaveta e as retiradas e pagamentos. Vale de funcionário (adiantamento em dinheiro) entra nas retiradas, com o funcionário escolhido.',
      'Conferir no portal de cada maquininha o total do dia (PagBank, Getnet, Vero/Banrisul, iFood e Stone), separando pelo horário da venda: depois da meia-noite ainda é o caixa do dia anterior.',
      'Conferir no portal de cada plataforma os pedidos online e os vouchers (iFood, 99Food, Delivery Much e Alloy/Mercado Pago; o Goomer online entra na Stone), e lançar o Pix por chave e o fiado.',
      'Cada linha mostra o que a Saipos registrou e a diferença. Os pagamentos "a conferir" (ex.: "Pagamento não cadastrado") aparecem como diferença em alguma linha: ache onde entraram.',
      'Erros do dia: conferir cada erro que veio do fechamento (setor, o que aconteceu e custo = preço de venda dos itens refeitos + o valor pago ao motoboy pela entrega extra). Conferir se as "teles a mais" batem com os erros que tiveram reenvio. Crédito para o próximo pedido: o custo entra hoje. Dia sem erro: marcar "Nenhum erro neste dia".',
      'Ver o resultado: se faltou dinheiro, procurar o erro antes de fechar. A falta que ficar é dividida entre as atendentes (quebra de caixa). Dá para salvar e continuar depois.',
      'Fechar o caixa: os erros vão sozinhos para o Desempenho.',
    ],
  },
  {
    id: 'cancelados', regra: 'caixa', grupo: 'Todo dia',
    titulo: 'Conferir pedidos cancelados nas plataformas', quando: 'Todo dia, depois de fechar o caixa: os cancelamentos do mesmo dia.',
    passos: [
      'Abrir os portais do iFood e da 99Food (em São Paulo, também o da Keeta) e ver os pedidos cancelados do dia do caixa.',
      'Para cada um, ver o motivo, quem cancelou (cliente, loja ou plataforma) e se a loja foi cobrada ou deixou de receber.',
      'Cancelamento que não foi culpa da loja e foi descontado: contestar na plataforma.',
      'Cancelamento por erro da loja: conferir se entrou nos erros do dia no fechamento do caixa.',
      'Anotar na observação desta tarefa o número, o motivo e o valor de cada cancelado (ou "nenhum").',
    ],
  },
  {
    id: 'teles-frees', regra: 'caixa', grupo: 'Todo dia', prazo: '12h', unidades: ['SM'],
    titulo: 'Enviar pagamentos em Pix', quando: 'Todo dia, até as 12h: enviar ao dono os pagamentos a fazer via Pix (motoboys e frees).',
    passos: [
      'Conferir o valor de cada motoboy: entregas pela tabela de bairros da Saipos, conforme quem levou cada pedido, mais as teles a mais, menos o consumo, menos o que já foi pago em dinheiro.',
      'Conferir os frees que ainda não foram pagos em dinheiro.',
      'Enviar ao dono, até as 12h, a lista de quem recebe o Pix, a chave e quanto.',
      'O que foi pago com o dinheiro do caixa não precisa ir para planilha: entra nas retiradas do "Fechar o caixa" e a soma do mês aparece em Rotina › Caixas.',
    ],
  },

  // ---------- Toda semana ----------
  {
    id: 'escala-motoboys', regra: 'semanal', dias: [1], grupo: 'Toda semana', unidades: ['SM'],
    titulo: 'Escala semanal dos motoboys', quando: 'Toda segunda: a escala de segunda a domingo.',
    passos: [
      'Partir da escala do mês (respostas da página de disponibilidade).',
      'Regras: 7 motoboys de segunda a quinta e 10 de sexta a domingo; prioridade para os mais antigos; todos entram às 19h.',
      'Tirar quem saiu, preencher as vagas em aberto e confirmar as trocas.',
      'Divulgar a escala no grupo dos motoboys.',
      'Durante a semana, faltas e trocas são ajustadas à mão.',
    ],
  },
  {
    id: 'avaliacoes', regra: 'semanal', dias: [1, 5], grupo: 'Toda semana',
    titulo: 'Revisar avaliações dos clientes', quando: 'Segunda (de sexta a domingo) e sexta (de segunda a quinta).',
    passos: [
      'Ler as avaliações do iFood, 99Food, Alloy, Delivery Much e Google.',
      'Separar toda nota abaixo de 4 e todo comentário negativo, mesmo com nota boa.',
      'Responder na plataforma quando for necessário.',
      'Erro que a empresa não resolveu: oferecer cupom de 20%, sempre por fora da plataforma (o iFood penaliza cupom para uso fora dela).',
      'Avisar os problemas no grupo do fechamento e anotar aqui o tipo de cada um: atraso, item faltando, pedido errado, burger frio, ponto da carne, embalagem ou vazamento, sabor ou qualidade, atendimento, preço ou outro.',
    ],
  },
  {
    id: 'cardapio', regra: 'semanal', dias: [4], grupo: 'Toda semana',
    titulo: 'Manutenção do cardápio', quando: 'Toda quinta.',
    passos: [
      'Conferir cardápio, preços e integrações na Saipos, no site (Alloy), no Goomer, no Delivery Much, na 99Food e no iFood.',
      'Preço certo: Saipos, site e Goomer com o preço da Saipos. iFood, 99Food e Delivery Much com o preço da Saipos + R$ 0,90 nos burgers, acompanhamentos e combos (bebidas e adicionais ficam com o preço da Saipos).',
      'Ver também: itens pausados sem motivo, combos e adicionais, fotos e descrições, horário de funcionamento e se os pedidos estão caindo na Saipos.',
      'Corrigir o que estiver errado e avisar o dono do que foi corrigido.',
    ],
  },

  {
    id: 'notas-plataformas', regra: 'semanal', dias: [1], grupo: 'Toda semana', lancamento: 'notas',
    titulo: 'Notas das plataformas', quando: 'Toda segunda. A nota do mês no Desempenho é a média das segundas.',
    passos: [
      'Abrir o portal de cada plataforma e anotar a nota que aparece hoje para a loja (iFood e 99Food).',
      'Lançar as notas abaixo e salvar: a tarefa fica feita sozinha.',
      'Errou? Abrir a tarefa de novo, corrigir e salvar.',
    ],
  },

  // ---------- Todo mês ----------
  {
    id: 'cmv', regra: 'mensal', dias: [5, 20], ajuste: 'depois', grupo: 'Todo mês', lancamento: 'cmv',
    titulo: 'Lançar o CMV da quinzena', quando: 'Dia 5 (2ª quinzena do mês anterior) e dia 20 (1ª quinzena do mês). Se cair no fim de semana, na segunda.',
    passos: [
      'Pegar com o financeiro o CMV da quinzena, calculado com os balanços de estoque (dias 1 e 16).',
      'Lançar o estoque inicial, o estoque final e o CMV (%) e salvar: a tarefa fica feita sozinha.',
      'O CMV do mês é a média das duas quinzenas. Por isso o mês só pode ser fechado no Desempenho depois do dia 5 do mês seguinte.',
    ],
  },
  {
    id: 'nutri-1', regra: 'no_mes', visita: 1, grupo: 'Todo mês', lancamento: 'nutri',
    titulo: '1º relatório da nutricionista', quando: 'Uma vez no mês, quando a nutricionista mandar o relatório (as visitas são surpresa).',
    passos: [
      'Quando o PDF chegar no WhatsApp, informar a data da visita e a nota em % (índice de conformidade do relatório).',
      'Anexar o PDF e salvar: a tarefa fica feita sozinha e o relatório aparece em Links importantes.',
      'Se ela não vier no mês, usar "Não houve" e explicar.',
    ],
  },
  {
    id: 'nutri-2', regra: 'no_mes', visita: 2, grupo: 'Todo mês', lancamento: 'nutri',
    titulo: '2º relatório da nutricionista', quando: 'Uma vez no mês, depois do 1º, quando a nutricionista mandar o relatório.',
    passos: [
      'Quando o PDF chegar no WhatsApp, informar a data da visita e a nota em % (índice de conformidade do relatório).',
      'Anexar o PDF e salvar: a tarefa fica feita sozinha e o relatório aparece em Links importantes.',
      'Se ela não vier no mês, usar "Não houve" e explicar.',
    ],
  },
  {
    id: 'planilhas-cozinha', regra: 'mensal', dias: [1], ajuste: 'antes', grupo: 'Todo mês', unidades: ['SM'],
    titulo: 'Planilhas da cozinha', quando: 'Todo dia 1. Se cair no fim de semana, na sexta antes.',
    passos: [
      'Imprimir as planilhas de temperatura dos equipamentos (incluindo a de alimentos quentes), de limpeza da fritadeira e de recebimento de mercadorias.',
      'Entregar à supervisora da cozinha.',
      'Recolher as planilhas preenchidas do mês anterior e arquivar.',
      'Arquivar também as notas de produtos do mês.',
    ],
  },
  {
    id: 'balanco-estoque', regra: 'mensal', dias: [1, 16], ajuste: 'antes', grupo: 'Todo mês',
    titulo: 'Balanço de estoque', quando: 'Dias 1 e 16, antes de a loja abrir. Se cair na sua folga, a contagem continua sendo no dia: combine antes quem vai contar.',
    passos: [
      'Garantir que alguém conte o estoque no dia certo, antes da operação (se for fim de semana, combinar na sexta).',
      'Contar os itens de CMV, na ordem da planilha (por fornecedor), com a unidade de cada item.',
      'Lançar as quantidades na planilha de insumos, numa aba nova com a data.',
      'Revisar a cotação de cada item pelo valor da última nota de compra (no Conta Azul).',
      'Enviar a planilha ao financeiro pelo WhatsApp.',
    ],
  },
  {
    id: 'folha', regra: 'mensal', dias: [0], ajuste: 'depois', grupo: 'Todo mês',
    titulo: 'Variáveis da folha para o contador', quando: 'No último dia do mês, sobre o próprio mês. Se cair no fim de semana, na segunda.',
    passos: [
      'Durante o mês, registrar em Rotina › Variáveis da folha cada falta, atraso, atestado (com a foto), feriado trabalhado e observação, conforme acontecem.',
      'Conferir os feriados trabalhados na escala.',
      'Na mesma aba, resolver os consumos a atribuir e conferir se todos os caixas do mês foram fechados (a quebra de caixa e os vales vêm deles).',
      'Tocar em "Copiar para o contador" e mandar no WhatsApp do contador, com as fotos dos atestados e cópia para o dono.',
      'Incentivos não vão na folha.',
    ],
  },
  {
    id: 'notas-servico', regra: 'dia_util', n: 5, grupo: 'Todo mês',
    titulo: 'Notas de serviço para a contabilidade', quando: 'Até o 5º dia útil do mês.',
    passos: [
      'Procurar no e-mail (do dono e da empresa) as notas de serviço do mês anterior.',
      'Prestadores de todo mês: Alloy, 99Food, iFood, Delivery Much, Goomer, Atta (tablets), Cametra (medicina do trabalho), marketing, financeiro, contador, Claro Internet, Amigo Internet, Desinservice e a nota de cada motoboy que trabalhou no mês.',
      'Incluir as notas dos serviços avulsos do mês (dedetização, caixa d\'água, manutenções).',
      'Juntar todas e mandar de uma vez ao contador pelo WhatsApp. Anotar aqui as que faltaram.',
    ],
  },

  // ---------- Quando acontecer ----------
  {
    id: 'mudanca-cardapio', regra: 'demanda', grupo: 'Quando acontecer',
    titulo: 'Mudança de cardápio pedida pelo dono', quando: 'Quando o dono pedir uma mudança de preço ou produto.',
    passos: [
      'Mudar primeiro na Saipos.',
      'Repetir no site (Alloy) e no Goomer com o mesmo preço.',
      'Repetir no iFood, na 99Food e no Delivery Much com R$ 0,90 a mais se for burger, acompanhamento ou combo.',
      'Escrever na observação o que mudou e confirmar ao dono.',
    ],
  },
];

// Tarefas que deixaram de existir (dono, 12/12/2026: viraram parte do "Fechar o caixa"), só para o Histórico.
const ANTIGAS = [
  { id: 'lancar-erros', regra: 'caixa', titulo: 'Lançar os erros do dia', passos: [] },
  { id: 'consumos', regra: 'caixa', titulo: 'Conferir consumos e vales', passos: [] },
  { id: 'atestado', regra: 'demanda', titulo: 'Atestado ou falta de funcionário', passos: [] },
];
export const POR_ID = Object.fromEntries([...TAREFAS, ...ANTIGAS].map((t) => [t.id, t]));
export const GRUPOS = ['Todo dia', 'Toda semana', 'Todo mês', 'Quando acontecer'];

// A rotina começa a contar a partir deste dia: antes dele nada aparece como atrasado.
const INICIOS = { SM: '2026-12-08', SP: '2026-12-14' };
export let INICIO_ROTINA = INICIOS.SM;

// Unidade da rotina aberta na tela (a Rotina chama usarUnidade ao abrir).
let UNIDADE = 'SM';
export function usarUnidade(codigo) {
  UNIDADE = codigo;
  INICIO_ROTINA = INICIOS[codigo] ?? INICIOS.SM;
}
export const tarefasAtivas = () => TAREFAS.filter((t) => !t.unidades || t.unidades.includes(UNIDADE));

// ---------- Datas (sempre em texto AAAA-MM-DD, horário de Brasília) ----------
const pad = (n) => String(n).padStart(2, '0');
export const isoDe = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const dataDe = (iso) => new Date(iso + 'T12:00:00Z');
export const somarDias = (iso, n) => { const d = dataDe(iso); d.setUTCDate(d.getUTCDate() + n); return isoDe(d); };
export const diaSemana = (iso) => dataDe(iso).getUTCDay();
export const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

// Feriados nacionais (fixos + Sexta-feira Santa), para contar dias úteis.
function pascoa(ano) {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${pad(mes)}-${pad(dia)}`;
}
const feriadosCache = {};
export function feriados(ano) {
  if (!feriadosCache[ano]) {
    const fixos = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'].map((md) => `${ano}-${md}`);
    feriadosCache[ano] = new Set([...fixos, somarDias(pascoa(ano), -2)]);
  }
  return feriadosCache[ano];
}
export const fimDeSemana = (iso) => [0, 6].includes(diaSemana(iso));
export const diaUtil = (iso) => !fimDeSemana(iso) && !feriados(Number(iso.slice(0, 4))).has(iso);

function nEsimoDiaUtil(ano, mes, n) {
  let iso = `${ano}-${pad(mes)}-01`, conta = 0;
  for (;;) {
    if (diaUtil(iso)) { conta += 1; if (conta === n) return iso; }
    iso = somarDias(iso, 1);
  }
}

// Dia em que a ocorrência aparece para o assistente (sempre de segunda a sexta).
function diaDeMostrar(tarefa, referencia) {
  const ds = diaSemana(referencia);
  if (tarefa.regra === 'caixa') {
    // Seg a qui → dia seguinte; sex, sáb e dom → segunda.
    return somarDias(referencia, ds === 5 ? 3 : ds === 6 ? 2 : 1);
  }
  if (tarefa.regra === 'mensal' && fimDeSemana(referencia)) {
    return tarefa.ajuste === 'depois' ? somarDias(referencia, ds === 6 ? 2 : 1) : somarDias(referencia, ds === 6 ? -1 : -2);
  }
  return referencia;
}

// Todas as ocorrências cujo dia de mostrar fica entre "de" e "ate" (inclusive).
// Cada uma: { tarefa, referencia, mostrar, prazo }.
export function ocorrencias(de, ate) {
  const lista = [];
  // Referências possíveis: um pouco antes de "de" (o caixa de sexta aparece na segunda) e um pouco
  // depois de "ate" (o balanço de sábado aparece na sexta).
  const fim = somarDias(ate, 3);
  for (let ref = somarDias(de, -3); ref <= fim; ref = somarDias(ref, 1)) {
    const dia = Number(ref.slice(8, 10));
    for (const t of tarefasAtivas()) {
      let vale = false;
      if (t.regra === 'caixa') vale = true;
      else if (t.regra === 'semanal') vale = t.dias.includes(diaSemana(ref));
      else if (t.regra === 'mensal') vale = t.dias.includes(dia) || (t.dias.includes(0) && ref === ultimoDiaDoMes(ref));
      if (!vale) continue;
      const mostrar = diaDeMostrar(t, ref);
      if (mostrar < de || mostrar > ate) continue;
      lista.push({ tarefa: t, referencia: ref, mostrar, prazo: mostrar });
    }
  }
  // Prazo em dia útil: aparece no 1º dia útil do mês, com o prazo no N-ésimo (que pode cair depois de "ate").
  for (const t of tarefasAtivas().filter((x) => x.regra === 'dia_util')) {
    for (let mes = de.slice(0, 7) + '-01'; mes <= ate; mes = somarDias(mes, 32).slice(0, 7) + '-01') {
      const [ano, m] = mes.split('-').map(Number);
      const mostrar = nEsimoDiaUtil(ano, m, 1);
      if (mostrar < de || mostrar > ate) continue;
      lista.push({ tarefa: t, referencia: nEsimoDiaUtil(ano, m, t.n), mostrar, prazo: nEsimoDiaUtil(ano, m, t.n) });
    }
  }
  return lista.sort((a, b) => (a.mostrar < b.mostrar ? -1 : a.mostrar > b.mostrar ? 1 : TAREFAS.indexOf(a.tarefa) - TAREFAS.indexOf(b.tarefa) || (a.referencia < b.referencia ? -1 : 1)));
}

const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const nomeDia = (iso) => SEMANA[diaSemana(iso)];
const ultimoDiaDoMes = (mes) => { const [a, m] = mes.split('-').map(Number); return `${mes.slice(0, 8)}${pad(new Date(Date.UTC(a, m, 0)).getUTCDate())}`; };

// Tarefas "no_mes" (sem dia fixo) do mês de "mes" (AAAA-MM-01).
export function ocorrenciasDoMes(mes) {
  return tarefasAtivas().filter((t) => t.regra === 'no_mes')
    .map((t) => ({ tarefa: t, referencia: mes, mostrar: mes, prazo: ultimoDiaDoMes(mes) }));
}

// CMV: a tarefa do dia 5 lança a 2ª quinzena do mês anterior; a do dia 20, a 1ª quinzena do mês.
export function quinzenaDoCmv(referencia) {
  if (Number(referencia.slice(8, 10)) > 15) return referencia.slice(0, 8) + '01';
  return somarDias(referencia.slice(0, 8) + '01', -1).slice(0, 8) + '16';
}
export const rotuloQuinzena = (inicio) => `${inicio.endsWith('-01') ? '1ª' : '2ª'} quinzena de ${MESES[Number(inicio.slice(5, 7)) - 1]}`;
export const dataCurta = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
export const dataLonga = (iso) => `${Number(iso.slice(8, 10))} de ${MESES[Number(iso.slice(5, 7)) - 1]}`;

// Texto que diz a que dia a ocorrência se refere (ex.: "caixa de sábado, 06/12").
export function rotuloReferencia(o) {
  const t = o.tarefa;
  if (t.regra === 'caixa') return `${nomeDia(o.referencia)}, ${dataCurta(o.referencia)}`;
  if (t.regra === 'dia_util') return `prazo ${nomeDia(o.referencia)}, ${dataCurta(o.referencia)}`;
  if (t.id === 'cmv') return rotuloQuinzena(quinzenaDoCmv(o.referencia));
  if (t.id === 'folha') return `de ${MESES[Number(o.referencia.slice(5, 7)) - 1]}`;
  if (t.regra === 'no_mes') return `de ${MESES[Number(o.referencia.slice(5, 7)) - 1]}`;
  if (t.regra === 'mensal' && o.referencia !== o.mostrar) return `do dia ${dataCurta(o.referencia)} (${nomeDia(o.referencia)})`;
  if (t.id === 'avaliacoes') return diaSemana(o.referencia) === 1 ? 'de sexta a domingo' : 'de segunda a quinta';
  return '';
}
