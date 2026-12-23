// Simulação para conferir as telas sem login e sem banco (dados inventados; nada daqui é real).
// Usada por testes/conferir-telas.mjs (no GitHub, antes de cada publicação) e à mão em
// http://localhost:5173/?papel=dono&un=SM seguido de import('/_testes/simulacao.js') no console.
// Parâmetros do endereço: papel (dono|gerente|administrativo|funcionario), un (SM|SP), setor, ate (data das vendas),
// bv (burgers vendidos), enc=1 (mês encerrado), fech=1 (mês fechado pelo dono), semavisos=1.
const q = new URLSearchParams(location.search);
const PAPEL = q.get('papel');
const UN = q.get('un') || 'SP';
const mm = (meta, sup, pm, ps, maior, pub) => ({ meta, super_meta: sup, premio_meta: pm, premio_super: ps, maior_melhor: maior, publico: pub });
const base = {
  cmv: mm(36, 35, 60, 120, false, 'todos'), ifood: mm(4.9, 4.95, 30, 60, true, 'todos'), nutri: mm(85, 95, 30, 60, true, 'cozinha,producao'),
  burgers: mm(7000, 8000, 60, 120, true, 'todos'), ticket_balcao: { meta: 70, super_meta: null }, ticket_delivery: { meta: 90, super_meta: null },
};
const M_SM = { ...base, cozinha: mm(450, 390, 60, 120, false, 'cozinha'), aguardando: mm(180, 165, 60, 120, false, 'atendimento'), erros_cozinha: mm(0.8, 0.5, 60, 120, false, 'cozinha'), erros_atendimento: mm(0.8, 0.5, 60, 120, false, 'atendimento') };
const M_SP = { ...base, cozinha: mm(450, 390, 60, 120, false, 'todos'), erros: mm(0.8, 0.5, 60, 120, false, 'todos'), keeta: mm(4.9, 4.95, 30, 60, true, 'todos'), f99: mm(4.9, 4.95, 30, 60, true, 'todos') };
const M = UN === 'SP' ? M_SP : M_SM;
const MES = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 8) + '01';
const ATE = q.get('ate') || MES.slice(0, 8) + '07';
const painel = { mes: MES, metas: M, unidade: UN, faturamento: 49534, pedidos: 734, burgers_vendidos: 1100, atualizado_ate: ATE, canais: [], ticket: { balcao: {}, delivery: {} }, ultimos_dias: [], produtos: [], burgers: [], combos: { total: 0, bebida: [], burger: [], adicional: [] } };
const ind = {
  cmv: [], mes: MES, metas: M, nutri: [], pedidos: 734, unidade: UN, notas: [],
  erros: { dias_lancados: 0, qtd_cozinha: 0, qtd_atendimento: 0, custo_cozinha: 0, custo_atendimento: 0, qtd_geral: 0, custo_geral: 0 },
  funcionarios: { cozinha: 7, atendimento: 3 }, cozinha: { pedidos: 734, segundos: 289, excluidos: 0 },
  cozinha_todos_os_tipos: UN === 'SP', aguardando: { pedidos: 385, segundos: 721, excluidos: 39, limite_seg: 1800 },
  mes_fechado: false, mes_encerrado: Boolean(q.get('enc') || q.get('fech')), atualizado_ate: ATE, burgers_vendidos: Number(q.get('bv') || 0), cozinha_limite_seg: 2400,
  ...(q.get('fech') ? { fechamento: { em: '2026-11-03T12:00:00Z', por: 'Dono Teste', premios: { cozinha: { bruto: 180, desconto: 12.5, liquido: 167.5 }, atendimento: { bruto: 60, desconto: 0, liquido: 60 }, producao: { bruto: 30, desconto: 0, liquido: 30 } } } } : {}),
};
const comp = { mes: MES, total: { pedidos: 1, faturamento: 1 }, unidades: [{ unidade: 'SM', nome: 'Santa Maria', metas: M_SM }, { unidade: 'SP', nome: 'São Paulo', metas: M_SP }] };
const avisos = q.get('semavisos') ? null : {
  saipos: { atrasada: true, ultima_ok: '2026-11-08T09:11:39Z', ultimo_erro: 'x' },
  erros_sem_lancar: ['2026-10-01', '2026-10-02', '2026-10-05', '2026-10-06', '2026-10-08', '2026-10-09', '2026-11-08', '2026-11-09'],
  cmv_sem_lancar: ['2026-10-16'], notas_sem_lancar: ['2026-10-01', '2026-10-16'], nutri_faltando: { mes: '2026-10-01', visitas: 1 },
};
const U = [{ codigo: 'SM', nome: 'Santa Maria', sincronizar: true, ordem: 1 }, { codigo: 'SP', nome: 'São Paulo', sincronizar: true, ordem: 2 }];
const uAtual = U.find((u) => u.codigo === UN);
const R = {
  dono: { p: { id: 'p0', nome: 'Dono Teste', ativo: true, user_id: 'u1', eh_dono: true }, v: [], u: U },
  gerente: { p: { id: 'p1', nome: 'Gerente Teste', ativo: true, user_id: 'u1', eh_dono: false }, v: [{ pessoa_id: 'p1', unidade: UN, papel: 'gerente', setor: null, ativo: true }], u: [uAtual] },
  administrativo: { p: { id: 'p2', nome: 'Assistente Teste', ativo: true, user_id: 'u1', eh_dono: false }, v: [{ pessoa_id: 'p2', unidade: UN, papel: 'administrativo', setor: null, ativo: true }], u: [uAtual] },
  funcionario: { p: { id: 'p1', nome: 'Func Teste', ativo: true, user_id: 'u1', eh_dono: false }, v: [{ pessoa_id: 'p1', unidade: UN, papel: 'funcionario', setor: q.get('setor') || 'atendimento', ativo: true, acesso_cofre: Boolean(q.get('cofre')) }], u: [uAtual] },
}[PAPEL];
// Rotina do administrativo: o caixa de ontem fechado e uma tarefa "não se aplica".
const HOJE = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const ONTEM = new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const T = {
  pessoas: [R.p],
  rotina_execucoes: [
    { id: 'r1', unidade: UN, tarefa: 'fechar-caixa', referencia: ONTEM, sob_demanda: false, status: 'feita', observacao: 'Sobrou R$ 1,19.', arquivos: [{ caminho: 'x/caixa.pdf', nome: 'caixa.pdf' }], feita_por: 'p2', feita_por_nome: 'Assistente Teste', feita_em: HOJE + 'T12:10:00Z' },
    { id: 'r2', unidade: UN, tarefa: 'cancelados', referencia: ONTEM, sob_demanda: false, status: 'nao_se_aplica', observacao: 'Nenhum cancelado.', arquivos: [], feita_por: 'p2', feita_por_nome: 'Assistente Teste', feita_em: HOJE + 'T12:20:00Z' }], unidades: R.u, pessoa_unidades: R.v, documentos: [
    { id: 'd1', unidade: UN, categoria: 'Vigilância Sanitária', nome: 'Dedetização', vencimento: ONTEM, realizado_em: null, contato: 'Empresa X', observacao: null, arquivos: [{ caminho: 'x', nome: 'dedetizacao.pdf', enviado_em: HOJE + 'T10:00:00Z' }] },
    { id: 'd2', unidade: UN, categoria: 'Prefeitura', nome: 'Alvará de funcionamento', vencimento: HOJE, realizado_em: null, contato: null, observacao: null, arquivos: [] },
    { id: 'd3', unidade: UN, categoria: 'Empresa', nome: 'Contrato social', vencimento: null, realizado_em: null, contato: null, observacao: null, arquivos: [] },
    { id: 'd4', unidade: UN, categoria: 'Funcionários', nome: 'Exames periódicos', vencimento: HOJE, realizado_em: null, contato: null, observacao: null, arquivos: [], pessoas: [{ nome: 'Pessoa Um', realizado_em: null, vencimento: HOJE }, { nome: 'Pessoa Dois', realizado_em: null, vencimento: '2027-06-30' }] }],
  links_importantes: [{ id: 'l1', unidade: UN, titulo: 'Planilha de consumos', icone: 'planilha', url: 'https://exemplo.com', ordem: 1, arquivo: null }, { id: 'l2', unidade: UN, titulo: 'Escala mensal', icone: 'calendario', url: null, ordem: 2, arquivo: UN + '/escala-mensal.pdf', arquivo_em: null }],
  // Fechamento do caixa: vendas do dia com as formas de pagamento e dois fechamentos do mês.
  saipos_vendas: [
    { total: 120, cancelada: false, canal_original: 'iFood', pagamentos: [{ tipo: 'Pagamento Online Ifood', valor: 100 }, { tipo: 'Voucher Parceiro Desconto', valor: 20 }] },
    { total: 80, cancelada: false, canal_original: null, pagamentos: [{ tipo: 'Dinheiro', valor: 50 }, { tipo: 'TEF Débito', valor: 30 }] },
    { total: 45.5, cancelada: false, canal_original: 'iFood', pagamentos: [{ tipo: 'Pagamento não cadastrado', valor: 45.5 }] },
    { total: 60, cancelada: true, canal_original: 'Liga', pagamentos: [{ tipo: 'Crédito', valor: 60 }] }],
  caixa_fechamentos: [
    { dia: ONTEM, status: 'fechado', resultado: -12.4, fechado_por_nome: 'Assistente Teste', atualizado_por_nome: 'Assistente Teste', valores: { frees: 120, entregadores: 300, retiradas: 571.4, retiradas_lista: [{ tipo: 'troco', valor: 1.4, descricao: 'Troco' }, { tipo: 'free', valor: 120, descricao: 'Pagamento free' }, { tipo: 'cofre', valor: 450, descricao: 'Sangria' }, { tipo: 'vale', valor: 50, descricao: 'Vale', pessoa_id: 'a1', pessoa: 'Atendente Um' }] } },
    { dia: MES, status: 'rascunho', resultado: 0, fechado_por_nome: null, atualizado_por_nome: 'Assistente Teste' }],
  // Quebra de caixa: atendentes inventadas (uma no primeiro mês) e férias.
  atendentes: [
    { pessoa_id: 'a1', papel: 'funcionario', setor: 'atendimento', ativo: true, data_inicio: '2026-10-08', data_fim: null, pessoas: { nome: 'Atendente Um', ativo: true } },
    { pessoa_id: 'a2', papel: 'funcionario', setor: 'atendimento', ativo: true, data_inicio: '2026-10-08', data_fim: null, pessoas: { nome: 'Atendente Dois', ativo: true } },
    { pessoa_id: 'a3', papel: 'funcionario', setor: 'atendimento', ativo: true, data_inicio: MES, data_fim: null, pessoas: { nome: 'Atendente Nova', ativo: true } }],
  // Consumos: um cliente ligado, um sem dono, uma comanda geral dividida pela metade e fiado de entregador.
  consumos_fiado: [
    { id_sale: 1, data: MES, cliente_id: 10, cliente_nome: 'Cliente Ligado', valor_func: 25, valor_ent: 0, partes_func: [25], cancelada: false },
    { id_sale: 2, data: MES, cliente_id: 11, cliente_nome: 'Cliente Novo', valor_func: 9, valor_ent: 0, partes_func: [9], cancelada: false },
    { id_sale: 3, data: MES, cliente_id: null, cliente_nome: null, valor_func: 41, valor_ent: 12, partes_func: [32, 9], cancelada: false }],
  consumo_clientes: [{ cliente_id: 10, pessoa_id: 'a2', geral: false }],
  consumo_atribuicoes: [{ id: 1, id_sale: 3, pessoa_id: 'a1', valor: 32 }],
  // Caixa cofre: contas do DRE inventadas, um saldo inicial, um gasto e uma sangria conferida com diferença.
  dre_contas: [{ id: 1, grupo: 'Custos Variáveis', nome: 'Mercado', ordem: 1 }, { id: 2, grupo: 'Gastos Fixos', nome: 'Gás', ordem: 2 }, { id: 3, grupo: 'Custos com Vendas', nome: 'Descontos', ordem: 3, fonte: 'saipos_descontos' }, { id: 4, grupo: 'Despesas com Pessoas', nome: 'Extras Pagos em Caixa', ordem: 4, fonte: 'caixa_frees_dinheiro' }, { id: 5, grupo: 'Impostos e deduções', nome: 'ICMS', ordem: 5 }, { id: 6, grupo: 'Custos Variáveis', nome: 'Balanço de estoque', ordem: 6, fonte: 'balanco_estoque' }, { id: 7, grupo: 'Custos Variáveis', nome: 'Consumo Funcionários', ordem: 7, fonte: 'consumo_equipe_menos' }, { id: 8, grupo: 'Despesas com Pessoas', nome: 'Lanches Equipe', ordem: 8, fonte: 'consumo_equipe' }],
  cmv_quinzena: [{ inicio: MES, estoque_inicial: 1000, estoque_final: 900 }, { inicio: MES.slice(0, 8) + '16', estoque_inicial: 900, estoque_final: 750 }],
  parametros: [{ chave: 'dre_lanches_equipe', valor: 300, vale_a_partir_de: '2026-10-01' }],
  // Marketing: um post, uma data, um material, um gasto e um orçamento inventados.
  mkt_posts: [{ id: 1, unidade: UN, data: MES, tipo: 'reels', frente: 'Instagram e Facebook (Meta)', titulo: 'Reels de teste', status: 'agendado', material_id: 1, observacao: null }],
  mkt_datas: [{ id: 1, unidade: null, dia: MES, nome: 'Data de teste', camada: 'grande' }],
  mkt_materiais: [{ id: 1, unidade: UN, data: MES, tipo: 'video', titulo: 'Vídeos de teste', link: 'https://drive.google.com/teste' }],
  mkt_gastos: [{ id: 1, unidade: UN, data: MES, frente: 'Mídia offline', descricao: 'Plaquinhas de teste', valor: 500 }],
  mkt_orcamentos: [{ unidade: UN, mes: MES.slice(0, 8) + '01', frente: 'Mídia offline', valor: 400 }],
  // Histórico do DRE: mesmo mês do ano anterior, com uma linha de nome antigo (aparece como 'só em').
  dre_historico: [{ mes: '2025-10-01', grupo: 'Faturamento', linha: 'Faturamento Com Produtos', ordem: 1, valor: 80000 }, { mes: '2025-10-01', grupo: 'Faturamento', linha: 'Faturamento Com Serviço de Tele Entrega', ordem: 2, valor: 8000 }, { mes: '2025-10-01', grupo: 'Impostos e deduções', linha: 'DAS - Simples Nacional', ordem: 3, valor: 7000 }, { mes: '2025-10-01', grupo: 'Gastos Fixos', linha: 'Gás', ordem: 4, valor: 3000 }, { mes: '2025-10-01', grupo: 'Custos Variáveis', linha: 'Mercado', ordem: 5, valor: -250 }, { mes: '2025-10-01', grupo: 'Receitas Não Operacionais', linha: 'Mercadoria Bonificada/Descontos incondicionais', ordem: 6, valor: 120 }],
  // Notas de serviço (Financeiro › Notas): uma a conferir sem valor, uma conferida e uma que não é da empresa.
  notas_servico: [
    { id: 1, situacao: 'a_conferir', prestador: 'Prestador Teste SA', cnpj_prestador: '11222333000144', numero: '123', emitida_em: MES, valor: null, tomador: 'Fulano de Tal', cnpj_tomador: '', descricao: 'Comissão', link: 'https://exemplo.gov.br/nota', unidade: null, duvida: 'Valor não informado no e-mail.', gmail_id: 'abc1' },
    { id: 2, situacao: 'ok', prestador: 'Sistema Teste Ltda', cnpj_prestador: '22333444000155', numero: '456', emitida_em: MES, valor: 199.9, tomador: 'Empresa Teste', cnpj_tomador: '37208946000158', descricao: 'Mensalidade', link: null, unidade: UN, dre_conta_id: 2, duvida: null, gmail_id: 'abc2' },
    { id: 3, situacao: 'ignorada', prestador: 'Clínica Teste', cnpj_prestador: '33444555000166', numero: '7', emitida_em: MES, valor: 80, tomador: 'Pessoa Teste', cnpj_tomador: '', descricao: 'Consulta', link: null, unidade: null, duvida: null, gmail_id: 'abc3' }],
  notas_emails: [{ lido_em: '2026-12-20T10:00:00Z' }],
  // Notas de compra (Financeiro › Notas de compra): uma completa com itens e duplicata, uma só com o resumo e uma cancelada.
  notas_compra: [
    { chave: '1'.repeat(44), cnpj_emitente: '11222333000144', emitente: 'Fornecedor Teste SA', numero: '123', serie: '1', emitida_em: MES + 'T10:00:00-03:00', valor: 989.87, tipo_nf: '1', natureza: 'Venda', situacao: 'autorizada', completa: true, itens: [{ descricao: 'Batata teste 2,25kg', quantidade: 72, unidade: 'KG', valor_unitario: 13.49, valor: 971.28 }], duplicatas: [{ numero: '001', vencimento: MES, valor: 989.87 }], ciencia_em: null, ciencia_erro: null },
    { chave: '4'.repeat(44), cnpj_emitente: '22333444000155', emitente: 'Bebidas Teste Ltda', numero: '8', serie: '1', emitida_em: new Date(Date.parse(MES + 'T10:00:00-03:00') - 864e5).toISOString(), dre_mes: MES, valor: 120, tipo_nf: '1', natureza: 'Venda', situacao: 'autorizada', completa: true, itens: [], duplicatas: [], ciencia_em: null, ciencia_erro: null },
    { chave: '2'.repeat(44), cnpj_emitente: '22333444000155', emitente: 'Bebidas Teste Ltda', numero: '', serie: '', emitida_em: MES + 'T11:00:00-03:00', valor: 500, tipo_nf: '1', natureza: '', situacao: 'autorizada', completa: false, itens: [], duplicatas: [], ciencia_em: null, ciencia_erro: null },
    { chave: '3'.repeat(44), cnpj_emitente: '22333444000155', emitente: 'Bebidas Teste Ltda', numero: '9', serie: '1', emitida_em: MES + 'T12:00:00-03:00', valor: 80, tipo_nf: '1', natureza: 'Venda', situacao: 'cancelada', completa: true, itens: [], duplicatas: [], ciencia_em: null, ciencia_erro: null }],
  sefaz_consultas: [{ cnpj: '37208946000158', unidade: UN, ult_nsu: '8739', max_nsu: '8739', consultado_em: '2026-12-21T10:00:00Z', erro: null, erro_em: null }],
  // Extratos (Financeiro › Extratos): uma conta, uma linha pendente com sugestão pelo histórico, uma pendente sem sugestão e uma já escolhida.
  extrato_contas: [{ id: 1, unidade: UN, banco: '748', agencia: '0123', conta: '45678-9', nome: 'Sicredi teste', saldo: 9876.54, saldo_em: MES }],
  extrato_importacoes: [{ id: 1, conta_id: 1, arquivo: 'extrato.ofx', inicio: MES, fim: MES, linhas: 3, novas: 3, importado_em: '2026-12-22T10:00:00Z' }],
  extrato_lancamentos: [
    { id: 1, conta_id: 1, unidade: UN, fitid: 'a', data: MES, valor: -989.87, tipo: 'DEBIT', descricao: 'PIX ENVIADO FORNECEDOR TESTE', chave: 'PIX ENVIADO FORNECEDOR TESTE', situacao: 'pendente', dre_conta_id: null, motivo: null, observacao: null },
    { id: 2, conta_id: 1, unidade: UN, fitid: 'b', data: MES, valor: 500, tipo: 'CREDIT', descricao: 'REPASSE TESTE', chave: 'REPASSE TESTE', situacao: 'pendente', dre_conta_id: null, motivo: null, observacao: null },
    { id: 3, conta_id: 1, unidade: UN, fitid: 'c', data: MES, valor: -80, tipo: 'DEBIT', descricao: 'GAS TESTE', chave: 'GAS TESTE', situacao: 'sem_nota', dre_conta_id: 2, motivo: null, competencia: MES, observacao: 'Botijão' },
    { id: 4, conta_id: 1, unidade: UN, fitid: 'd', data: MES, valor: -199.9, tipo: 'DEBIT', descricao: 'SISTEMA TESTE', chave: 'SISTEMA TESTE', situacao: 'nota', dre_conta_id: 2, motivo: null, observacao: null },
    { id: 5, conta_id: 1, unidade: UN, fitid: 'e', data: MES, valor: -37.4, tipo: 'DEBIT', descricao: 'TARIFA TESTE PACOTE DE SERVICOS COM DESCRICAO COMPRIDA', chave: 'TARIFA TESTE PACOTE DE SERVICOS COM DESCRICAO COMPRIDA', situacao: 'pendente', dre_conta_id: null, motivo: null, observacao: null }],
  // Conciliação: a linha 'd' já está ligada à nota de serviço; a 'a' casa com a nota do Fornecedor Teste (mesmo valor e nome).
  nota_pagamentos: [{ id: 1, unidade: UN, lancamento_id: 4, nota_compra: null, nota_servico: 2, parcela: '', valor: 199.9, forma: null, pago_em: MES }],
  fornecedor_regras: [{ unidade: UN, cnpj: '22333444000155', chave: 'SISTEMA TESTE', dre_conta_id: 2, atualizada_em: '2026-12-22T10:00:00Z' }],
  extrato_regras: [{ unidade: UN, chave: 'PIX ENVIADO FORNECEDOR TESTE', situacao: 'sem_nota', dre_conta_id: 1, motivo: null }],
  dre_valores: [{ unidade: UN, mes: MES.slice(0, 8) + '01', conta_id: 5, valor: 1500, observacao: 'Guia de teste' }],
  cofre_lancamentos: [{ id: 1, unidade: UN, data: MES, tipo: 'entrada', descricao: 'Saldo inicial', valor: 1000, conta_id: null, comprovante: null }, { id: 2, unidade: UN, data: MES, tipo: 'saida', descricao: 'Mercado de teste', valor: 80.5, conta_id: 1, comprovante: 'SM/cofre/x.jpg' }],
  cofre_sangrias: [{ unidade: UN, dia: MES, esperado: 300, recebido: 290, observacao: 'Faltou uma nota' }],
  ferias: [{ id: 1, pessoa_id: 'a2', inicio: MES, fim: MES.slice(0, 8) + '03' }],
  folha_registros: [{ id: 1, pessoa_id: 'a1', tipo: 'falta', data: MES, ate: null }, { id: 2, pessoa_id: 'a1', tipo: 'atraso', data: MES, minutos: 15 }, { id: 3, pessoa_id: 'a2', tipo: 'atestado', data: MES, ate: MES.slice(0, 8) + '02', anexo: 'SM/x/atestado.jpg' }, { id: 4, pessoa_id: null, tipo: 'observacao', data: MES, observacao: 'Observação geral de teste' }],
  etiqueta_insumos: [{ id: 'a', nome: 'Descarte', categoria: 'Outros', metodos: [] }, { id: 'b', nome: 'Nutella', categoria: 'Doces', metodos: [{ metodo: 'ambiente', dias: 90 }] }],
  etiqueta_historico: [
    { insumo: 'Descarte', metodo: null, validade: null, manipulado_em: '2026-10-25T20:00:00Z', criado_em: '2026-10-25T20:00:00Z', responsavel: 'Fulano', copias: 1 },
    { insumo: 'Nutella', metodo: 'ambiente', validade: '2027-01-23', manipulado_em: '2026-10-25T20:00:00Z', criado_em: '2026-10-25T20:00:00Z', responsavel: 'Fulano', copias: 2 }],
  alteracoes: [
    { em: '2026-11-09T20:00:00Z', por_nome: 'Gerente Teste', tabela: 'erros_diarios', referencia: '2026-11-08', operacao: 'alterou', antes: { custo_cozinha: 10, erros_cozinha: 1 }, depois: { custo_cozinha: 25, erros_cozinha: 1 } },
    { em: '2026-11-03T12:00:00Z', por_nome: 'Dono Teste', tabela: 'fechamentos', referencia: '2026-10-01', operacao: 'fechou', antes: null, depois: {} },
    { em: '2026-11-02T12:00:00Z', por_nome: 'Gerente Teste', tabela: 'nutri_visitas', referencia: '2026-10-01 visita 2', operacao: 'incluiu', antes: null, depois: { nota_pct: 92, data_visita: '2026-10-28' } }],
  metas: Object.entries(M).map(([indicador, m]) => ({ unidade: UN, indicador, vale_a_partir_de: '2026-10-01', maior_melhor: true, publico: 'todos', premio_meta: null, premio_super: null, ...m })),
};
const erros = [];
addEventListener('error', (e) => erros.push(e.message));
addEventListener('unhandledrejection', (e) => erros.push(String(e.reason)));
try { localStorage.setItem('qc_unidade', UN); } catch { /* sem armazenamento */ }
const { supabase } = await import('/js/supabase.js');
supabase.auth.getSession = async () => ({ data: { session: { user: { id: 'u1' } } } });
const dre_faturamento = { pedidos: 1234, total: 98000, itens: 90000, entrega: 9000, acrescimo: 500, desconto: 1500, sem_detalhe: 0 };
const cofre_caixas = [{ dia: ONTEM, sangria: 450 }, { dia: MES, sangria: 300 }];
supabase.rpc = async (n) => ({ data: { painel_mes: painel, indicadores_mes: ind, comparativo_mes: comp, avisos, dre_faturamento, cofre_caixas }[n] ?? null, error: null });
supabase.from = (t) => {
  let r = T[t] ?? [];
  const p = new Proxy({}, { get: (o, k) => (k === 'then' ? (res) => res({ data: r, error: null }) : k === 'maybeSingle' || k === 'single' ? async () => ({ data: t === 'pessoas' ? r[0] : null, error: null })
    : k === 'eq' ? (c, v) => { if (t === 'pessoa_unidades' && c === 'setor' && v === 'atendimento') r = T.atendentes; return p; } : () => p) });
  return p;
};
location.hash = '';
await import('/js/app.js?t=' + Date.now());
await new Promise((r) => setTimeout(r, 600));
const abas = [];
const registrar = (id, nome) => {
  const conteudo = document.querySelector('.conteudo');
  abas.push({
    id, nome, letras: conteudo.innerText.length,
    largura: document.documentElement.scrollWidth, tela: innerWidth,
    erroNaTela: [...conteudo.querySelectorAll('.aviso-erro')].filter((e) => !e.closest('.avisos') && !e.classList.contains('et-aviso')).map((e) => e.textContent).join(' | ') || null,
    avisos: conteudo.querySelector('.avisos')?.innerText ?? null,
    resumo: conteudo.querySelector('.ind-resumo')?.innerText ?? null,
    historico: conteudo.querySelector('.alt-lista')?.innerText ?? null,
    cartoes: [...conteudo.querySelectorAll('.ind-title')].map((e) => `${e.textContent} [${e.parentElement.querySelector('.ind-aud')?.textContent ?? ''}]`),
  });
};
for (const b of [...document.querySelectorAll('nav.tabs button')]) {
  location.hash = b.dataset.aba;
  await new Promise((r) => setTimeout(r, 700));
  // Rotina: abre o "Fechar o caixa" (e, na parte Caixas, o 1º dia) para a tela do fechamento entrar na conferência.
  const abrirCaixa = async () => {
    for (const c of document.querySelectorAll('.conteudo .rt-cabeca')) if (c.textContent.includes('Fechar o caixa')) c.click();
    document.querySelector('.conteudo .cx-dia > summary')?.click();
    await new Promise((r) => setTimeout(r, 400));
  };
  await abrirCaixa();
  registrar(b.dataset.aba, b.textContent);
  // Partes dentro da aba (Etiquetas: Imprimir, Impressões, Insumos): entram como "aba:parte".
  for (const sub of [...document.querySelectorAll('.conteudo .et-subtabs button')].slice(1)) {
    sub.click();
    await new Promise((r) => setTimeout(r, 500));
    await abrirCaixa();
    registrar(`${b.dataset.aba}:${sub.dataset.sub}`, `${b.textContent} › ${sub.textContent}`);
  }
}
export default JSON.stringify({ papel: PAPEL, un: UN, abas, erros });
