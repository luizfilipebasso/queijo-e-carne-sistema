// Retiradas do caixa com tipo (dono, 07/12/2026): cada dinheiro que saiu da gaveta durante o turno.
// Os vales somam por funcionário no mês (desconto no salário); a soma da lista é a linha "Retiradas" do caixa.
// "Sangria para o cofre": retiradas com os nomes de caixa_config.nomes_cofre.
import { el } from './util.js';

export const TIPOS_RETIRADA = [
  ['cofre', 'Sangria para o cofre'],
  ['vale', 'Vale de funcionário'],
  ['free', 'Pagamento de free'],
  ['tele', 'Pagamento de entregador'],
  ['troco', 'Troco'],
  ['outro', 'Outro'],
];
export const NOME_TIPO = Object.fromEntries(TIPOS_RETIRADA);

const centavos = (v) => Math.round(Number(v || 0) * 100) / 100;
const escrever = (v) => (v === null || v === undefined ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const sem = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Acha o funcionário pelo nome escrito (primeiro nome ou nome inteiro); só devolve se for um só.
export function acharPessoa(texto, pessoas) {
  const t = sem(texto);
  if (!t) return null;
  const exatos = pessoas.filter((p) => sem(p.nome) === t);
  if (exatos.length === 1) return exatos[0];
  const primeiro = t.split(/\s+/)[0];
  const achados = pessoas.filter((p) => sem(p.nome).split(/\s+/)[0] === primeiro);
  return achados.length === 1 ? achados[0] : null;
}

// lerValor vem do caixa.js (passado para não criar importação circular).
// semCadastro (SP; dono, 12/12/2026): a equipe não tem cadastro no sistema, então o vale leva o nome digitado.
export function blocoRetiradas({ valores, pessoas, lerValor, aoMudar, semCadastro = false }) {
  const linhas = [];
  const lista = el('div', { class: 'ce-lista' });
  const soma = () => centavos(linhas.reduce((s, l) => { const r = l.ler(); return s + (r && !Number.isNaN(r.valor) && r.valor !== null ? r.valor : 0); }, 0));

  const novaLinha = (r = {}) => {
    const tipo = el('select', { class: 'form-input', 'aria-label': 'Tipo da retirada' },
      el('option', { value: '' }, 'Tipo'),
      TIPOS_RETIRADA.map(([id, nome]) => el('option', { value: id, selected: r.tipo === id }, nome)));
    const pessoa = semCadastro
      ? el('input', { class: 'form-input cr-pessoa', type: 'text', maxLength: 80, value: r.pessoa ?? '', placeholder: 'Nome do funcionário', 'aria-label': 'Funcionário do vale' })
      : el('select', { class: 'form-input cr-pessoa', 'aria-label': 'Funcionário do vale' },
        el('option', { value: '' }, 'Funcionário'),
        pessoas.map((p) => el('option', { value: p.pessoa_id, selected: r.pessoa_id === p.pessoa_id }, p.nome)));
    const descricao = el('input', { class: 'form-input ce-desc', type: 'text', maxLength: 200, value: r.descricao ?? '', placeholder: 'Descrição (ex.: nome do free)', 'aria-label': 'Descrição da retirada' });
    const valor = el('input', {
      class: 'form-input cx-input', type: 'text', inputMode: 'decimal', autocomplete: 'off', value: escrever(r.valor), placeholder: '0,00', 'aria-label': 'Valor da retirada',
      oninput: aoMudar, onblur: () => { const n = lerValor(valor.value); if (n !== null && !Number.isNaN(n)) valor.value = escrever(n); },
    });
    const mostrarPessoa = () => { pessoa.hidden = tipo.value !== 'vale'; };
    tipo.addEventListener('change', () => { mostrarPessoa(); aoMudar(); });
    mostrarPessoa();
    const linha = el('div', { class: 'ce-linha cr-linha' + (r.duvida ? ' ce-duvida' : '') }, tipo, valor);
    const item = {
      linha,
      ler: () => {
        const n = lerValor(valor.value);
        if (!tipo.value && !descricao.value.trim() && n === null) return null;
        const p = semCadastro ? null : pessoas.find((x) => x.pessoa_id === pessoa.value);
        const digitado = semCadastro ? pessoa.value.trim() : '';
        return {
          tipo: tipo.value, valor: n, descricao: descricao.value.trim(),
          ...(tipo.value === 'vale' && p ? { pessoa_id: p.pessoa_id, pessoa: p.nome } : {}),
          ...(tipo.value === 'vale' && digitado ? { pessoa: digitado } : {}),
        };
      },
      foco: (onde) => (onde === 'pessoa' ? pessoa : !tipo.value ? tipo : valor).focus(),
    };
    linha.append(el('button', {
      type: 'button', class: 'btn-link ce-apagar', 'aria-label': 'Tirar esta retirada',
      onclick: () => { linhas.splice(linhas.indexOf(item), 1); linha.remove(); aoMudar(); },
    }, 'Tirar'), descricao, pessoa);
    if (r.duvida) linha.append(el('p', { class: 'ce-duvida-txt' }, `Confira: ${r.duvida}`));
    linhas.push(item);
    lista.append(linha);
    return item;
  };
  (valores.retiradas_lista ?? []).forEach((r) => novaLinha(r));
  // Caixa antigo, com só o total: vira uma linha "Outro".
  if (!valores.retiradas_lista && valores.retiradas) novaLinha({ tipo: 'outro', valor: valores.retiradas, descricao: 'Total digitado antes da lista' });

  const elemento = el('div', { class: 'cr' },
    lista,
    el('button', { type: 'button', class: 'btn-link ce-incluir', onclick: () => { novaLinha().foco(); aoMudar(); } }, '+ Incluir uma retirada'));

  return {
    elemento,
    soma,
    tem: () => linhas.some((l) => l.ler()),
    // Troca a lista pela lida do PDF. r.pessoa (texto) vira o funcionário quando o nome bate com um só.
    preencher: (itens) => {
      linhas.splice(0).forEach((l) => l.linha.remove());
      for (const r of itens) {
        if (semCadastro) { novaLinha(r); continue; }
        const p = r.tipo === 'vale' ? acharPessoa(r.pessoa, pessoas) : null;
        novaLinha({ ...r, pessoa_id: p?.pessoa_id, duvida: r.tipo === 'vale' && !p ? [r.duvida, `escolha o funcionário (no PDF: "${r.pessoa || '—'}")`].filter(Boolean).join('; ') : r.duvida });
      }
      aoMudar();
    },
    obter: () => {
      const itens = [];
      for (const l of linhas) {
        const r = l.ler();
        if (!r) continue;
        if (!r.tipo) { l.foco(); return { problema: 'Escolha o tipo de cada retirada.' }; }
        if (r.valor === null || Number.isNaN(r.valor) || r.valor < 0) { l.foco(); return { problema: 'Digite o valor de cada retirada.' }; }
        if (r.tipo === 'vale' && !(semCadastro ? r.pessoa : r.pessoa_id)) { l.foco('pessoa'); return { problema: semCadastro ? 'Escreva o nome do funcionário de cada vale.' : 'Escolha o funcionário de cada vale.' }; }
        itens.push(r);
      }
      return { itens };
    },
  };
}
