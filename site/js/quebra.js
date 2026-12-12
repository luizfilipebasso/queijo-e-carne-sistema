// Quebra de caixa: as faltas dos caixas fechados do mês divididas entre as atendentes.
// Regras do dono (02/12 e 07/12/2026):
// - Divide igualmente entre as atendentes do mês (setor Atendimento, funcionário).
// - No primeiro mês do calendário (o mês em que entrou) a atendente fica de fora.
// - Quem está de férias no dia da falta fica de fora daquele dia; as outras dividem.
// - Sobras não abatem faltas.
// - Unidades sem a equipe cadastrada no sistema (SP; dono, 12/12/2026): a falta toda vai para "Atendente".
export const SEM_CADASTRO = ['SP'];
export const ATENDENTE = { pessoa_id: 'atendente', nome: 'Atendente' };
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { somarDias, dataCurta, hoje } from './rotina-tarefas.js';

const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fimDoMes = (mes) => somarDias(somarDias(`${mes}-01`, 32).slice(0, 7) + '-01', -1);

// Atendentes que contam na quebra do mês (vínculo ativo em algum dia do mês e fora do 1º mês).
export function atendentesDoMes(vinculos, mes) {
  const inicio = `${mes}-01`, fim = fimDoMes(mes);
  const ativos = vinculos.filter((v) => v.papel === 'funcionario' && v.setor === 'atendimento'
    && v.data_inicio <= fim && (v.data_fim ? v.data_fim >= inicio : v.ativo !== false));
  return {
    participam: ativos.filter((v) => v.data_inicio < inicio),
    primeiroMes: ativos.filter((v) => v.data_inicio >= inicio),
  };
}

// faltas: [{ dia, valor }] (valor positivo). Devolve o total por pessoa e os dias sem ninguém.
export function dividirQuebra({ faltas, vinculos, ferias, mes }) {
  const { participam, primeiroMes } = atendentesDoMes(vinculos, mes);
  const porPessoa = new Map(participam.map((v) => [v.pessoa_id, { pessoa_id: v.pessoa_id, total: 0, dias: 0 }]));
  const semNinguem = [];
  const deFerias = (pessoa, dia) => ferias.some((f) => f.pessoa_id === pessoa && f.inicio <= dia && f.fim >= dia);
  for (const { dia, valor } of [...faltas].sort((a, b) => a.dia.localeCompare(b.dia))) {
    const centavos = Math.round(valor * 100);
    if (centavos <= 0) continue;
    const quem = participam.filter((v) => v.data_inicio <= dia && (!v.data_fim || v.data_fim >= dia) && !deFerias(v.pessoa_id, dia));
    if (!quem.length) { semNinguem.push({ dia, valor }); continue; }
    // Divide em centavos; os centavos que sobram vão para as primeiras da lista.
    const parte = Math.floor(centavos / quem.length);
    let resto = centavos - parte * quem.length;
    for (const v of quem) {
      const p = porPessoa.get(v.pessoa_id);
      p.total += (parte + (resto-- > 0 ? 1 : 0)) / 100;
      p.dias += 1;
    }
  }
  for (const p of porPessoa.values()) p.total = Math.round(p.total * 100) / 100;
  return { pessoas: [...porPessoa.values()], primeiroMes, semNinguem };
}

// Bloco da quebra em Rotina › Variáveis da folha (antes ficava em Caixas). Devolve { elemento, pessoas }. fechados: linhas fechadas do mês (dia, resultado).
export async function blocoQuebra({ ctx, mes, fechados, diasSemFechar, aoMudar }) {
  const unidade = ctx.unidade.codigo;
  const inicio = `${mes}-01`, fim = fimDoMes(mes);
  const [vinc, fer] = await Promise.all([
    supabase.from('pessoa_unidades').select('pessoa_id, papel, setor, ativo, data_inicio, data_fim, pessoas(nome, ativo)')
      .eq('unidade', unidade).eq('papel', 'funcionario').eq('setor', 'atendimento'),
    supabase.from('ferias').select('id, pessoa_id, inicio, fim').eq('unidade', unidade)
      .lte('inicio', fim).gte('fim', inicio).order('inicio'),
  ]);
  if (vinc.error || fer.error) return { elemento: el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar a quebra: ' + (vinc.error || fer.error).message), pessoas: [] };

  const vinculos = (vinc.data ?? []).map((v) => ({ ...v, ativo: v.ativo && v.pessoas?.ativo !== false }));
  const nome = new Map(vinculos.map((v) => [v.pessoa_id, v.pessoas?.nome || '—']));
  const ferias = fer.data ?? [];
  const faltas = fechados.filter((x) => Number(x.resultado) < 0).map((x) => ({ dia: x.dia, valor: -Number(x.resultado) }));
  const semCadastro = SEM_CADASTRO.includes(unidade);
  const { pessoas, primeiroMes, semNinguem } = semCadastro
    ? { pessoas: [], primeiroMes: [], semNinguem: [] }
    : dividirQuebra({ faltas, vinculos, ferias, mes });
  if (semCadastro && faltas.length) {
    nome.set(ATENDENTE.pessoa_id, ATENDENTE.nome);
    pessoas.push({ pessoa_id: ATENDENTE.pessoa_id, total: Math.round(faltas.reduce((s, f) => s + f.valor, 0) * 100) / 100, dias: faltas.length });
  }
  pessoas.sort((a, b) => nome.get(a.pessoa_id).localeCompare(nome.get(b.pessoa_id), 'pt-BR'));
  const emAndamento = mes >= hoje().slice(0, 7);


  // Férias: lista do mês e formulário.
  const opcoes = vinculos.filter((v) => v.ativo || (v.data_fim && v.data_fim >= inicio));
  const selPessoa = el('select', { class: 'form-input', 'aria-label': 'Atendente' },
    el('option', { value: '' }, 'Escolha a atendente'),
    opcoes.map((v) => el('option', { value: v.pessoa_id }, nome.get(v.pessoa_id))));
  const deEl = el('input', { class: 'form-input', type: 'date', 'aria-label': 'Primeiro dia de férias' });
  const ateEl = el('input', { class: 'form-input', type: 'date', 'aria-label': 'Último dia de férias' });
  const registrar = el('button', { type: 'button', class: 'btn-sec btn-forte' }, 'Registrar férias');
  registrar.addEventListener('click', async () => {
    if (!selPessoa.value || !deEl.value || !ateEl.value) return avisar('Escolha a atendente e as duas datas.', 'erro');
    if (ateEl.value < deEl.value) return avisar('O último dia não pode ser antes do primeiro.', 'erro');
    registrar.disabled = true;
    const { error } = await supabase.from('ferias').insert({ unidade, pessoa_id: selPessoa.value, inicio: deEl.value, fim: ateEl.value });
    registrar.disabled = false;
    if (error) return avisar('Não foi possível registrar: ' + error.message, 'erro');
    avisar('Férias registradas.');
    aoMudar();
  });

  const elemento = el('section', { class: 'qb' },
    el('h3', { class: 'section-title' }, 'Quebra de caixa'),
    el('p', { class: 'section-desc' }, semCadastro
      ? 'As faltas dos caixas fechados do mês, somadas para a atendente. Sobras não abatem faltas.'
      : 'As faltas dos caixas fechados divididas entre as atendentes. Sobras não abatem faltas. '
        + 'Quem está no primeiro mês ou de férias no dia fica de fora, e as outras dividem.'),
    emAndamento && el('p', { class: 'qb-nota' }, 'Mês em andamento: o valor ainda pode mudar.'),
    diasSemFechar > 0 && el('p', { class: 'qb-nota' }, `${diasSemFechar} ${diasSemFechar === 1 ? 'dia ainda não tem' : 'dias ainda não têm'} caixa fechado.`),
    pessoas.length
      ? el('table', { class: 'qb-tabela' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Atendente'), el('th', {}, 'Dias com falta'), el('th', {}, 'Desconto'))),
        el('tbody', {}, pessoas.map((p) => el('tr', {},
          el('td', {}, nome.get(p.pessoa_id)), el('td', {}, String(p.dias)), el('td', {}, brl(p.total))))))
      : el('p', { class: 'rt-vazio' }, semCadastro ? 'Nenhuma falta de caixa neste mês.' : 'Nenhuma atendente para dividir neste mês.'),
    primeiroMes.length > 0 && el('p', { class: 'qb-nota' }, 'Fora por ser o primeiro mês: ',
      primeiroMes.map((v) => `${nome.get(v.pessoa_id)} (entrou em ${dataCurta(v.data_inicio)})`).join(', '), '.'),
    semNinguem.length > 0 && el('p', { class: 'aviso aviso-erro' }, 'Faltas sem ninguém para dividir (todas fora): ',
      semNinguem.map((x) => `${dataCurta(x.dia)} ${brl(x.valor)}`).join(', '), '.'),
    !semCadastro && el('details', { class: 'qb-ferias' },
      el('summary', {}, `Férias neste mês (${ferias.length})`),
      ferias.length
        ? el('ul', { class: 'qb-lista' }, ferias.map((f) => {
          const apagar = el('button', { type: 'button', class: 'btn-link' }, 'Apagar');
          apagar.addEventListener('click', async () => {
            if (!confirm(`Apagar as férias de ${nome.get(f.pessoa_id) || 'atendente'} (${dataCurta(f.inicio)} a ${dataCurta(f.fim)})?`)) return;
            const { error } = await supabase.from('ferias').delete().eq('id', f.id);
            if (error) return avisar('Não foi possível apagar: ' + error.message, 'erro');
            avisar('Férias apagadas.');
            aoMudar();
          });
          return el('li', {}, `${nome.get(f.pessoa_id) || '—'}: ${dataCurta(f.inicio)} a ${dataCurta(f.fim)}`, ' ', apagar);
        }))
        : el('p', { class: 'rt-vazio' }, 'Nenhuma férias registrada neste mês.'),
      el('div', { class: 'qb-form' },
        selPessoa,
        el('label', { class: 'qb-campo' }, 'De', deEl),
        el('label', { class: 'qb-campo' }, 'Até', ateEl),
        registrar)));
  return { elemento, pessoas };
}
