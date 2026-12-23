# Controla la tarea programada que abre Ministros con Windows, sin ventana.
# La app corre con permisos normales. Solo registrar la tarea y configurar Tailscale requieren administrador.
param(
    [ValidateSet('Menu', 'Activar', 'Reiniciar', 'Detener', 'Quitar', 'Estado')]
    [string]$Accion = 'Menu',
    # Estos valores los envía el propio script cuando se abre como administrador.
    [switch]$Elevado,
    [string]$Cuenta,
    [string]$Node
)

$ErrorActionPreference = 'Stop'
$taskName = 'Ministros'
$target = 'http://127.0.0.1:3010'
$server = Split-Path -Parent $PSScriptRoot
$project = Split-Path -Parent $server
$database = Join-Path $server 'data\piloto-privado.sqlite'
$logFile = Join-Path $server 'data\ministros.log'
$runner = Join-Path $PSScriptRoot 'run-background.js'

function Test-App {
    try {
        $request = [Net.WebRequest]::Create("$target/api/health")
        $request.Proxy = $null
        $request.Timeout = 1500
        $request.GetResponse().Close()
        return $true
    } catch { return $false }
}

function Wait-App([bool]$running, [int]$seconds) {
    $deadline = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $deadline) {
        if ((Test-App) -eq $running) { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

function Show-Log {
    if (!(Test-Path -LiteralPath $logFile)) { return }
    Write-Host "`nÚltimas líneas de $logFile"
    Get-Content -LiteralPath $logFile -Tail 12 -Encoding UTF8 | ForEach-Object { Write-Host "  $_" }
}

# Comprueba la instalación antes de pedir permiso de administrador.
function Initialize-Project {
    $command = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$command) { throw 'No se encontró Node.js. Instala Node.js 24 y vuelve a intentarlo.' }
    $version = & $command.Source -p 'process.versions.node'
    if ([int]$version.Split('.')[0] -lt 24) { throw "Ministros requiere Node.js 24. Esta PC tiene la versión $version." }
    if (!(Test-Path -LiteralPath $database)) {
        throw "Falta la base de datos en $database.`nCierra Ministros en la otra PC y copia aquí su carpeta server\data completa."
    }
    if (!(Test-Path -LiteralPath (Join-Path $server '.env'))) {
        Write-Warning 'No existe server\.env. Sin la clave de Gemini, las imágenes se leen solo con Windows.'
    }

    foreach ($folder in $server, (Join-Path $project 'client')) {
        $installed = Join-Path $folder 'node_modules\.package-lock.json'
        $lock = Join-Path $folder 'package-lock.json'
        if ((Test-Path -LiteralPath $installed) -and
            (Get-Item -LiteralPath $installed -Force).LastWriteTime -ge (Get-Item -LiteralPath $lock).LastWriteTime) { continue }
        Write-Host "Instalando los paquetes de $folder"
        & npm.cmd --prefix $folder ci | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "No se pudieron instalar los paquetes de $folder." }
    }
    return (& $command.Source -p 'process.execPath')
}

function Invoke-Elevated([string]$action, [string]$nodePath) {
    $account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Accion $action -Elevado -Cuenta `"$account`""
    if ($nodePath) { $arguments += " -Node `"$nodePath`"" }
    Write-Host 'Acepta el aviso de Windows. El resultado aparece en la ventana que se abre.'
    try {
        Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -Verb RunAs -Wait
    } catch {
        throw 'No se aceptó el permiso de administrador. No se hizo ningún cambio.'
    }
}

function Get-Tailscale {
    $path = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
    if (!(Test-Path -LiteralPath $path)) { throw "No se encontró Tailscale en $path." }
    return $path
}

function Get-MinistrosTask {
    Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue
}

function Stop-Ministros {
    if (Get-MinistrosTask) {
        Stop-ScheduledTask -TaskName $taskName -TaskPath '\'
        # Windows ignora un arranque nuevo mientras el anterior sigue cerrándose.
        for ($i = 0; $i -lt 20 -and (Get-MinistrosTask).State -eq 'Running'; $i++) { Start-Sleep -Milliseconds 500 }
    }
    if (!(Wait-App $false 15)) {
        throw 'Ministros sigue abierto en el puerto 3010. Si abriste Iniciar-Ministros.cmd, cierra su ventana y repite.'
    }
}

function Start-Ministros {
    Start-ScheduledTask -TaskName $taskName -TaskPath '\'
    Write-Host 'Abriendo Ministros. Si hay cambios, primero se compilan.'
    if (Wait-App $true 150) { return }
    $result = (Get-ScheduledTaskInfo -TaskName $taskName -TaskPath '\').LastTaskResult
    Show-Log
    throw ('Ministros no respondió. Resultado de la tarea en Windows: 0x{0:X}.' -f $result)
}

function Enable-Ministros {
    $tailscale = Get-Tailscale
    $status = & $tailscale status --json --peers=false | Out-String | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or $status.BackendState -ne 'Running') { throw 'Conecta Tailscale en esta PC y vuelve a intentarlo.' }
    $hostname = "$($status.Self.DNSName)".TrimEnd('.')
    if (!$hostname.EndsWith('.ts.net')) { throw 'Tailscale no tiene un nombre .ts.net en esta PC.' }

    # No se reemplaza un enlace que publique otro programa.
    $serve = & $tailscale serve status --json | Out-String | ConvertFrom-Json
    $web = $serve.Web."${hostname}:443"
    if ($web -and $web.Handlers.'/'.Proxy -ne $target) {
        throw 'Tailscale ya publica otro programa en el puerto HTTPS 443. No se cambió nada.'
    }
    Stop-Ministros

    # S4U abre la app aunque nadie haya iniciado sesión y no guarda la contraseña de Windows.
    $task = @{
        TaskName    = $taskName
        TaskPath    = '\'
        Description = 'Abre la app Ministros sin ventana. Se controla con Ministros-Servidor.cmd.'
        Action      = New-ScheduledTaskAction -Execute $Node -Argument "`"$runner`" https://$hostname" -WorkingDirectory $project
        # El inicio de sesión sirve de respaldo si la tarea no pudo abrir con el equipo.
        Trigger     = (New-ScheduledTaskTrigger -AtStartup), (New-ScheduledTaskTrigger -AtLogOn)
        Principal   = New-ScheduledTaskPrincipal -UserId $Cuenta -LogonType S4U -RunLevel Limited
        Settings    = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
            -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
            -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1) -Priority 5
    }
    Register-ScheduledTask @task -Force | Out-Null
    Start-Ministros

    # Tailscale recuerda ambos ajustes al reiniciar: conectarse sin sesión de Windows y publicar el enlace.
    & $tailscale set --unattended=true
    if ($LASTEXITCODE -ne 0) { throw 'Ministros está abierto, pero Tailscale no aceptó conectarse sin sesión de Windows.' }
    & $tailscale funnel --bg --yes $target
    if ($LASTEXITCODE -ne 0) { throw 'Ministros está abierto, pero Tailscale no publicó el enlace.' }
    Write-Host "`nListo. Ministros abrirá solo con Windows, sin ventana: https://$hostname" -ForegroundColor Green
}

function Remove-Ministros {
    if (Get-MinistrosTask) {
        Stop-Ministros
        Unregister-ScheduledTask -TaskName $taskName -TaskPath '\' -Confirm:$false
        & (Get-Tailscale) funnel --https=443 off
        if ($LASTEXITCODE -ne 0) { throw 'Se quitó el arranque automático, pero Tailscale no cerró el enlace.' }
    }
    Write-Host 'El arranque automático está quitado. Puedes usar Iniciar-Ministros.cmd como antes.' -ForegroundColor Green
}

function Show-Status {
    if (Test-App) { Write-Host 'Ministros está funcionando.' -ForegroundColor Green }
    else { Write-Host 'Ministros está detenido.' -ForegroundColor Yellow }
    Show-Log
}

function Invoke-ElevatedAction {
    if ($Accion -ne 'Activar' -and $Accion -ne 'Quitar' -and !(Get-MinistrosTask)) {
        throw 'El arranque automático no está activado.'
    }
    switch ($Accion) {
        'Activar' { Enable-Ministros }
        'Reiniciar' { Stop-Ministros; Start-Ministros; Write-Host 'Ministros se reinició con los últimos cambios.' -ForegroundColor Green }
        'Detener' { Stop-Ministros; Write-Host 'Ministros está detenido. Volverá a abrir cuando inicies sesión o reinicies Windows.' -ForegroundColor Green }
        'Quitar' { Remove-Ministros }
    }
}

function Invoke-Action([string]$action) {
    switch ($action) {
        'Estado' { Show-Status }
        { $_ -in 'Activar', 'Reiniciar' } { Invoke-Elevated $action (Initialize-Project | Select-Object -Last 1) }
        { $_ -in 'Detener', 'Quitar' } { Invoke-Elevated $action }
    }
}

if ($Elevado) {
    try { Invoke-ElevatedAction } catch { Write-Host "`n$($_.Exception.Message)" -ForegroundColor Red }
    Read-Host "`nPulsa Enter para cerrar"
} elseif ($Accion -ne 'Menu') {
    Invoke-Action $Accion
} else {
    $options = @{ '1' = 'Activar'; '2' = 'Reiniciar'; '3' = 'Detener'; '4' = 'Quitar'; '5' = 'Estado' }
    while ($true) {
        Write-Host "`nMinistros en esta PC"
        Write-Host '  1. Activar el arranque automático sin ventana'
        Write-Host '  2. Reiniciar para aplicar cambios (después de git pull)'
        Write-Host '  3. Detener hasta el próximo inicio de sesión o reinicio de Windows'
        Write-Host '  4. Quitar el arranque automático'
        Write-Host '  5. Ver si funciona y los últimos mensajes'
        Write-Host '  0. Salir'
        $choice = (Read-Host 'Elige una opción').Trim()
        if ($choice -eq '0') { break }
        if (!$options.ContainsKey($choice)) { continue }
        try { Invoke-Action $options[$choice] } catch { Write-Host "`n$($_.Exception.Message)" -ForegroundColor Red }
    }
}
