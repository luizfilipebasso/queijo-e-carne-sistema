// Financeiro › Notas (dono; 20/12/2026; financeiro, passo 3): notas fiscais de serviço (NFS-e) lidas do Gmail do dono.
// Um programa do Google Apps Script na conta do dono (scripts/gmail-notas.gs) manda os e-mails de nota uma vez por dia
// para a Edge Function receber-notas, que lê cada um com a IA e grava em notas_servico.
// - A conferir: notas sem unidade (tomador sem o CNPJ de uma unidade) ou sem valor (muitos e-mails só trazem o link).
//   O dono escolhe a unidade e digita o valor, ou marca "Não é da empresa". "Lembrar" grava a escolha em notas_regras
//   (prestador + tomador), aplicada sozinha às próximas notas e às outras que estão esperando.
// - Notas do mês da unidade escolhida no topo, com o total.
import { supabase } from './supabase.js';
import { el, avisar } from './util.js';
import { cabecalho } from './painel.js';
import { lerValor } from './caixa.js';
import { nomeMes } from './meses.js';
import { somarDias } from './rotina-tarefas.js';
import { carregarPagamentos, notaValida, blocoPagamento, seletorConta } from './pagamentos.js';

const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const centavos = (v) => Math.round(Number(v || 0) * 100) / 100;
const dataBR = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : 'sem data');
const fimDoMes = (mes01) => somarDias(somarDias(mes01, 32).slice(0, 7) + '-01', -1);
const linkGmail = (id) => `https://mail.google.com/mail/u/0/#all/${id}`;
// Igual à Edge Function: o CNPJ/CPF do tomador ou, sem ele, o nome sem acentos e maiúsculas.
export const chaveTomador = (cnpj, nome) =>
  cnpj || String(nome ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const formatarDoc = (d) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
  : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : d);

export async function telaNotas(conteudo, ctx) {
  const unidade = ctx.unidade.codigo;
  const mes = ctx.mes, fim = fimDoMes(mes);
  const recarregar = () => { conteudo.replaceChildren(); telaNotas(conteudo, ctx); };

  const [conferirR, mesR, emailsR, pag, dreR] = await Promise.all([
    supabase.from('notas_servico').select('*').eq('situacao', 'a_conferir').order('emitida_em'),
    supabase.from('notas_servico').select('*').in('situacao', ['ok', 'ignorada']).gte('emitida_em', mes).lte('emitida_em', fim).order('emitida_em'),
    supabase.from('notas_emails').select('lido_em').order('lido_em', { ascending: false }).limit(1),
    carregarPagamentos(unidade),
    supabase.from('dre_contas').select('id, grupo, nome, ordem, fonte').eq('ativo', true).order('ordem'),
  ]);
  const erro = [conferirR, mesR, emailsR, pag].find((r) => r.error)?.error;
  if (erro) {
    conteudo.append(el('section', {}, el('p', { class: 'aviso aviso-erro' }, 'Erro ao carregar as notas: ' + erro.message)));
    return;
  }
  const aConferir = conferirR.data.filter((n) => n.situacao === 'a_conferir');
  const doMes = mesR.data.filter((n) => n.situacao === 'ok' && n.unidade === unidade);
  const contasDre = (dreR.data ?? []).filter((c) => !c.fonte);
  const pagto = new Map(doMes.filter((n) => notaValida('servico', n)).map((n) => [n.id, blocoPagamento({ tipo: 'servico', nota: n, unidade, ...pag, recarregar })]));
  const emAberto = [...pagto.values()].reduce((s, p) => s + p.situacao.aberto, 0);
  const ignoradas = mesR.data.filter((n) => n.situacao === 'ignorada');
  const ultimaLeitura = emailsR.data[0]?.lido_em;
  const unidades = ctx.unidades.map((u) => u.codigo);

  const links = (n) => el('span', { class: 'cofre-acoes' },
    n.link && el('a', { class: 'btn-link', href: n.link, target: '_blank', rel: 'noopener' }, 'Ver a nota'),
    el('a', { class: 'btn-link', href: linkGmail(n.gmail_id), target: '_blank', rel: 'noopener' }, 'Abrir o e-mail'));
  const titulo = (n) => el('div', {},
    el('strong', {}, n.prestador || 'Prestador não identificado'), ` · nº ${n.numero || '—'} · ${dataBR(n.emitida_em)}`,
    el('div', { class: 'cofre-conta' }, `Para: ${n.tomador || '—'}${n.cnpj_tomador ? ` (${formatarDoc(n.cnpj_tomador)})` : ''}`
      + (n.descricao ? ` · ${n.descricao}` : '')));

  // ----- A conferir -----
  const linhaConferir = (n) => {
    const valorEl = el('input', { class: 'form-input cx-input', type: 'text', inputMode: 'decimal', autocomplete: 'off', placeholder: '0,00',
      value: n.valor !== null ? Number(n.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '', 'aria-label': `Valor da nota ${n.numero}` });
    const unEl = el('select', { class: 'form-input', 'aria-label': `Unidade da nota ${n.numero}` },
      el('option', { value: '' }, 'Unidade'),
      unidades.map((u) => el('option', { value: u, selected: n.unidade === u }, u === 'SM' ? 'Santa Maria' : u === 'SP' ? 'São Paulo' : u)));
    const lembrarEl = el('input', { type: 'checkbox', checked: Boolean(n.cnpj_prestador) });
    const salvar = el('button', { type: 'button', class: 'btn-primary' }, 'Salvar');
    const ignorar = el('button', { type: 'button', class: 'btn-sec' }, 'Não é da empresa');
    const chave = chaveTomador(n.cnpj_tomador, n.tomador);

    // Grava a regra e aplica às outras notas do mesmo prestador e tomador que estão esperando.
    const lembrar = async (regra) => {
      if (!lembrarEl.checked || !n.cnpj_prestador) return;
      const { error } = await supabase.from('notas_regras').upsert({ cnpj_prestador: n.cnpj_prestador, tomador_chave: chave, ...regra });
      if (error) return avisar('A nota foi salva, mas a regra não: ' + error.message, 'erro');
      for (const o of aConferir) {
        if (o.id === n.id || o.cnpj_prestador !== n.cnpj_prestador || chaveTomador(o.cnpj_tomador, o.tomador) !== chave) continue;
        const muda = regra.ignorar ? { situacao: 'ignorada' } : { unidade: regra.unidade, situacao: o.valor !== null ? 'ok' : 'a_conferir' };
        await supabase.from('notas_servico').update(muda).eq('id', o.id);
      }
    };
    salvar.addEventListener('click', async () => {
      const v = lerValor(valorEl.value);
      if (v === null || Number.isNaN(v) || v < 0) { valorEl.focus(); return avisar('Digite o valor da nota (está no link "Ver a nota" ou no e-mail).', 'erro'); }
      if (!unEl.value) { unEl.focus(); return avisar('Escolha a unidade.', 'erro'); }
      salvar.disabled = ignorar.disabled = true;
      const { error } = await supabase.from('notas_servico').update({ valor: centavos(v), unidade: unEl.value, situacao: 'ok' }).eq('id', n.id);
      if (error) { salvar.disabled = ignorar.disabled = false; return avisar('Não foi possível salvar: ' + error.message, 'erro'); }
      await lembrar({ unidade: unEl.value, ignorar: false });
      avisar('Nota conferida.');
      recarregar();
    });
    ignorar.addEventListener('click', async () => {
      salvar.disabled = ignorar.disabled = true;
      const { error } = await supabase.from('notas_servico').update({ situacao: 'ignorada' }).eq('id', n.id);
      if (error) { salvar.disabled = ignorar.disabled = false; return avisar('Não foi possível marcar: ' + error.message, 'erro'); }
      await lembrar({ unidade: null, ignorar: true });
      avisar('Nota marcada como "não é da empresa".');
      recarregar();
    });
    return el('li', { class: 'cofre-pendente' },
      titulo(n),
      n.duvida && el('div', { class: 'section-desc' }, n.duvida),
      links(n),
      el('div', { class: 'cofre-acoes' }, unEl, valorEl, salvar, ignorar),
      n.cnpj_prestador && el('label', { class: 'nt-lembrar' }, lembrarEl,
        ` Lembrar: próximas notas de ${n.prestador || 'este prestador'} para ${n.tomador || 'este tomador'} vão para a unidade escolhida (ou ficam de fora)`));
  };

  const voltar = (n, rotulo) => el('button', {
    type: 'button', class: 'btn-link', 'aria-label': `${rotulo}: nota ${n.numero} de ${n.prestador}`,
    onclick: async () => {
      const { error } = await supabase.from('notas_servico').update({ situacao: 'a_conferir' }).eq('id', n.id);
      if (error) return avisar('Não foi possível: ' + error.message, 'erro');
      recarregar();
    },
  }, rotulo);

  const total = centavos(doMes.reduce((s, n) => s + Number(n.valor || 0), 0));
  const nomeUn = ctx.unidade.nome ?? unidade;
  conteudo.append(el('div', { class: 'cofre' },
    el('section', { class: 'cofre-saldo' },
      cabecalho('Notas de serviço', nomeMes(mes).toLowerCase(), 'planilha'),
      el('div', { class: 'cofre-numeros' },
        el('div', {}, el('div', { class: 'stat-label' }, `Notas de ${nomeUn} no mês`), el('div', { class: 'stat-value' }, brl(total))),
        el('div', {}, el('div', { class: 'stat-label' }, 'Quantidade'), el('div', { class: 'stat-value' }, String(doMes.length))),
        el('div', {}, el('div', { class: 'stat-label' }, 'Em aberto'), el('div', { class: 'stat-value' }, pag.inicioExtrato ? brl(emAberto) : '—')),
        el('div', {}, el('div', { class: 'stat-label' }, 'A conferir (todas as unidades)'), el('div', { class: 'stat-value' }, String(aConferir.length)))),
      el('p', { class: 'section-desc' }, ultimaLeitura
        ? `Lidas do Gmail uma vez por dia. Última leitura: ${new Date(ultimaLeitura).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.`
        : 'O Gmail ainda não foi ligado: as notas aparecem aqui depois que o programa do Google for instalado na sua conta.')),
    el('section', { class: 'qb' },
      el('h3', { class: 'section-title' }, `A conferir (${aConferir.length})`),
      el('p', { class: 'section-desc' }, 'Notas sem unidade ou sem valor (muitos e-mails só trazem o link da nota). '
        + 'Escolha a unidade e digite o valor, ou marque "Não é da empresa".'),
      aConferir.length ? el('ul', { class: 'qb-lista' }, aConferir.map(linhaConferir)) : el('p', { class: 'rt-vazio' }, 'Nenhuma nota esperando conferência.')),
    el('section', { class: 'qb' },
      el('h3', { class: 'section-title' }, `Notas de ${nomeMes(mes).toLowerCase()} · ${nomeUn} (${doMes.length})`),
      doMes.length
        ? el('ul', { class: 'qb-lista' }, doMes.map((n) => el('li', { class: 'cofre-pendente' },
          el('div', { class: 'nt-linha' }, titulo(n), el('strong', { class: 'nt-valor' }, brl(n.valor))),
          pagto.has(n.id) && el('div', {}, pagto.get(n.id).etiqueta),
          el('span', { class: 'cofre-acoes' }, links(n), voltar(n, 'Corrigir'), seletorConta({ tipo: 'servico', nota: n, unidade, contas: contasDre, recarregar }), pagto.get(n.id)?.acoes))))
        : el('p', { class: 'rt-vazio' }, 'Nenhuma nota desta unidade neste mês.'),
      ignoradas.length > 0 && el('details', { class: 'qb-ferias' },
        el('summary', {}, `Não são da empresa (${ignoradas.length})`),
        el('ul', { class: 'qb-lista' }, ignoradas.map((n) => el('li', { class: 'cofre-pendente' },
          titulo(n), el('span', { class: 'cofre-acoes' }, links(n), voltar(n, 'É da empresa'))))))),
  ));
}
