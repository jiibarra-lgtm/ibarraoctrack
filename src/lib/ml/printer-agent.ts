/**
 * Instalador del agente de impresión de etiquetas para Windows (un solo archivo .cmd, doble clic).
 * Deja en %LOCALAPPDATA%\EtiquetasML: SumatraPDF (imprime PDF sin abrir nada), el agente y un registro.
 * Arranca solo al prender la PC, oculto. No hace falta Chrome ni dejar nada abierto.
 */
export function printerInstaller(base: string, token: string) {
  if (!/^[0-9a-f]{64}$/.test(token) || !/^https:\/\/[\w.-]+$/.test(base)) throw new Error("Datos inválidos");

  const agent = String.raw`# Agente de impresion de etiquetas de Mercado Libre (OC Track). No tocar: lo genero la app.
$ErrorActionPreference = 'Continue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$base = '__BASE__'
$tok = '__TOKEN__'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$sum = Join-Path $dir 'SumatraPDF.exe'
$log = Join-Path $dir 'registro.txt'
function Log($m) {
  Add-Content -Path $log -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m)
  if ((Get-Item $log).Length -gt 1MB) { $t = Get-Content $log -Tail 300; Set-Content -Path $log -Value $t }
}
# una sola copia andando
$mtx = New-Object System.Threading.Mutex($false, 'Local\EtiquetasML')
if (-not $mtx.WaitOne(0)) { exit }
Log 'Agente iniciado'
$h = @{ Authorization = "Bearer $tok" }
while ($true) {
  $wait = 60
  try {
    $f = Join-Path $dir 'hoja.pdf'
    if (Test-Path $f) { Remove-Item $f -Force }
    $r = Invoke-WebRequest -Uri "$base/api/ml/etiquetas/agente?pc=$env:COMPUTERNAME" -Headers $h -UseBasicParsing -TimeoutSec 170 -OutFile $f -PassThru
    $nx = (@($r.Headers['X-Next']) -join '')
    if ($nx -match '^\d+$') { $wait = [int]$nx }
    if ($r.StatusCode -eq 200 -and (Test-Path $f) -and (Get-Item $f).Length -gt 500) {
      $ids = (@($r.Headers['X-Shipments']) -join '')
      $p = Start-Process -FilePath $sum -ArgumentList @('-print-to-default', '-silent', '-print-settings', 'noscale', ('"' + $f + '"')) -Wait -PassThru -WindowStyle Hidden
      if ($p.ExitCode -eq 0) {
        Invoke-RestMethod -Uri "$base/api/ml/etiquetas/agente" -Method Post -Headers $h -ContentType 'application/json' -Body (@{ ids = $ids } | ConvertTo-Json) | Out-Null
        Log "Impresas: $ids"
      } else { Log "No se pudo imprimir (SumatraPDF codigo $($p.ExitCode)). Revisa que haya una impresora predeterminada."; $wait = 120 }
    }
  } catch {
    $code = 0
    try { $code = [int]$_.Exception.Response.StatusCode } catch {}
    Log "Error: $($_.Exception.Message)"
    if ($code -eq 401) { Log 'El token no va mas: baja el instalador de nuevo desde la app.'; $wait = 1800 } else { $wait = 120 }
  }
  Start-Sleep -Seconds $wait
}
`.replace("__BASE__", base).replace("__TOKEN__", token);

  const install = String.raw`$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$dir = Join-Path $env:LOCALAPPDATA 'EtiquetasML'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Write-Host ''
Write-Host '  Impresion automatica de etiquetas de Mercado Libre' -ForegroundColor Cyan
Write-Host ''
# si ya habia uno andando, se para
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*EtiquetasML*agente.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
$sum = Join-Path $dir 'SumatraPDF.exe'
if (-not (Test-Path $sum)) {
  Write-Host '  Bajando SumatraPDF (imprime los PDF sin abrir ninguna ventana)...'
  $url = if ([Environment]::Is64BitOperatingSystem) { 'https://www.sumatrapdfreader.org/dl/rel/3.5.2/SumatraPDF-3.5.2-64.exe' } else { 'https://www.sumatrapdfreader.org/dl/rel/3.5.2/SumatraPDF-3.5.2.exe' }
  Invoke-WebRequest -Uri $url -OutFile $sum -UseBasicParsing
}
$agent = Join-Path $dir 'agente.ps1'
Set-Content -Path $agent -Value $AGENT -Encoding UTF8
# lanzador oculto (sin ventana negra)
$vbs = Join-Path $dir 'iniciar.vbs'
Set-Content -Path $vbs -Value ('CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""' + $agent + '""", 0, False') -Encoding ASCII
# que arranque solo al prender la PC
$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Etiquetas ML.lnk'))
$lnk.TargetPath = 'wscript.exe'
$lnk.Arguments = '"' + $vbs + '"'
$lnk.Save()
Start-Process -FilePath 'wscript.exe' -ArgumentList ('"' + $vbs + '"')
$pr = Get-CimInstance Win32_Printer | Where-Object { $_.Default } | Select-Object -First 1
Write-Host ''
Write-Host '  LISTO. Ya esta andando y arranca solo cada vez que prendas la PC.' -ForegroundColor Green
if ($pr) { Write-Host ('  Imprime en: ' + $pr.Name + ' (la impresora predeterminada de Windows)') } else { Write-Host '  OJO: no hay impresora predeterminada. Elegi una en Configuracion > Impresoras.' -ForegroundColor Yellow }
Write-Host ('  Registro de lo que imprime: ' + (Join-Path $dir 'registro.txt'))
Write-Host ''
`;

  // .cmd que se ejecuta a sí mismo con PowerShell (doble clic y listo)
  return [
    "@echo off",
    "title Etiquetas ML - instalador",
    `powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText('%~f0'); $AGENT=$s.Substring($s.LastIndexOf('#AGENTE#')+8, $s.LastIndexOf('#FIN-AGENTE#')-$s.LastIndexOf('#AGENTE#')-8); iex ($s.Substring($s.LastIndexOf('#INSTALAR#')+10))"`,
    "pause",
    "exit /b",
    "#AGENTE#",
    agent,
    "#FIN-AGENTE#",
    "#INSTALAR#",
    install,
  ].join("\n").replace(/\r?\n/g, "\r\n"); // Windows: fin de línea CRLF en todo el archivo
}
