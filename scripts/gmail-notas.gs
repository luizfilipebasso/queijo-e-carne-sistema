// Programa do Google Apps Script que roda NA CONTA DO GOOGLE DO DONO (dono, 20/12/2026; financeiro, passo 3).
// Uma vez por dia procura no Gmail os e-mails de nota fiscal de serviço (NFS-e) e manda para o sistema
// (Edge Function receber-notas), que lê cada um com a IA e mostra em Financeiro › Notas.
// Só lê: não apaga, não marca como lido e não responde nenhum e-mail.
//
// Como instalar (uma vez só):
//  1. Abra https://script.google.com com a conta do Gmail das notas → "Novo projeto".
//  2. Apague o que estiver lá, cole este arquivo inteiro e salve (nome: "Notas para o sistema").
//  3. Engrenagem "Configurações do projeto" → "Propriedades do script" → adicionar:
//       nome NOTAS_CHAVE, valor = o segredo "notas_gmail_chave" (Supabase → Integrations → Vault).
//     A chave fica só ali e no Supabase: nunca no código nem no chat.
//  4. Volte ao editor, escolha a função "instalar" e clique em "Executar". O Google pede permissão para
//     ler o Gmail e acessar serviços externos: confira que é a sua conta e clique em "Permitir".
//     Ela cria a leitura diária (entre 7h e 8h) e já faz a primeira leitura.
//  Para parar: função "desinstalar" → Executar.

var ENDERECO = 'https://vcpzwewjwklyjfsuxszg.supabase.co/functions/v1/receber-notas';
var INICIO = '2026/11/01'; // notas a partir de novembro de 2026
var BUSCA = '(nfse OR nfs-e OR "nota fiscal de servico" OR "nota fiscal eletronica de servico" OR "nota fiscal de servicos" OR "nota fiscal eletronica de servicos") after:' + INICIO;
var POR_PEDIDO = 4;          // e-mails enviados de cada vez
var LIMITE_PDF = 4 * 1024 * 1024;

function instalar() {
  desinstalar();
  ScriptApp.newTrigger('lerNotas').timeBased().everyDays(1).atHour(7).create();
  lerNotas();
}

function desinstalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'lerNotas') ScriptApp.deleteTrigger(t);
  });
}

function chamar_(corpo) {
  var chave = PropertiesService.getScriptProperties().getProperty('NOTAS_CHAVE');
  if (!chave) throw new Error('Falta a propriedade NOTAS_CHAVE (veja o passo 3 no topo do arquivo).');
  var r = UrlFetchApp.fetch(ENDERECO, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(corpo),
    headers: { 'x-notas-key': chave }, muteHttpExceptions: true,
  });
  if (r.getResponseCode() !== 200) throw new Error('O sistema respondeu ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
  return JSON.parse(r.getContentText());
}

function lerNotas() {
  var inicioExec = Date.now();
  // Todas as mensagens da busca (até 500 conversas).
  var mensagens = {};
  var conversas = [];
  for (var p = 0; p < 500; p += 100) {
    var lote = GmailApp.search(BUSCA, p, 100);
    conversas = conversas.concat(lote);
    if (lote.length < 100) break;
  }
  conversas.forEach(function (c) { c.getMessages().forEach(function (m) { mensagens[m.getId()] = m; }); });
  var ids = Object.keys(mensagens);
  if (!ids.length) return;

  // Pergunta ao sistema quais ainda não foram lidas.
  var novos = [];
  for (var i = 0; i < ids.length; i += 500) novos = novos.concat(chamar_({ acao: 'novos', ids: ids.slice(i, i + 500) }).novos);
  Logger.log(ids.length + ' e-mails encontrados, ' + novos.length + ' novos.');

  for (var j = 0; j < novos.length; j += POR_PEDIDO) {
    if (Date.now() - inicioExec > 4.5 * 60 * 1000) { Logger.log('Tempo acabando: o resto fica para a próxima leitura.'); break; }
    var pacote = novos.slice(j, j + POR_PEDIDO).map(function (id) { return montar_(mensagens[id]); });
    var r = chamar_({ acao: 'ler', mensagens: pacote });
    r.lidas.forEach(function (l) { Logger.log(l.id + ': ' + l.resultado); });
  }
}

function montar_(m) {
  var anexos = [];
  m.getAttachments({ includeInlineImages: false }).forEach(function (a) {
    var nome = a.getName() || '';
    var tipo = (a.getContentType() || '').toLowerCase();
    if (/\.xml$/i.test(nome) || tipo.indexOf('xml') >= 0) {
      anexos.push({ nome: nome, tipo: 'xml', conteudo: a.getDataAsString('UTF-8').slice(0, 30000) });
    } else if ((/\.pdf$/i.test(nome) || tipo === 'application/pdf') && a.getSize() <= LIMITE_PDF) {
      anexos.push({ nome: nome, tipo: 'pdf', conteudo: Utilities.base64Encode(a.getBytes()) });
    }
  });
  // Corpo em texto; sem ele, o HTML sem as marcas.
  var texto = m.getPlainBody() || m.getBody().replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
  return {
    id: m.getId(),
    data: m.getDate().toISOString(),
    remetente: m.getFrom(),
    assunto: m.getSubject(),
    texto: texto.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').slice(0, 15000),
    anexos: anexos.slice(0, 4),
  };
}
