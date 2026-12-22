// Leitura de extrato bancário em OFX (dono, 22/12/2026), feita no navegador: o arquivo não sai do computador,
// só as linhas lidas vão para o banco. Aceita OFX 1 (SGML, tags sem fechar) e OFX 2 (XML), conta corrente e cartão.
// Funções puras (sem tela), testadas também fora do navegador.

export const BANCOS = {
  1: 'Banco do Brasil', 33: 'Santander', 41: 'Banrisul', 77: 'Inter', 104: 'Caixa', 197: 'Stone', 208: 'BTG',
  212: 'Original', 237: 'Bradesco', 260: 'Nubank', 290: 'PagBank', 323: 'Mercado Pago', 336: 'C6 Bank',
  341: 'Itaú', 380: 'PicPay', 403: 'Cora', 422: 'Safra', 748: 'Sicredi', 756: 'Sicoob',
};
export const nomeBanco = (codigo) => BANCOS[Number(codigo)] ?? (codigo ? `Banco ${codigo}` : 'Banco');

// Bytes → texto, respeitando o cabeçalho (a maioria dos bancos brasileiros manda CHARSET:1252).
export function decodificar(bytes) {
  const inicio = new TextDecoder('latin1').decode(bytes.slice(0, 600));
  const utf8 = /ENCODING\s*:\s*UTF-?8|encoding="utf-?8"/i.test(inicio) && !/CHARSET\s*:\s*(1252|ISO)/i.test(inicio);
  return new TextDecoder(utf8 ? 'utf-8' : 'windows-1252').decode(bytes);
}

const campo = (bloco, tag) => {
  const m = bloco.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i'));
  return m ? m[1].trim() : '';
};
const blocos = (texto, tag, fim = "") => {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)(?=</${tag}>|<${tag}>${fim}|$)`, 'gi');
  return [...texto.matchAll(re)].map((m) => m[1]);
};
const dataOfx = (v) => (/^\d{8}/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null);
const valorOfx = (v) => {
  let s = String(v || '').trim().replace(/\s/g, '');
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};

// Descrição sem números, datas e sinais: identifica o favorecido para lembrar a escolha do dono.
export function chaveFavorecido(descricao) {
  return String(descricao || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/[0-9]+/g, ' ').replace(/[^A-Z ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}

// Lê o texto do OFX. Devolve uma lista de extratos (normalmente um): conta, período, saldo e linhas.
export function lerOfx(texto) {
  if (!/<OFX>/i.test(texto)) throw new Error('Este arquivo não parece um extrato OFX.');
  const extratos = [];
  for (const [tagExtrato, tagConta] of [['STMTRS', 'BANKACCTFROM'], ['CCSTMTRS', 'CCACCTFROM']]) {
    for (const bloco of blocos(texto, tagExtrato)) {
      const contaB = blocos(bloco, tagConta)[0] ?? '';
      const lista = blocos(bloco, 'BANKTRANLIST')[0] ?? bloco;
      const saldoB = blocos(bloco, 'LEDGERBAL')[0] ?? '';
      const vistos = new Map();
      const linhas = [];
      for (const t of blocos(lista, "STMTTRN", "|</BANKTRANLIST>")) {
        const data = dataOfx(campo(t, 'DTPOSTED'));
        const valor = valorOfx(campo(t, 'TRNAMT'));
        if (!data || valor === null) continue;
        const nome = campo(t, 'NAME'), memo = campo(t, 'MEMO');
        const descricao = [nome, memo && memo !== nome ? memo : ''].filter(Boolean).join(' · ').replace(/\s+/g, ' ').slice(0, 300);
        // FITID é o código da linha no banco; sem ele (ou repetido no mesmo arquivo), monta um a partir da própria linha.
        let fitid = campo(t, 'FITID') || `${data}|${valor}|${chaveFavorecido(descricao).slice(0, 60)}`;
        const n = vistos.get(fitid) ?? 0;
        vistos.set(fitid, n + 1);
        if (n) fitid = `${fitid}#${n + 1}`;
        linhas.push({ fitid: fitid.slice(0, 120), data, valor, tipo: campo(t, 'TRNTYPE').slice(0, 20) || null, descricao, chave: chaveFavorecido(descricao) });
      }
      const datas = linhas.map((l) => l.data).sort();
      extratos.push({
        banco: (campo(contaB, 'BANKID') || campo(texto, 'FID') || (tagExtrato === 'CCSTMTRS' ? 'cartao' : '')).replace(/^0+(?=\d)/, '').slice(0, 10) || '?',
        agencia: campo(contaB, 'BRANCHID').slice(0, 20),
        conta: (campo(contaB, 'ACCTID') || '?').slice(0, 40),
        cartao: tagExtrato === 'CCSTMTRS',
        inicio: dataOfx(campo(lista, 'DTSTART')) ?? datas[0] ?? null,
        fim: dataOfx(campo(lista, 'DTEND')) ?? datas.at(-1) ?? null,
        saldo: saldoB ? valorOfx(campo(saldoB, 'BALAMT')) : null,
        saldo_em: saldoB ? dataOfx(campo(saldoB, 'DTASOF')) : null,
        linhas,
      });
    }
  }
  if (!extratos.length) throw new Error('Não achei nenhuma conta dentro do arquivo OFX.');
  return extratos;
}
