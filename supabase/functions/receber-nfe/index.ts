// Recebe as notas de compra (NF-e) que o programa do notebook do dono busca na Sefaz (scripts/notas-sefaz.ps1;
// dono, 21/12/2026; financeiro, passo 4). O certificado A1 fica no notebook; aqui só chegam os documentos já lidos.
// Autoriza pelo header x-nfe-key (segredo "nfe_chave" do Vault, conferido por public.nfe_chave_valida). verify_jwt desligado.
// Pedidos:
//   {"acao": "docs", "cnpj", "ult_nsu", "max_nsu", "docs": [...]}  (até 50 documentos)
//      grava por public.nfe_gravar e devolve {"gravados", "manifestar": [chaves que só têm o resumo e ainda não tiveram ciência]}
//   {"acao": "ciencia", "cnpj", "resultados": [{chave, cstat, motivo}]}  → marca ciência feita (135, 136, 573) ou o erro
//   {"acao": "erro", "cnpj", "erro"}  → guarda o erro da última consulta (a tela mostra)
import { createClient } from 'npm:@supabase/supabase-js@2';

const resposta = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });

// CNPJs das unidades (públicos: aparecem no rodapé do site).
const UNIDADE_POR_CNPJ: Record<string, string> = { '37208946000158': 'SM', '54869008000118': 'SP' };
const CIENCIA_OK = ['135', '136', '573'];

Deno.serve(async (req) => {
  if (req.method !== 'POST') return resposta({ erro: 'Método não aceito.' }, 405);
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: autorizado } = await supabase.rpc('nfe_chave_valida', { p_chave: req.headers.get('x-nfe-key') ?? '' });
  if (autorizado !== true) return resposta({ erro: 'Não autorizado.' }, 401);

  let corpo: { acao?: string; cnpj?: string; ult_nsu?: string; max_nsu?: string; docs?: unknown[]; resultados?: { chave?: string; cstat?: string; motivo?: string }[]; erro?: string };
  try { corpo = await req.json(); } catch { return resposta({ erro: 'Pedido inválido.' }, 400); }
  const cnpj = String(corpo.cnpj ?? '');
  const unidade = UNIDADE_POR_CNPJ[cnpj];
  if (!unidade) return resposta({ erro: 'CNPJ desconhecido.' }, 400);
  const agora = new Date().toISOString();

  if (corpo.acao === 'docs') {
    const docs = Array.isArray(corpo.docs) ? corpo.docs.slice(0, 50) : [];
    let gravados = 0;
    if (docs.length) {
      const { data, error } = await supabase.rpc('nfe_gravar', { p_unidade: unidade, p_docs: docs });
      if (error) return resposta({ erro: 'Falha ao gravar: ' + error.message }, 500);
      gravados = data ?? 0;
    }
    const nsu = (s?: string) => (/^\d{1,15}$/.test(String(s ?? '')) ? String(s) : null);
    await supabase.from('sefaz_consultas').upsert({
      cnpj, unidade, ult_nsu: nsu(corpo.ult_nsu), max_nsu: nsu(corpo.max_nsu), consultado_em: agora, erro: null, erro_em: null,
    });
    const { data: pend } = await supabase.from('notas_compra').select('chave')
      .eq('unidade', unidade).eq('completa', false).eq('situacao', 'autorizada')
      .is('ciencia_em', null).is('ciencia_erro', null).neq('cnpj_emitente', '')
      .order('emitida_em').limit(100);
    return resposta({ gravados, manifestar: (pend ?? []).map((p) => p.chave) });
  }

  if (corpo.acao === 'ciencia') {
    let feitas = 0;
    for (const r of (corpo.resultados ?? []).slice(0, 200)) {
      const chave = String(r.chave ?? '');
      if (!/^\d{44}$/.test(chave)) continue;
      const ok = CIENCIA_OK.includes(String(r.cstat));
      await supabase.from('notas_compra').update(ok
        ? { ciencia_em: agora, ciencia_erro: null }
        : { ciencia_erro: `${String(r.cstat ?? '')} ${String(r.motivo ?? '')}`.trim().slice(0, 300) })
        .eq('chave', chave).eq('unidade', unidade);
      if (ok) feitas++;
    }
    return resposta({ feitas });
  }

  if (corpo.acao === 'erro') {
    await supabase.from('sefaz_consultas').upsert({ cnpj, unidade, erro: String(corpo.erro ?? '').slice(0, 500), erro_em: agora });
    return resposta({ ok: true });
  }

  return resposta({ erro: 'Ação desconhecida.' }, 400);
});
