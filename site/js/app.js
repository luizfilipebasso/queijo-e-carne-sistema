import { supabase } from './supabase.js';
import { el, limpar, ROTULO_PAPEL, ROTULO_SETOR, primeiroNome, avisar } from './util.js';
import { telaPessoas } from './pessoas.js';
import { telaPainel } from './painel.js';
import { telaIndicadores } from './indicadores.js';
import { telaComparar } from './comparar.js';
import { telaEtiquetas } from './etiquetas.js';
import { telaLinks } from './links.js';
import { telaDocumentos } from './obrigatorios.js';
import { telaFinanceiro } from './financeiro.js';
import { telaCofre } from './cofre.js';
// Aba Marketing desligada pelo dono em 20/12/2026 (plano guardado; para religar, volte ['marketing', 'Marketing'] no menu do dono, depois de Financeiro).
import { telaMarketing } from './marketing.js';
import { telaRotina } from './rotina.js';
import { mesAtual, mesesDisponiveis, nomeMes } from './meses.js';

const raiz = document.getElementById('app');
// Rodapé com o CNPJ da unidade escolhida (cada loja tem o seu; dono, 13/10/2026). Login e avisos usam o da matriz (SM).
const CNPJ = { SM: '37.208.946/0001-58', SP: '54.869.008/0001-18' };
const rodape = (unidade = 'SM') => `Queijo e Carne Burger LTDA — CNPJ ${CNPJ[unidade] ?? CNPJ.SM}`;
const RODAPE = rodape();
const CHAVE_UNIDADE = 'qc_unidade';
const CHAVE_MES = 'qc_mes';

// Mês escolhido no topo: vale enquanto a aba do navegador estiver aberta; ao abrir de novo, volta ao mês atual.
function lerMesSalvo() {
  let salvo = null;
  try { salvo = sessionStorage.getItem(CHAVE_MES); } catch { /* sem armazenamento */ }
  return mesesDisponiveis().includes(salvo) ? salvo : mesAtual();
}
function salvarMes(iso) {
  try { sessionStorage.setItem(CHAVE_MES, iso); } catch { /* sem armazenamento: só não lembra */ }
}

function logo(tamanho) {
  return el('img', { src: 'img/logo.png', alt: 'Queijo e Carne', width: tamanho, height: tamanho, class: 'logo' });
}

function lerUnidadeSalva() {
  try { return localStorage.getItem(CHAVE_UNIDADE); } catch { return null; }
}
function salvarUnidade(codigo) {
  try { localStorage.setItem(CHAVE_UNIDADE, codigo); } catch { /* sem armazenamento: só não lembra */ }
}

async function sair() {
  await supabase.auth.signOut();
  location.hash = '';
  iniciar();
}

// ---------- Login ----------

// Quando o Google devolve um erro (ex.: e-mail não autorizado), ele vem no endereço.
function lerErroDoEndereco() {
  const busca = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  const descricao = busca.get('error_description') || hash.get('error_description');
  if (!descricao) return null;
  history.replaceState(null, '', location.pathname);
  if (/database error|não autorizado/i.test(descricao)) {
    return 'Este e-mail Google não está autorizado. Peça ao dono para liberar o seu acesso.';
  }
  return 'Não foi possível entrar: ' + descricao;
}

function telaLogin(mensagem) {
  const botao = el('button', {
    class: 'btn-google',
    onclick: async () => {
      botao.disabled = true;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } },
      });
      if (error) {
        botao.disabled = false;
        avisar('Não foi possível abrir o login do Google: ' + error.message, 'erro');
      }
    },
  },
    el('img', { src: 'img/google.svg', alt: '', width: 18, height: 18 }),
    'Entrar com Google');

  limpar(raiz).append(
    el('main', { class: 'login' },
      logo(84),
      el('h1', { class: 'login-titulo' }, 'Queijo e Carne'),
      el('p', { class: 'login-sub' }, 'Indicadores e incentivos da equipe'),
      mensagem && el('p', { class: 'aviso aviso-erro' }, mensagem),
      botao,
      el('p', { class: 'login-nota' }, 'Só entra quem foi autorizado pelo dono.'),
    ),
    el('footer', {}, RODAPE, el('br'), el('a', { href: 'privacidade.html', class: 'link-discreto' }, 'Política de privacidade')),
  );
}

function telaAviso(titulo, texto) {
  limpar(raiz).append(
    el('main', { class: 'login' },
      logo(64),
      el('h1', { class: 'login-titulo' }, titulo),
      el('p', { class: 'login-sub' }, texto),
      el('button', { class: 'btn-sec', onclick: sair }, 'Sair'),
    ),
    el('footer', {}, RODAPE),
  );
}

// ---------- Primeiro acesso do funcionário numa unidade ----------

function telaEscolherSetor(ctx) {
  const escolher = async (setor) => {
    const { error } = await supabase.rpc('indicar_meu_setor', { p_unidade: ctx.unidade.codigo, p_setor: setor });
    if (error) return avisar('Não foi possível salvar: ' + error.message, 'erro');
    iniciar();
  };
  limpar(raiz).append(
    el('main', { class: 'login' },
      logo(64),
      el('h1', { class: 'login-titulo' }, `Bem-vindo, ${primeiroNome(ctx.eu.nome)}!`),
      el('p', { class: 'login-sub' }, `Em qual setor você trabalha na unidade ${ctx.unidade.nome}?`),
      el('div', { class: 'setor-opcoes' },
        el('button', { class: 'btn-primary', onclick: () => escolher('cozinha') }, 'Cozinha'),
        el('button', { class: 'btn-primary', onclick: () => escolher('atendimento') }, 'Atendimento'),
        el('button', { class: 'btn-primary', onclick: () => escolher('producao') }, 'Produção'),
      ),
      el('p', { class: 'login-nota' }, 'O dono vai confirmar o seu setor.'),
    ),
    el('footer', {}, rodape(ctx.unidade.codigo)),
  );
}

// ---------- Sistema ----------

// Abas conforme o papel na unidade selecionada.
// Em São Paulo não há Desempenho, Links importantes nem Metas (dono, 12/12/2026): os tempos e as notas ficam no Painel.
const ABAS_FORA = { SP: ['indicadores', 'links'] };
function abasDe(ctx) {
  const fora = ABAS_FORA[ctx.unidade.codigo] ?? [];
  const abas = abasDoPapel(ctx).filter(([a]) => !fora.includes(a));
  // Acesso ao cofre (dono, 22/12/2026; o gerente de produção de SM): aba Cofre logo depois da aba principal.
  if (ctx.papel !== 'dono' && ctx.vinculo?.acesso_cofre) abas.splice(Math.min(1, abas.length), 0, ['cofre', 'Cofre']);
  return abas.length ? abas : [['etiquetas', 'Etiquetas']];
}
function abasDoPapel(ctx) {
  const comparar = ctx.unidadesEquipe.length > 1 ? [['comparar', 'Comparar']] : [];
  // Funcionário: Desempenho (com os prêmios no topo), Etiquetas e Links importantes (só dele). "Meu incentivo" saiu (dono, 08/10/2026).
  // Produção também vê Desempenho desde 25/10/2026 (o prêmio dela é só o da Nutricionista); a aba principal dela é Etiquetas (dono, 25/10/2026).
  if (ctx.papel === 'funcionario' && (ctx.vinculo?.setor ?? ctx.vinculo?.setor_indicado) === 'producao') {
    return [['etiquetas', 'Etiquetas'], ['indicadores', 'Desempenho'], ['links', 'Links importantes']];
  }
  if (ctx.papel === 'funcionario') return [['indicadores', 'Desempenho'], ['etiquetas', 'Etiquetas'], ['links', 'Links importantes']];
  // Assistente administrativo (dono, 03/12/2026): a Rotina é a aba principal.
  // Desde 12/12/2026 (dono): só Rotina e Links importantes (antes também Painel e Comparar).
  // Documentos obrigatórios (dono, 13/12/2026): dono e assistente.
  if (ctx.papel === 'administrativo') return [['rotina', 'Rotina'], ['documentos', 'Documentos'], ['links', 'Links importantes']];
  // Dono (dono, 12/12 e 20/12/2026): Painel, Comparar, Desempenho, Documentos, Financeiro e Acessos (antes "Pessoas"; a aba Metas saiu: edita-se no Desempenho).
  // Links importantes saíram do acesso do dono em 13/12/2026 (os PDFs dos links ficam com o assistente).
  // Sem Etiquetas (03/12/2026) e sem Rotina (12/12/2026): para ver a Rotina, "Ver como: Administrativo".
  if (ctx.papel === 'dono') {
    // Financeiro (dono, 15/12/2026): módulo financeiro numa aba só (DRE e Cofre); por enquanto só o dono.
    return [['painel', 'Painel'], ...comparar, ['indicadores', 'Desempenho'], ['documentos', 'Documentos'], ['financeiro', 'Financeiro'], ['pessoas', 'Acessos']];
  }
  // Gerente: Painel, Desempenho, Comparar (se tiver mais de uma unidade), Etiquetas e Links importantes.
  return [['painel', 'Painel'], ['indicadores', 'Desempenho'], ...comparar, ['etiquetas', 'Etiquetas'], ['links', 'Links importantes']];
}

// "Ver como" (só o dono; dono, 25/10/2026): mostra o sistema como um funcionário de Cozinha, Atendimento
// ou Produção vê, com os dados reais. Só muda o que a tela mostra; o login continua sendo o do dono.
// Desde 12/12/2026 (dono) também como o assistente administrativo (das duas unidades, como o cadastrado).
const CHAVE_VER_COMO = 'qc_ver_como';
const VER_COMO = ['cozinha', 'atendimento', 'producao', 'administrativo'];
const ROTULO_VER_COMO = { ...ROTULO_SETOR, administrativo: 'Administrativo' };
function lerVerComo() {
  try { const v = sessionStorage.getItem(CHAVE_VER_COMO); return VER_COMO.includes(v) ? v : null; } catch { return null; }
}
function salvarVerComo(v) {
  try { if (v) sessionStorage.setItem(CHAVE_VER_COMO, v); else sessionStorage.removeItem(CHAVE_VER_COMO); } catch { /* sem armazenamento */ }
}

function montarSistema(ctx) {
  const abas = abasDe(ctx);
  const conteudo = el('div', { class: 'conteudo' });
  const botoes = abas.map(([id, rotulo]) =>
    el('button', { 'data-aba': id, onclick: () => { location.hash = id; } }, rotulo));

  const mostrar = () => {
    const pedida = location.hash.replace('#', '');
    const id = abas.some(([a]) => a === pedida) ? pedida : abas[0][0];
    botoes.forEach((b) => b.classList.toggle('active', b.dataset.aba === id));
    limpar(conteudo);
    if (ctx.verComo) {
      conteudo.append(el('p', { class: 'aviso aviso-ver-como' },
        ctx.verComo === 'administrativo'
          ? 'Você está vendo o sistema como o assistente administrativo (dados reais; o que você marcar na Rotina fica no seu nome). '
          : `Você está vendo o sistema como um funcionário de ${ROTULO_SETOR[ctx.verComo]} (dados reais). `,
        el('button', { type: 'button', class: 'btn-link', onclick: () => { salvarVerComo(null); iniciar(); } }, 'Voltar para o acesso de dono')));
    }
    // Funcionário com setor ainda não confirmado: lembrete no topo de qualquer aba.
    if (ctx.papel === 'funcionario' && ctx.vinculo && !ctx.vinculo.setor) {
      conteudo.append(el('p', { class: 'aviso aviso-setor' },
        `Você indicou o setor ${ROTULO_SETOR[ctx.vinculo.setor_indicado] || '—'}. Aguardando o dono confirmar.`));
    }
    if (id === 'pessoas') telaPessoas(conteudo, ctx);
    else if (id === 'painel') telaPainel(conteudo, ctx);
    else if (id === 'indicadores') telaIndicadores(conteudo, ctx);
    else if (id === 'comparar') telaComparar(conteudo, ctx);
    else if (id === 'etiquetas') telaEtiquetas(conteudo, ctx);
    else if (id === 'links') telaLinks(conteudo, ctx);
    else if (id === 'documentos') telaDocumentos(conteudo, ctx);
    else if (id === 'financeiro') telaFinanceiro(conteudo, ctx);
    else if (id === 'cofre') telaCofre(conteudo, ctx);
    else if (id === 'marketing') telaMarketing(conteudo, ctx);
    else if (id === 'rotina') telaRotina(conteudo, ctx);
  };
  window.onhashchange = mostrar;

  const papel = ctx.papel === 'funcionario' && ctx.vinculo?.setor ? ROTULO_SETOR[ctx.vinculo.setor] : ROTULO_PAPEL[ctx.papel];
  const seletor = ctx.unidades.length > 1
    ? el('select', {
      class: 'unidade-select', 'aria-label': 'Unidade',
      onchange: (e) => { salvarUnidade(e.target.value); iniciar(); },
    }, ctx.unidades.map((u) => el('option', { value: u.codigo, selected: u.codigo === ctx.unidade.codigo }, u.nome)))
    : el('span', { class: 'unidade-fixa' }, ctx.unidade.nome);

  // Mês consultado: do início do projeto até o mês atual. Painel, Comparar e Indicadores seguem esta escolha.
  const seletorMes = el('select', {
    class: 'mes-select', 'aria-label': 'Mês',
    onchange: (e) => {
      ctx.mes = e.target.value;
      salvarMes(ctx.mes);
      mostrar();
    },
  }, mesesDisponiveis().map((m) => el('option', { value: m, selected: m === ctx.mes }, nomeMes(m))));

  // Caixinha "Ver como" no topo, só para quem é dono de verdade.
  const seletorVerComo = ctx.eu.eh_dono && el('select', {
    class: 'unidade-select ver-como-select', 'aria-label': 'Ver como',
    onchange: (e) => { salvarVerComo(e.target.value || null); location.hash = ''; iniciar(); },
  },
  el('option', { value: '', selected: !ctx.verComo }, 'Ver como: Dono'),
  VER_COMO.map((s) => el('option', { value: s, selected: ctx.verComo === s }, `Ver como: ${ROTULO_VER_COMO[s]}`)));

  limpar(raiz).append(
    el('header', { class: 'brandbar' },
      logo(36),
      el('div', { class: 'bn' }, 'Queijo e Carne', el('small', {}, `${primeiroNome(ctx.eu.nome)} · ${papel}`)),
      el('nav', { class: 'tabs', 'aria-label': 'Abas' }, botoes),
      el('div', { class: 'barra-direita' },
        seletorVerComo,
        seletor,
        el('div', { class: 'month-badge' }, seletorMes),
        el('button', { class: 'btn-sair', onclick: sair }, 'Sair')),
    ),
    conteudo,
    el('footer', {}, rodape(ctx.unidade.codigo)),
  );
  mostrar();
}

async function iniciar() {
  const erro = lerErroDoEndereco();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return telaLogin(erro);

  const { data: eu, error } = await supabase
    .from('pessoas').select('*').eq('user_id', session.user.id).maybeSingle();
  if (error) return telaLogin('Erro ao carregar seu cadastro: ' + error.message);
  if (!eu || !eu.ativo) {
    await supabase.auth.signOut();
    return telaLogin('Seu acesso está desativado. Fale com o dono.');
  }

  // As regras do banco já devolvem só as unidades que a pessoa pode ver.
  const [{ data: unidadesVisiveis }, { data: vinculos }] = await Promise.all([
    supabase.from('unidades').select('*').order('ordem'),
    supabase.from('pessoa_unidades').select('*').eq('pessoa_id', eu.id).eq('ativo', true),
  ]);
  const unidades = (unidadesVisiveis ?? []).filter((u) => eu.eh_dono || vinculos?.some((v) => v.unidade === u.codigo));
  if (!unidades.length) return telaAviso('Quase lá!', 'Você ainda não tem unidade liberada. Fale com o dono.');

  const salva = lerUnidadeSalva();
  const unidade = unidades.find((u) => u.codigo === salva) ?? unidades[0];
  const vinculo = vinculos?.find((v) => v.unidade === unidade.codigo) ?? null;
  const ctx = {
    eu,
    unidades,
    unidade,
    vinculo,
    papel: eu.eh_dono ? 'dono' : vinculo.papel,
    mes: lerMesSalvo(),
    unidadesEquipe: unidades.filter((u) => eu.eh_dono || vinculos.some((v) => v.unidade === u.codigo && ['gerente', 'administrativo'].includes(v.papel))),
  };

  // Dono vendo como um setor: a tela se comporta como a de um funcionário confirmado daquele setor.
  const verComo = eu.eh_dono ? lerVerComo() : null;
  if (verComo === 'administrativo') {
    ctx.verComo = verComo;
    ctx.papel = 'administrativo';
    ctx.vinculo = { pessoa_id: eu.id, unidade: unidade.codigo, papel: 'administrativo', setor: null, setor_indicado: null, ativo: true };
  } else if (verComo) {
    ctx.verComo = verComo;
    ctx.papel = 'funcionario';
    ctx.vinculo = { pessoa_id: eu.id, unidade: unidade.codigo, papel: 'funcionario', setor: verComo, setor_indicado: null, ativo: true };
    ctx.unidadesEquipe = [];
  }

  if (ctx.papel === 'funcionario' && !ctx.vinculo.setor && !ctx.vinculo.setor_indicado) return telaEscolherSetor(ctx);
  montarSistema(ctx);
}

iniciar();
