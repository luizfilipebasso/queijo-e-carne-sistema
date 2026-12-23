// Confere as telas antes de publicar (dono, 10/11/2026): abre o site com dados simulados (testes/simulacao.js)
// em cada tipo de acesso e falha se alguma aba der erro, ficar vazia ou passar da largura da tela.
// Roda no GitHub antes de cada publicação (.github/workflows/pages.yml). No computador:
//   npm install --no-save playwright && npx playwright install chromium && node testes/conferir-telas.mjs
// Motivo: em 08/10/2026 a aba Indicadores foi publicada em branco porque só a aba alterada tinha sido testada.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const BASE = 'http://localhost:5173';
// [descrição, parâmetros, abas esperadas (na ordem)]
const CASOS = [
  ['dono em SM', 'papel=dono&un=SM', ['painel', 'comparar', 'indicadores', 'documentos', 'financeiro', 'pessoas']],
  ['dono em SP, mês encerrado', 'papel=dono&un=SP&enc=1', ['painel', 'comparar', 'documentos', 'financeiro', 'pessoas']],
  ['dono em SM, mês fechado', 'papel=dono&un=SM&fech=1', ['painel', 'comparar', 'indicadores', 'documentos', 'financeiro', 'pessoas']],
  ['administrativo em SM', 'papel=administrativo&un=SM', ['rotina', 'documentos', 'links']],
  ['administrativo em SP', 'papel=administrativo&un=SP', ['rotina', 'documentos']],
  ['gerente em SM', 'papel=gerente&un=SM', ['painel', 'indicadores', 'etiquetas', 'links']],
  ['gerente em SP, sem avisos', 'papel=gerente&un=SP&semavisos=1', ['painel', 'etiquetas']],
  ['Cozinha em SM, projeção de burgers', 'papel=funcionario&un=SM&setor=cozinha&bv=6000', ['indicadores', 'etiquetas', 'links']],
  ['Atendimento em SM', 'papel=funcionario&un=SM&setor=atendimento', ['indicadores', 'etiquetas', 'links']],
  ['Atendimento em SP, mês fechado', 'papel=funcionario&un=SP&setor=atendimento&fech=1', ['etiquetas']],
  ['Produção em SM', 'papel=funcionario&un=SM&setor=producao', ['etiquetas', 'indicadores', 'links']],
  ['Produção com acesso ao cofre em SM', 'papel=funcionario&un=SM&setor=producao&cofre=1', ['etiquetas', 'cofre', 'indicadores', 'links']],
];
const TELAS = [['computador', { width: 1280, height: 800 }], ['celular', { width: 400, height: 800 }]];
const MIN_LETRAS = 150;

const servidor = spawn(process.execPath, [fileURLToPath(new URL('../scripts/servidor-local.mjs', import.meta.url))], { stdio: 'ignore' });
const falhas = [];
let navegador;
try {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  navegador = await chromium.launch();
  for (const [tela, viewport] of TELAS) {
    // Três casos por vez, cada um na sua página (22/12/2026: um por vez demorava demais).
    const fila = [...CASOS];
    const conferirCaso = async ([nome, parametros, abasEsperadas]) => {
      const pagina = await navegador.newPage({ viewport });
      const caso = `${nome} (${tela})`;
      try {
        await pagina.goto(`${BASE}/?${parametros}`);
        const r = JSON.parse(await pagina.evaluate(async () => (await import('/_testes/simulacao.js')).default));
        if (r.erros.length) falhas.push(`${caso}: erro de código: ${r.erros.join(' | ')}`);
        const abas = r.abas.map((a) => a.id).filter((id) => !id.includes(':'));
        if (abas.join() !== abasEsperadas.join()) falhas.push(`${caso}: abas ${abas.join()} (esperado ${abasEsperadas.join()})`);
        for (const a of r.abas) {
          if (a.letras < MIN_LETRAS) falhas.push(`${caso}: aba ${a.nome} quase vazia (${a.letras} letras)`);
          if (a.largura > a.tela) falhas.push(`${caso}: aba ${a.nome} passa da largura da tela (${a.largura} > ${a.tela})`);
          if (a.erroNaTela) falhas.push(`${caso}: aba ${a.nome} mostra erro: ${a.erroNaTela}`);
        }
        console.log(`ok   ${caso}: ${r.abas.map((a) => `${a.nome} ${a.letras}`).join(', ')}`);
      } catch (e) {
        falhas.push(`${caso}: ${e.message}`);
      }
      await pagina.close();
    };
    await Promise.all([1, 2, 3].map(async () => { while (fila.length) await conferirCaso(fila.shift()); }));
    // Escala dos motoboys (página pública site/escala.html; dono, 29/11/2026). O banco é bloqueado no teste:
    // a página só precisa abrir sem erro de código, mostrar o formulário e o calendário e caber na tela.
    const caso = `escala dos motoboys (${tela})`;
    const pagina = await navegador.newPage({ viewport });
    const errosEscala = [];
    pagina.on('pageerror', (e) => errosEscala.push(e.message));
    await pagina.route(/supabase\.co/, (rota) => rota.abort());
    try {
      await pagina.goto(`${BASE}/escala.html`);
      // Respostas encerradas (dono, 12/12/2026): a página mostra só o aviso. Confere o aviso e a largura.
      if (await pagina.locator('#fechada').isVisible()) {
        const f = await pagina.evaluate(() => ({
          texto: document.getElementById('fechada').innerText,
          largura: document.documentElement.scrollWidth, tela: window.innerWidth,
        }));
        if (errosEscala.length) falhas.push(`${caso}: erro de código: ${errosEscala.join(' | ')}`);
        if (!/encerradas/i.test(f.texto)) falhas.push(`${caso}: aviso de respostas encerradas não aparece`);
        if (f.largura > f.tela) falhas.push(`${caso}: passa da largura da tela (${f.largura} > ${f.tela})`);
        console.log(`ok   ${caso}: respostas encerradas`);
        await pagina.close();
        continue;
      }
      await pagina.waitForSelector('#cal .day');
      await pagina.click('#qSegSex');
      const r = await pagina.evaluate(() => ({
        letras: document.body.innerText.replace(/\s/g, '').length,
        dias: document.querySelectorAll('#cal .day').length,
        trabalho: document.querySelectorAll('#cal .day.work').length,
        largura: document.documentElement.scrollWidth, tela: window.innerWidth,
      }));
      if (errosEscala.length) falhas.push(`${caso}: erro de código: ${errosEscala.join(' | ')}`);
      if (r.letras < MIN_LETRAS) falhas.push(`${caso}: página quase vazia (${r.letras} letras)`);
      if (r.dias < 28 || r.trabalho < 1) falhas.push(`${caso}: calendário incompleto (${r.dias} dias, ${r.trabalho} de trabalho)`);
      if (r.largura > r.tela) falhas.push(`${caso}: passa da largura da tela (${r.largura} > ${r.tela})`);
      console.log(`ok   ${caso}: ${r.letras} letras, ${r.dias} dias no calendário`);
    } catch (e) {
      falhas.push(`${caso}: ${e.message}`);
    }
    await pagina.close();
  }
} finally {
  await navegador?.close();
  servidor.kill();
}
if (falhas.length) {
  console.error(`\n${falhas.length} problema(s):\n- ${falhas.join('\n- ')}`);
  // No GitHub, cada problema vira um aviso da execução (fica visível na página da execução, sem abrir o registro inteiro).
  if (process.env.GITHUB_ACTIONS) for (const f of falhas) console.log(`::error::${f.replace(/[\r\n]+/g, ' ')}`);
  process.exit(1);
}
console.log('\nTodas as telas conferidas, sem erro.');
