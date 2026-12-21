# Notas de compra (NF-e) emitidas contra os CNPJs da empresa, buscadas na Sefaz com o certificado A1
# instalado no Windows do notebook do dono (dono, 21/12/2026; financeiro, passo 4).
# O certificado nunca sai do computador: o programa usa o que está instalado no Windows (Cert:\CurrentUser\My).
# O que faz, para cada CNPJ com certificado instalado:
#   1. pergunta à Sefaz (Ambiente Nacional, NFeDistribuicaoDFe) os documentos novos desde o último NSU;
#   2. guarda cada documento em %LOCALAPPDATA%\QueijoECarne\nfe\<CNPJ>\ (para não depender da internet depois);
#   3. envia ao sistema (Edge Function receber-nfe, header x-nfe-key) e recebe as notas que só têm o resumo;
#   4. registra a "Ciência da Operação" (evento 210210) dessas notas, para a Sefaz liberar o arquivo completo,
#      que chega numa das próximas consultas.
# Regra da Sefaz: sem documento novo (cStat 137) ou com consumo indevido (656), só se pode consultar de novo
# depois de 1 hora. O programa guarda esse horário e respeita.
#
# Uso (PowerShell):
#   powershell -ExecutionPolicy Bypass -File scripts\notas-sefaz.ps1 -ConfigurarChave   (uma vez: cola a chave do Vault "nfe_chave")
#   powershell -ExecutionPolicy Bypass -File scripts\notas-sefaz.ps1 -Teste             (só consulta e guarda, sem ciência e sem enviar)
#   powershell -ExecutionPolicy Bypass -File scripts\notas-sefaz.ps1                    (consulta, envia e registra ciência)
#   powershell -ExecutionPolicy Bypass -File scripts\notas-sefaz.ps1 -Agendar           (todo dia às 10h, ou ao ligar se estava desligado)
param(
  [string[]]$Cnpj = @('37208946000158', '54869008000118'),
  [switch]$Teste,
  [switch]$ConfigurarChave,
  [switch]$Agendar
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.Security

$UF = @{ '37208946000158' = 43; '54869008000118' = 35 }   # RS e SP (CNPJs públicos, aparecem no rodapé do site)
$FUNCAO = 'https://vcpzwewjwklyjfsuxszg.supabase.co/functions/v1/receber-nfe'
$URL_DIST = 'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx'
$ACAO_DIST = 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse'
$URL_EVENTO = 'https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx'
$ACAO_EVENTO = 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4/nfeRecepcaoEvento'
$PASTA = Join-Path $env:LOCALAPPDATA 'QueijoECarne\nfe'
$ARQ_CHAVE = Join-Path $PASTA 'chave.txt'
New-Item -ItemType Directory -Force $PASTA | Out-Null

function Write-Registro($texto) {
  $linha = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '  ' + $texto
  Write-Host $linha
  Add-Content -Path (Join-Path $PASTA 'registro.txt') -Value $linha -Encoding UTF8
}

# ---------- chave do sistema (guardada cifrada pelo Windows, só este usuário lê) ----------
if ($ConfigurarChave) {
  $seg = Read-Host 'Cole a chave "nfe_chave" (painel do Supabase > Vault) e tecle Enter' -AsSecureString
  ConvertFrom-SecureString $seg | Set-Content -Path $ARQ_CHAVE -Encoding ASCII
  Write-Host 'Chave guardada.'
  return
}
function Get-Chave {
  if (-not (Test-Path $ARQ_CHAVE)) { throw 'Falta configurar a chave: rode com -ConfigurarChave.' }
  $seg = Get-Content $ARQ_CHAVE | ConvertTo-SecureString
  [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($seg))
}

# ---------- agendamento no Windows ----------
if ($Agendar) {
  $copia = Join-Path $PASTA 'notas-sefaz.ps1'
  Copy-Item -Path $PSCommandPath -Destination $copia -Force
  $acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$copia`""
  $quando = New-ScheduledTaskTrigger -Daily -At 10:00
  $config = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
  Register-ScheduledTask -TaskName 'Queijo e Carne - notas da Sefaz' -Action $acao -Trigger $quando -Settings $config -Force | Out-Null
  Write-Host "Agendado: todo dia às 10h (ou assim que o computador ligar). Programa em $copia"
  return
}

# ---------- ajudantes de XML ----------
function Get-No($no, $caminho) {
  $xp = ($caminho -split '/' | ForEach-Object { if ($_ -eq '') { '' } else { "*[local-name()='$_']" } }) -join '/'
  $no.SelectSingleNode($xp)
}
function Get-Val($no, $caminho) { $n = Get-No $no $caminho; if ($n) { $n.InnerText } else { '' } }
function Get-Num($texto) { if ($texto -eq '') { $null } else { [double]::Parse($texto, [Globalization.CultureInfo]::InvariantCulture) } }

function Expand-DocZip($b64) {
  $ms = New-Object IO.MemoryStream(, [Convert]::FromBase64String($b64))
  $gz = New-Object IO.Compression.GZipStream($ms, [IO.Compression.CompressionMode]::Decompress)
  $r = New-Object IO.StreamReader($gz, [Text.Encoding]::UTF8)
  $t = $r.ReadToEnd(); $r.Close(); $t
}

function Invoke-Sefaz($url, $acao, $corpo, $cert) {
  $envelope = '<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>' + $corpo + '</soap12:Body></soap12:Envelope>'
  $bytes = [Text.Encoding]::UTF8.GetBytes($envelope)
  $req = [Net.HttpWebRequest]::Create($url)
  $req.Method = 'POST'
  $req.ContentType = "application/soap+xml; charset=utf-8; action=`"$acao`""
  $req.ClientCertificates.Add($cert) | Out-Null
  $req.Timeout = 90000
  $s = $req.GetRequestStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
  try { $resp = $req.GetResponse() }
  catch [Net.WebException] {
    $corpoErro = ''
    if ($_.Exception.Response) { $corpoErro = (New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd() }
    throw "Sefaz respondeu com erro: $($_.Exception.Message) $($corpoErro.Substring(0, [Math]::Min(400, $corpoErro.Length)))"
  }
  $r = New-Object IO.StreamReader($resp.GetResponseStream(), [Text.Encoding]::UTF8)
  $txt = $r.ReadToEnd(); $resp.Close()
  $x = New-Object Xml.XmlDocument; $x.LoadXml($txt); $x
}

# ---------- estado local por CNPJ ----------
function Get-Estado($pastaCnpj) {
  $arq = Join-Path $pastaCnpj 'estado.json'
  if (Test-Path $arq) { Get-Content $arq -Raw | ConvertFrom-Json }
  else { [pscustomobject]@{ ultNSU = '000000000000000'; maxNSU = ''; proximaConsulta = ''; ultimaConsulta = '' } }
}
function Save-Estado($pastaCnpj, $estado) { $estado | ConvertTo-Json | Set-Content (Join-Path $pastaCnpj 'estado.json') -Encoding UTF8 }

# ---------- 1. consulta à Sefaz ----------
function Get-Documentos($cnpj, $cert, $pastaCnpj) {
  $estado = Get-Estado $pastaCnpj
  if ($estado.proximaConsulta -and ([datetime]$estado.proximaConsulta) -gt (Get-Date)) {
    Write-Registro "$cnpj : a Sefaz só aceita nova consulta depois de $($estado.proximaConsulta)."
    return
  }
  $pend = Join-Path $pastaCnpj 'pendentes'; New-Item -ItemType Directory -Force $pend | Out-Null
  $ult = $estado.ultNSU
  for ($volta = 0; $volta -lt 60; $volta++) {
    $corpo = "<nfeDistDFeInteresse xmlns=`"http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe`"><nfeDadosMsg><distDFeInt xmlns=`"http://www.portalfiscal.inf.br/nfe`" versao=`"1.01`"><tpAmb>1</tpAmb><cUFAutor>$($UF[$cnpj])</cUFAutor><CNPJ>$cnpj</CNPJ><distNSU><ultNSU>$ult</ultNSU></distNSU></distDFeInt></nfeDadosMsg></nfeDistDFeInteresse>"
    $x = Invoke-Sefaz $URL_DIST $ACAO_DIST $corpo $cert
    $ret = $x.SelectSingleNode("//*[local-name()='retDistDFeInt']")
    if (-not $ret) { throw 'Resposta da Sefaz sem retDistDFeInt.' }
    $cStat = Get-Val $ret 'cStat'; $motivo = Get-Val $ret 'xMotivo'
    $estado.ultimaConsulta = (Get-Date).ToString('s')
    if ($cStat -eq '137' -or $cStat -eq '656') {
      $novoUlt = Get-Val $ret 'ultNSU'
      if ($novoUlt -ne '') { $estado.ultNSU = $novoUlt }
      $estado.proximaConsulta = (Get-Date).AddMinutes(65).ToString('s')
      Save-Estado $pastaCnpj $estado
      Write-Registro "$cnpj : $cStat $motivo"
      return
    }
    if ($cStat -ne '138') { Save-Estado $pastaCnpj $estado; throw "$cnpj : Sefaz $cStat $motivo" }
    $n = 0
    foreach ($d in $ret.SelectNodes("//*[local-name()='docZip']")) {
      $nsu = $d.GetAttribute('NSU'); $schema = ($d.GetAttribute('schema') -split '_')[0]
      [IO.File]::WriteAllText((Join-Path $pend "$nsu`_$schema.xml"), (Expand-DocZip $d.InnerText), (New-Object Text.UTF8Encoding($false)))
      $n++
    }
    $ult = Get-Val $ret 'ultNSU'; $max = Get-Val $ret 'maxNSU'
    $estado.ultNSU = $ult; $estado.maxNSU = $max; $estado.proximaConsulta = ''
    Save-Estado $pastaCnpj $estado
    Write-Registro "$cnpj : $n documento(s) recebido(s), NSU $ult de $max"
    if ([int64]$ult -ge [int64]$max) {
      # Chegou ao fim: a próxima consulta só depois de 1 hora (regra da Sefaz).
      $estado.proximaConsulta = (Get-Date).AddMinutes(65).ToString('s'); Save-Estado $pastaCnpj $estado
      return
    }
    Start-Sleep -Seconds 2
  }
}

# ---------- 2. leitura dos documentos guardados ----------
function Read-Documento($arquivo) {
  $nome = [IO.Path]::GetFileNameWithoutExtension($arquivo)
  $nsu = ($nome -split '_')[0]; $schema = ($nome -split '_', 2)[1]
  $texto = [IO.File]::ReadAllText($arquivo, [Text.Encoding]::UTF8)
  $x = New-Object Xml.XmlDocument; $x.LoadXml($texto); $raiz = $x.DocumentElement
  switch ($schema) {
    'resNFe' {
      return [ordered]@{ tipo = 'resumo'; nsu = $nsu; chave = (Get-Val $raiz 'chNFe'); cnpj_emitente = ((Get-Val $raiz 'CNPJ') + (Get-Val $raiz 'CPF'))
        emitente = (Get-Val $raiz 'xNome'); emissao = (Get-Val $raiz 'dhEmi'); valor = (Get-Num (Get-Val $raiz 'vNF')); tipo_nf = (Get-Val $raiz 'tpNF')
        situacao = (Get-Val $raiz 'cSitNFe') }
    }
    'procNFe' {
      $inf = $x.SelectSingleNode("//*[local-name()='infNFe']")
      $itens = @(); foreach ($det in $inf.SelectNodes("*[local-name()='det']")) {
        $p = Get-No $det 'prod'
        $itens += [ordered]@{ codigo = (Get-Val $p 'cProd'); descricao = (Get-Val $p 'xProd'); ncm = (Get-Val $p 'NCM'); cfop = (Get-Val $p 'CFOP')
          unidade = (Get-Val $p 'uCom'); quantidade = (Get-Num (Get-Val $p 'qCom')); valor_unitario = (Get-Num (Get-Val $p 'vUnCom')); valor = (Get-Num (Get-Val $p 'vProd')) }
      }
      $dups = @(); foreach ($dup in $inf.SelectNodes("*[local-name()='cobr']/*[local-name()='dup']")) {
        $dups += [ordered]@{ numero = (Get-Val $dup 'nDup'); vencimento = (Get-Val $dup 'dVenc'); valor = (Get-Num (Get-Val $dup 'vDup')) }
      }
      return [ordered]@{ tipo = 'completa'; nsu = $nsu; chave = ($inf.GetAttribute('Id') -replace '^NFe', ''); numero = (Get-Val $inf 'ide/nNF'); serie = (Get-Val $inf 'ide/serie')
        emissao = (Get-Val $inf 'ide/dhEmi'); tipo_nf = (Get-Val $inf 'ide/tpNF'); natureza = (Get-Val $inf 'ide/natOp')
        cnpj_emitente = ((Get-Val $inf 'emit/CNPJ') + (Get-Val $inf 'emit/CPF')); emitente = (Get-Val $inf 'emit/xNome')
        cnpj_destinatario = ((Get-Val $inf 'dest/CNPJ') + (Get-Val $inf 'dest/CPF')); valor = (Get-Num (Get-Val $inf 'total/ICMSTot/vNF'))
        itens = [object[]]$itens; duplicatas = [object[]]$dups; xml = $texto }
    }
    { $_ -in 'resEvento', 'procEventoNFe' } {
      return [ordered]@{ tipo = 'evento'; nsu = $nsu; chave = (Get-Val $raiz 'chNFe'); evento = (($x.SelectSingleNode("//*[local-name()='tpEvento']")).InnerText)
        descricao = (($x.SelectSingleNode("//*[local-name()='xEvento' or local-name()='descEvento']")).InnerText); data = (($x.SelectSingleNode("//*[local-name()='dhEvento']")).InnerText) }
    }
    default { return [ordered]@{ tipo = 'outro'; nsu = $nsu; schema = $schema } }
  }
}

# ---------- 3. ciência da operação ----------
function New-Evento($cnpj, $chave, $cert) {
  $id = "ID210210$($chave)01"
  $dh = (Get-Date).AddMinutes(-2).ToString('yyyy-MM-ddTHH:mm:sszzz')
  $xml = "<evento xmlns=`"http://www.portalfiscal.inf.br/nfe`" versao=`"1.00`"><infEvento Id=`"$id`"><cOrgao>91</cOrgao><tpAmb>1</tpAmb><CNPJ>$cnpj</CNPJ><chNFe>$chave</chNFe><dhEvento>$dh</dhEvento><tpEvento>210210</tpEvento><nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento><detEvento versao=`"1.00`"><descEvento>Ciencia da Operacao</descEvento></detEvento></infEvento></evento>"
  $doc = New-Object Xml.XmlDocument; $doc.PreserveWhitespace = $true; $doc.LoadXml($xml)
  $sx = New-Object Security.Cryptography.Xml.SignedXml($doc)
  $sx.SigningKey = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cert)
  $sx.SignedInfo.SignatureMethod = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1'
  $sx.SignedInfo.CanonicalizationMethod = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'
  $ref = New-Object Security.Cryptography.Xml.Reference("#$id")
  $ref.DigestMethod = 'http://www.w3.org/2000/09/xmldsig#sha1'
  $ref.AddTransform((New-Object Security.Cryptography.Xml.XmlDsigEnvelopedSignatureTransform))
  $ref.AddTransform((New-Object Security.Cryptography.Xml.XmlDsigC14NTransform))
  $sx.AddReference($ref)
  $ki = New-Object Security.Cryptography.Xml.KeyInfo
  $ki.AddClause((New-Object Security.Cryptography.Xml.KeyInfoX509Data($cert)))
  $sx.KeyInfo = $ki
  $sx.ComputeSignature()
  $doc.DocumentElement.AppendChild($doc.ImportNode($sx.GetXml(), $true)) | Out-Null
  $doc.DocumentElement.OuterXml
}
function Send-Ciencia($cnpj, $chaves, $cert) {
  $resultado = @()
  for ($i = 0; $i -lt $chaves.Count; $i += 20) {
    $lote = $chaves[$i..([Math]::Min($i + 19, $chaves.Count - 1))]
    $eventos = ($lote | ForEach-Object { New-Evento $cnpj $_ $cert }) -join ''
    $idLote = (Get-Date).ToString('yyMMddHHmmss') + $i.ToString('000')
    $corpo = "<nfeDadosMsg xmlns=`"http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4`"><envEvento xmlns=`"http://www.portalfiscal.inf.br/nfe`" versao=`"1.00`"><idLote>$idLote</idLote>$eventos</envEvento></nfeDadosMsg>"
    $x = Invoke-Sefaz $URL_EVENTO $ACAO_EVENTO $corpo $cert
    $ret = $x.SelectSingleNode("//*[local-name()='retEnvEvento']")
    $cLote = Get-Val $ret 'cStat'
    if ($cLote -ne '128') { Write-Registro "$cnpj : lote de ciência recusado: $cLote $(Get-Val $ret 'xMotivo')"; continue }
    foreach ($r in $ret.SelectNodes("*[local-name()='retEvento']/*[local-name()='infEvento']")) {
      $resultado += [ordered]@{ chave = (Get-Val $r 'chNFe'); cstat = (Get-Val $r 'cStat'); motivo = (Get-Val $r 'xMotivo') }
    }
  }
  $resultado
}

function Invoke-Sistema($corpo) {
  $json = ConvertTo-Json -InputObject $corpo -Depth 8 -Compress
  Invoke-RestMethod -Uri $FUNCAO -Method Post -Headers @{ 'x-nfe-key' = (Get-Chave) } -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 120
}

# ---------- principal ----------
$algum = $false
foreach ($c in $Cnpj) {
  $cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.HasPrivateKey -and $_.Subject -match ":$c(,|$)" -and $_.NotAfter -gt (Get-Date) } | Sort-Object NotAfter -Descending | Select-Object -First 1
  if (-not $cert) { Write-Registro "$c : sem certificado A1 válido instalado neste computador; pulando."; continue }
  $algum = $true
  $pastaCnpj = Join-Path $PASTA $c; New-Item -ItemType Directory -Force $pastaCnpj | Out-Null
  try {
    Get-Documentos $c $cert $pastaCnpj
    if ($Teste) { Write-Registro "$c : modo teste, nada enviado ao sistema."; continue }
    $pend = Join-Path $pastaCnpj 'pendentes'; $enviados = Join-Path $pastaCnpj 'enviados'
    New-Item -ItemType Directory -Force $pend, $enviados | Out-Null
    $arquivos = @(Get-ChildItem $pend -Filter *.xml | Sort-Object Name)
    $estado = Get-Estado $pastaCnpj
    $manifestar = @()
    for ($i = 0; $i -lt [Math]::Max(1, $arquivos.Count); $i += 20) {
      $parte = @($arquivos | Select-Object -Skip $i -First 20)
      $docs = @($parte | ForEach-Object { Read-Documento $_.FullName })
      $r = Invoke-Sistema ([ordered]@{ acao = 'docs'; cnpj = $c; ult_nsu = $estado.ultNSU; max_nsu = $estado.maxNSU; docs = [object[]]$docs })
      foreach ($a in $parte) { Move-Item $a.FullName (Join-Path $enviados $a.Name) -Force }
      if ($r.manifestar) { $manifestar = @($r.manifestar) }
    }
    if ($arquivos.Count) { Write-Registro "$c : $($arquivos.Count) documento(s) enviado(s) ao sistema." }
    if ($manifestar.Count) {
      $res = @(Send-Ciencia $c $manifestar $cert)
      Invoke-Sistema ([ordered]@{ acao = 'ciencia'; cnpj = $c; resultados = [object[]]$res }) | Out-Null
      $ok = @($res | Where-Object { $_.cstat -in '135', '136', '573' }).Count
      Write-Registro "$c : ciência registrada em $ok de $($manifestar.Count) nota(s)."
    }
  } catch {
    Write-Registro "$c : ERRO $($_.Exception.Message)"
    if (-not $Teste) { try { Invoke-Sistema ([ordered]@{ acao = 'erro'; cnpj = $c; erro = $_.Exception.Message.Substring(0, [Math]::Min(500, $_.Exception.Message.Length)) }) | Out-Null } catch {} }
  }
}
if (-not $algum) { Write-Registro 'Nenhum certificado A1 da empresa encontrado neste computador.' }
