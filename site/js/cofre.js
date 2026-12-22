// Aba Cofre (dono; 15/12/2026): primeira etapa do módulo financeiro.
// O cofre guarda as sangrias do caixa do expediente e paga compras, prestadores e outros custos.
// - Sangrias: vêm dos caixas fechados (retiradas tipo "cofre"). Quem recebe confere cada dia digitando o valor recebido
//   (tabela cofre_sangrias); diferença fica em vermelho.
// - Lançamentos (cofre_lancamentos): gasto (com a conta do DRE, tabela dre_contas) ou entrada (saldo inicial, aporte);
//   comprovante opcional (foto ou PDF) no bucket privado "rotina", pasta <unidade>/cofre/AAAA-MM/.
// - Saldo = entradas + sangrias recebidas − gastos, desde o primeiro lançamento.
// Quem vê: o dono e quem tem "acesso ao cofre" no vínculo com a unidade (gerente de produção de SM, dono 22/12/2026; aba Cofre
// própria). Essa pessoa lança só gastos, sempre com o comprovante, confere sangrias e apaga o que ela mesma fez, só no mesmo dia
// (regras no banco, migração 20261222000062). As sangrias dos caixas vêm de public.cofre_caixas (não abre o resto do caixa).
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { cabecalho } from './painel.js';
import { lerValor } from './caixa.js';
import { nomeMes } from './meses.js';
import { hoje, somarDias } from './rotina-tarefas.js';

const BUCKET = 'rotina';
const LIMITE_MB = 20;
const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const centavos = (v) => Math.round(Number(v || 0) * 100) / 100;
const dataBR = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const fimDoMes = (mes01) => somarDias(somarDias(mes01, 32).slice(0, 7) + '-01', -1);

// Saldo e totais a partir das listas (função pura, usada também no teste).
export function resumoCofre({ lancamentos, conferidas }) {
  const soma = (l) => centavos(l.reduce((s, x) => s + Number(x.valor ?? x.recebido ?? 0), 0));
  return {
    entradas: soma(lancamentos.filter((l) => l.tipo === 'entrada')),
    gastos: soma(lancamentos.filter((l) => l.tipo === 'saida')),
    sangrias: soma(conferidas),
    get saldo() { return centavos(this.entradas + this.sangrias - this.gastos); },
  };
}

async function abrirComprovante(caminho) {
  const aba = window.open('', '_blank');
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(caminho, 300);
  if (error || !data?.signedUrl) { aba?.close(); return avisar('Não foi possível abrir o comprovante: ' + (error?.message ?? ''), 'erro'); }
  if (aba) aba.location.href = data.signedUrl; else window.location.href = data.signedUrl;
}

async function enviarComprovante(unidade, data, arq) {
  if (arq.size > LIMITE_MB * 1024 * 1024) throw new Error(`${arq.name} passa de ${LIMITE_MB} MB.`);
  const nomeLimpo = arq.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').slice(-60);
  const caminho = `${unidade}/cofre/${data.slice(0, 7)}/${crypto.randomUUID().slice(0, 8)}-${nomeLimpo}`;
  const { error } = await supabase.storage.from(BUCKET).upload(caminho, arq, { contentType: arq.type || undefined, cacheControl: '60' });
  if (error) throw new Error(`${arq.name}: ${error.message}`);
  return caminho;
}

export async function telaCofre(conteudo, ctx) {
  const unidade = ctx.unidade.codigo;
  const dono = ctx.papel === 'dono' || Boolean(ctx.eu?.eh_dono);
  const eu = ctx.eu?.user_id ?? null;
  // Fora o dono, cada um só apaga o que ele mesmo lançou ou conferiu, e só no mesmo dia.
  const podeApagar = (quem, quando) => dono || (quem && quem === eu && quando && new Date(quando).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) === hoje());
  const mes = ctx.mes;
  const inicio = mes, fim = fimDoMes(mes);
  const recarregar = () => { conteudo.replaceChildren(); telaCofre(conteudo, ctx); };

  const [contasR, lancR, confR, caixasR] = await Promise.all([
    supabase.from('dre_contas').select('id, grupo, nome, ordem').eq('ativo', true).order('ordem'),
    supabase.from('cofre_lancamentos').select('*').eq('unidade', unidade).order('data').order('id'),
    supabase.from('cofre_sangrias').select('*').eq('unidade', unidade).order('dia'),
    supabase.rpc('cofre_caixas', { p_unidade: unidade }),
  ]);
  const erro = [contasR, lancR, confR, caixasR].find((r) => r.error)?.error;
  if (erro) {
    conteudo.append(el('section', {}, el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar o cofre: ' + erro.message)));
    return;
  }
  const contas = contasR.data, lancamentos = lancR.data, conferidas = confR.data;
  const contaPorId = new Map(contas.map((c) => [c.id, c]));
  const conferidaPorDia = new Map(conferidas.map((c) => [c.dia, c]));
  const caixas = (caixasR.data ?? []).map((c) => ({ dia: c.dia, sangria: centavos(c.sangria) })).filter((c) => c.sangria > 0);
  const pendentes = caixas.filter((c) => !conferidaPorDia.has(c.dia));

  const total = resumoCofre({ lancamentos, conferidas });
  const doMes = (l, campo = 'data') => l[campo] >= inicio && l[campo] <= fim;
  const mesR = resumoCofre({ lancamentos: lancamentos.filter((l) => doMes(l)), conferidas: conferidas.filter((c) => doMes(c, 'dia')) });
  const diferencas = conferidas.filter((c) => doMes(c, 'dia') && centavos(c.recebido - c.esperado) !== 0);

  // ----- Saldo -----
  const porGrupo = new Map();
  for (const l of lancamentos) {
    if (l.tipo !== 'saida' || !doMes(l)) continue;
    const g = contaPorId.get(l.conta_id)?.grupo ?? '—';
    porGrupo.set(g, centavos((porGrupo.get(g) ?? 0) + Number(l.valor)));
  }
  const secSaldo = el('section', { class: 'cofre-saldo' },
    cabecalho('Caixa cofre', nomeMes(mes).toLowerCase(), 'dinheiro'),
    el('div', { class: 'cofre-numeros' },
      el('div', {}, el('div', { class: 'stat-label' }, 'Saldo do cofre hoje'), el('div', { class: 'stat-value' + (total.saldo < 0 ? ' cofre-negativo' : '') }, brl(total.saldo))),
      el('div', {}, el('div', { class: 'stat-label' }, 'Sangrias recebidas no mês'), el('div', { class: 'stat-value' }, brl(mesR.sangrias))),
      el('div', {}, el('div', { class: 'stat-label' }, 'Outras entradas no mês'), el('div', { class: 'stat-value' }, brl(mesR.entradas))),
      el('div', {}, el('div', { class: 'stat-label' }, 'Gastos no mês'), el('div', { class: 'stat-value' }, brl(mesR.gastos)))),
    porGrupo.size > 0 && el('ul', { class: 'qb-lista cofre-grupos' },
      [...porGrupo.entries()].sort((a, b) => b[1] - a[1]).map(([g, v]) => el('li', {}, el('span', {}, g), el('strong', {}, brl(v))))),
    el('p', { class: 'section-desc' }, 'Saldo = entradas + sangrias recebidas − gastos, desde o primeiro lançamento. '
      + (dono ? 'Para começar, lance o dinheiro que já está no cofre como "Entrada" com a descrição "Saldo inicial".' : '')));

  // ----- Sangrias a conferir -----
  const linhaPendente = (c) => {
    const recebido = el('input', { class: 'form-input cx-input', type: 'text', inputMode: 'decimal', autocomplete: 'off', placeholder: '0,00', 'aria-label': `Valor recebido da sangria de ${dataBR(c.dia)}` });
    const obs = el('input', { class: 'form-input', type: 'text', maxLength: 300, placeholder: 'Observação (se faltou ou sobrou)', 'aria-label': 'Observação' });
    const botao = el('button', { type: 'button', class: 'btn-primary' }, 'Confirmar');
    const igual = el('button', { type: 'button', class: 'btn-sec', onclick: () => { recebido.value = c.sangria.toLocaleString('pt-BR', { minimumFractionDigits: 2 }); } }, 'Veio certo');
    botao.addEventListener('click', async () => {
      const v = lerValor(recebido.value);
      if (v === null || Number.isNaN(v) || v < 0) { recebido.focus(); return avisar('Digite o valor recebido no cofre.', 'erro'); }
      if (centavos(v) !== c.sangria && !obs.value.trim()) { obs.focus(); return avisar('O valor é diferente do caixa: escreva uma observação.', 'erro'); }
      botao.disabled = true;
      const { error } = await supabase.from('cofre_sangrias').insert({ unidade, dia: c.dia, esperado: c.sangria, recebido: centavos(v), observacao: obs.value.trim() || null });
      if (error) { botao.disabled = false; return avisar('Não foi possível confirmar: ' + error.message, 'erro'); }
      avisar('Sangria conferida.');
      recarregar();
    });
    return el('li', { class: 'cofre-pendente' },
      el('div', {}, el('strong', {}, dataBR(c.dia)), ` · saiu do caixa ${brl(c.sangria)}`),
      el('div', { class: 'cofre-acoes' }, recebido, igual, botao), obs);
  };
  const linhaConferida = (c) => {
    const dif = centavos(c.recebido - c.esperado);
    const desfazer = podeApagar(c.conferido_por, c.conferido_em);
    return el('li', { class: dif ? 'cofre-dif' : '' },
      el('span', {}, `${dataBR(c.dia)} · caixa ${brl(c.esperado)} · cofre ${brl(c.recebido)}`
        + (dif ? ` · ${dif < 0 ? 'faltou' : 'sobrou'} ${brl(Math.abs(dif))}` : '') + (c.observacao ? ` · ${c.observacao}` : '')),
      desfazer && el('button', {
        type: 'button', class: 'btn-link', 'aria-label': `Desfazer a conferência de ${dataBR(c.dia)}`,
        onclick: async () => {
          if (!confirm(`Desfazer a conferência da sangria de ${dataBR(c.dia)}?`)) return;
          const { error } = await supabase.from('cofre_sangrias').delete().eq('unidade', unidade).eq('dia', c.dia);
          if (error) return avisar('Não foi possível desfazer: ' + error.message, 'erro');
          recarregar();
        },
      }, 'Desfazer'));
  };
  const conferidasMes = conferidas.filter((c) => doMes(c, 'dia')).reverse();
  const secSangrias = el('section', { class: 'qb' },
    el('h3', { class: 'section-title' }, `Sangrias a conferir (${pendentes.length})`),
    el('p', { class: 'section-desc' }, 'As sangrias para o cofre dos caixas fechados. Confira o dinheiro que chegou e digite o valor recebido.'),
    pendentes.length ? el('ul', { class: 'qb-lista' }, pendentes.map(linhaPendente)) : el('p', { class: 'rt-vazio' }, 'Nenhuma sangria esperando conferência.'),
    diferencas.length > 0 && el('p', { class: 'aviso cofre-alerta' },
      `${diferencas.length} ${diferencas.length === 1 ? 'sangria chegou diferente' : 'sangrias chegaram diferentes'} do caixa neste mês.`),
    conferidasMes.length > 0 && el('details', { class: 'qb-ferias', open: diferencas.length > 0 },
      el('summary', {}, `Conferidas neste mês (${conferidasMes.length})`),
      el('ul', { class: 'qb-lista' }, conferidasMes.map(linhaConferida))));

  // ----- Lançar -----
  const tipoEl = el('select', { class: 'form-input', 'aria-label': 'Tipo' },
    el('option', { value: 'saida' }, 'Gasto (saiu do cofre)'), dono && el('option', { value: 'entrada' }, 'Entrada (saldo inicial, aporte)'));
  const dataEl = el('input', { class: 'form-input', type: 'date', value: hoje() < fim ? hoje() : fim, max: hoje(), 'aria-label': 'Data' });
  const descEl = el('input', { class: 'form-input', type: 'text', maxLength: 200, placeholder: 'Ex.: Mercado (farinha), eletricista', 'aria-label': 'Descrição' });
  const valorEl = el('input', { class: 'form-input cx-input', type: 'text', inputMode: 'decimal', autocomplete: 'off', placeholder: '0,00', 'aria-label': 'Valor' });
  const grupos = [...new Set(contas.map((c) => c.grupo))];
  const contaEl = el('select', { class: 'form-input', 'aria-label': 'Conta do DRE' },
    el('option', { value: '' }, 'Conta do DRE'),
    grupos.map((g) => el('optgroup', { label: g }, contas.filter((c) => c.grupo === g).map((c) => el('option', { value: c.id }, c.nome)))));
  const arqEl = el('input', { class: 'form-input ex-arquivo', type: 'file', accept: 'application/pdf,image/*', capture: dono ? null : 'environment', 'aria-label': 'Comprovante' });
  const campoConta = el('label', { class: 'qb-campo' }, 'Conta do DRE', contaEl);
  tipoEl.addEventListener('change', () => { campoConta.hidden = tipoEl.value !== 'saida'; });
  const salvar = el('button', { type: 'submit', class: 'btn-primary' }, 'Salvar');
  const form = el('form', { class: 'fl-form cofre-form' },
    dono && el('label', { class: 'qb-campo' }, 'Tipo', tipoEl),
    el('label', { class: 'qb-campo' }, 'Data', dataEl),
    el('label', { class: 'qb-campo' }, 'Descrição', descEl),
    el('label', { class: 'qb-campo' }, 'Valor (R$)', valorEl),
    campoConta,
    el('label', { class: 'qb-campo' }, dono ? 'Comprovante (foto ou PDF, opcional)' : 'Foto do comprovante (obrigatória)', arqEl),
    salvar);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const valor = lerValor(valorEl.value);
    if (!dataEl.value) return avisar('Escolha a data.', 'erro');
    if (!descEl.value.trim()) { descEl.focus(); return avisar('Escreva a descrição.', 'erro'); }
    if (valor === null || Number.isNaN(valor) || valor <= 0) { valorEl.focus(); return avisar('Digite o valor.', 'erro'); }
    if (tipoEl.value === 'saida' && !contaEl.value) { contaEl.focus(); return avisar('Escolha a conta do DRE.', 'erro'); }
    if (!dono && !arqEl.files[0]) { arqEl.focus(); return avisar('Tire ou escolha a foto do comprovante.', 'erro'); }
    salvar.disabled = true;
    try {
      const comprovante = arqEl.files[0] ? await enviarComprovante(unidade, dataEl.value, arqEl.files[0]) : null;
      const { error } = await supabase.from('cofre_lancamentos').insert({
        unidade, data: dataEl.value, tipo: tipoEl.value, descricao: descEl.value.trim(), valor: centavos(valor),
        conta_id: tipoEl.value === 'saida' ? Number(contaEl.value) : null, comprovante,
      });
      if (error) throw new Error(error.message);
      avisar('Lançamento salvo.');
      recarregar();
    } catch (err) {
      salvar.disabled = false;
      avisar('Não foi possível salvar: ' + err.message, 'erro');
    }
  });
  const secLancar = el('section', { class: 'qb' }, el('h3', { class: 'section-title' }, 'Lançar no cofre'), form);

  // ----- Lançamentos do mês -----
  const lancMes = lancamentos.filter((l) => doMes(l)).reverse();
  const itemLanc = (l) => el('li', { class: 'cofre-item' },
    el('span', { class: 'cofre-item-txt' },
      el('strong', {}, `${dataBR(l.data)} · ${l.tipo === 'saida' ? '−' : '+'} ${brl(l.valor)}`),
      ` · ${l.descricao}`,
      l.tipo === 'saida' && el('span', { class: 'cofre-conta' }, ` · ${contaPorId.get(l.conta_id)?.nome ?? '—'}`)),
    el('span', { class: 'cofre-acoes' },
      l.comprovante && el('button', { type: 'button', class: 'btn-link', onclick: () => abrirComprovante(l.comprovante) }, 'Comprovante'),
      podeApagar(l.criado_por, l.criado_em) && el('button', {
        type: 'button', class: 'btn-link', 'aria-label': `Apagar ${l.descricao}`,
        onclick: async () => {
          if (!confirm(`Apagar "${l.descricao}" (${brl(l.valor)})?`)) return;
          const { error } = await supabase.from('cofre_lancamentos').delete().eq('id', l.id);
          if (error) return avisar('Não foi possível apagar: ' + error.message, 'erro');
          if (l.comprovante) await supabase.storage.from(BUCKET).remove([l.comprovante]);
          recarregar();
        },
      }, 'Apagar')));
  const secLista = el('section', { class: 'qb' },
    el('h3', { class: 'section-title' }, `Lançamentos de ${nomeMes(mes).toLowerCase()} (${lancMes.length})`),
    lancMes.length ? el('ul', { class: 'qb-lista' }, lancMes.map(itemLanc)) : el('p', { class: 'rt-vazio' }, 'Nenhum lançamento neste mês.'));

  conteudo.append(el('div', { class: 'cofre' }, secSaldo, secSangrias, secLancar, secLista));
}
