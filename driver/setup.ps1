# Installs or removes the virtual display driver. Runs as administrator, started from Homecast.
param([ValidateSet('install','remove')][string]$Action)
$ErrorActionPreference = 'Stop'
$home2 = Join-Path $env:ProgramFiles 'Homecast Display Driver'
$conf = 'HKLM:\SOFTWARE\MikeTheTech\VirtualDisplayDriver'
$mark = 'HKLM:\SOFTWARE\Homecast'
$hwid = 'Root\MttVDD'
$guid = '4D36E968-E325-11CE-BFC1-08002BE10318'

function Log([string]$Text) {
    try { Add-Content -Path (Join-Path $home2 'setup.log') -Value "$(Get-Date -Format s) $Text" } catch { }
}

function Nefcon([string]$Line) {
    $p = Start-Process -FilePath (Join-Path $home2 'nefconw.exe') -ArgumentList $Line -WorkingDirectory $home2 -Wait -PassThru -WindowStyle Hidden
    Log "nefcon $($Line.Split(' ')[0]) returned $($p.ExitCode)"
    return $p.ExitCode
}

if ($Action -eq 'install') {
    # Someone else's copy of this driver is left alone; Homecast can use its displays.
    $there = Get-PnpDevice -Class Display -PresentOnly -ErrorAction SilentlyContinue | Where-Object {
        (Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName 'DEVPKEY_Device_HardwareIds' -ErrorAction SilentlyContinue).Data -contains $hwid }
    if ($there) { exit 10 }
    $made = $false
    try {
        New-Item -ItemType Directory -Force -Path $home2 | Out-Null
        foreach ($f in 'MttVDD.inf','MttVDD.cat','MttVDD.dll','nefconw.exe','vdd_settings.xml','setup.ps1','LICENSES.txt') {
            Copy-Item -Force (Join-Path $PSScriptRoot $f) (Join-Path $home2 $f)
        }
        # Checked after copying to a folder that only administrators can change.
        foreach ($f in 'MttVDD.dll','MttVDD.cat','nefconw.exe') {
            if ((Get-AuthenticodeSignature (Join-Path $home2 $f)).Status -ne 'Valid') { exit 11 }
        }
        New-Item -Force -Path $conf | Out-Null
        Set-ItemProperty -Path $conf -Name VDDPATH -Value $home2
        New-Item -Force -Path $mark | Out-Null
        Set-ItemProperty -Path $mark -Name DisplayDriver -Value $home2
        $made = $true
        $code = Nefcon "--create-device-node --class-name Display --class-guid $guid --hardware-id $hwid"
        if ($code -notin 0, 3010) { throw "create $code" }
        $code = Nefcon "--install-driver --inf-path `"$home2\MttVDD.inf`""
        if ($code -notin 0, 3010) { throw "install $code" }
        exit $code
    } catch {
        Log "failed: $_"
        if ($made) {
            Nefcon "--remove-device-node --class-guid $guid --hardware-id $hwid" | Out-Null
            Remove-Item -Force -Recurse $conf, $mark -ErrorAction SilentlyContinue
        }
        exit 12
    }
}

if ($Action -eq 'remove') {
    if (-not (Test-Path $mark)) { exit 0 }
    Nefcon "--remove-device-node --class-guid $guid --hardware-id $hwid" | Out-Null
    Nefcon "--uninstall-driver --inf-path `"$home2\MttVDD.inf`"" | Out-Null
    Remove-Item -Force -Recurse $conf, $mark -ErrorAction SilentlyContinue
    Remove-Item -Force -Recurse $home2 -ErrorAction SilentlyContinue
    exit 0
}
