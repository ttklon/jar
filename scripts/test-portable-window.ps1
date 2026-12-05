# Automated UI Automation check on an ephemeral Windows runner, not human acceptance.
# Uses the portable ZIP built in this job; no downloads, microphone or actions.
$ErrorActionPreference = 'Stop'
$log = Join-Path (Get-Location) 'portable-window-check.log'
function Log([string]$message) {
    Write-Host $message
    Add-Content -LiteralPath $log -Value $message -Encoding UTF8
}
$root = Join-Path $env:RUNNER_TEMP ('zshelper-portable-ui-' + [Guid]::NewGuid().ToString('N'))
$proc = $null
try {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PortableWindowNative {
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out Rect rect);
}
'@
    if (@(Get-Process -Name 'zshelper' -ErrorAction SilentlyContinue).Count -ne 0) {
        throw 'A ZShelper instance already exists; cannot identify the portable window.'
    }
    New-Item -ItemType Directory -Path $root | Out-Null
    $extract = Join-Path $root 'package'
    $appdata = Join-Path $root 'roaming'
    $localdata = Join-Path $root 'local'
    New-Item -ItemType Directory -Path $appdata, $localdata | Out-Null
    Expand-Archive -LiteralPath 'dist/zshelper-portable.zip' -DestinationPath $extract
    $exe = Join-Path $extract 'zshelper.exe'
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Portable ZIP has no zshelper.exe.' }
    $expected = (Get-FileHash -Algorithm SHA256 -LiteralPath 'src-tauri/target/release/zshelper.exe').Hash
    $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash
    if ($actual -ne $expected) { throw 'Portable executable does not match the built executable.' }
    $psi = [Diagnostics.ProcessStartInfo]::new()
    $psi.FileName = $exe
    $psi.WorkingDirectory = $extract
    $psi.UseShellExecute = $false
    $psi.Environment['APPDATA'] = $appdata
    $psi.Environment['LOCALAPPDATA'] = $localdata
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $proc = [Diagnostics.Process]::Start($psi)
    if ($null -eq $proc) { throw 'Starting portable executable returned no process.' }
    $name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('0KPRgdC70YvRiNCw0Ls='))
    $welcomeName = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('0Jog0YDQsNC30LPQvtCy0L7RgNGD'))
    $welcomeCondition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $welcomeName)
    $nameCondition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $name)
    function VisibleWindow {
        $proc.Refresh()
        if ($proc.HasExited) { throw "Portable process exited early with code $($proc.ExitCode)." }
        $handle = $proc.MainWindowHandle
        return ($handle -ne [IntPtr]::Zero -and [PortableWindowNative]::IsWindowVisible($handle))
    }
    function VisibleEntry {
        $proc.Refresh()
        if ($proc.HasExited) { throw "Portable process exited early with code $($proc.ExitCode)." }
        try {
            $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
                [System.Windows.Automation.TreeScope]::Children,
                [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $proc.Id))
            foreach ($window in $windows) {
                if ($window.Current.IsOffscreen) { continue }
                # The candidate must be a separate native dialog window, not setup.
                if ($window.Current.Name -ne ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('WlNoZWxwZXIg4oCUINC00LjQsNC70L7Qsw==')))) { continue }
                $entry = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $nameCondition)
                if ($null -ne $entry -and -not $entry.Current.IsOffscreen -and $entry.Current.BoundingRectangle.Width -gt 0) { return $true }
            }
        } catch [System.Windows.Automation.ElementNotAvailableException] { }
        return $false
    }
    # Fresh profile: move from the welcome screen into the actual conversation.
    # Do not write localStorage or accept a hidden input as evidence of a working UI.
    $ready = $false
    $welcomeStarted = $false
    while ($clock.Elapsed.TotalSeconds -lt 20) {
        if ($welcomeStarted -and (VisibleEntry)) { $ready = $true; break }
        if (-not $welcomeStarted -and (VisibleWindow)) {
            try {
                $window = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
                $button = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $welcomeCondition)
                if ($null -ne $button -and -not $button.Current.IsOffscreen) {
                    $pattern = $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
                    $pattern.Invoke()
                    $welcomeStarted = $true
                    Log 'PASS portable-welcome-invoked'
                }
            } catch [System.Windows.Automation.ElementNotAvailableException] { }
        }
        Start-Sleep -Milliseconds 250
    }
    if (-not $ready -or $clock.Elapsed.TotalSeconds -gt 20) {
        throw 'A visible window with the accessible entry was not found within 20 seconds.'
    }
    $readyMs = $clock.ElapsedMilliseconds
    Log "PASS portable-ui-ready elapsed_ms=$readyMs"
    $until = $clock.Elapsed.TotalSeconds + 30
    while ($clock.Elapsed.TotalSeconds -lt $until) {
        Start-Sleep -Milliseconds 500
        if (-not (VisibleEntry)) { throw 'Portable process or conversation panel disappeared during the 30-second observation.' }
    }
    if (-not (VisibleEntry)) { throw 'Accessible entry was not visible at the end of the 30-second observation.' }
    Log "PASS portable-ui-survived observation_seconds=30 elapsed_ms=$($clock.ElapsedMilliseconds)"
    Log 'Scope: Windows runner, UI Automation; not human observation, installation, speech or real actions.'
} catch {
    Log "FAIL portable-ui $($_.Exception.Message)"
    exit 1
} finally {
    if ($null -ne $proc) {
        $proc.Refresh()
        if (-not $proc.HasExited -and $proc.MainWindowHandle -ne [IntPtr]::Zero) {
            # Additional, best-effort visual evidence from the ephemeral CI desktop. A
            # screenshot may be blank on a locked/headless runner: never treat its
            # existence (or UI Automation success) as proof of correct user rendering.
            try {
                Add-Type -AssemblyName System.Drawing
                $rect = [PortableWindowNative+Rect]::new()
                if (-not [PortableWindowNative]::GetWindowRect($proc.MainWindowHandle, [ref]$rect)) { throw 'GetWindowRect failed' }
                $width = $rect.Right - $rect.Left
                $height = $rect.Bottom - $rect.Top
                if ($width -le 0 -or $height -le 0 -or $width -gt 4096 -or $height -gt 4096) { throw 'Invalid window rectangle' }
                $bitmap = [System.Drawing.Bitmap]::new($width, $height)
                try {
                    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
                    try { $graphics.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $bitmap.Size) } finally { $graphics.Dispose() }
                    $bitmap.Save((Join-Path (Get-Location) 'portable-window.png'), [System.Drawing.Imaging.ImageFormat]::Png)
                } finally { $bitmap.Dispose() }
                Log 'INFO portable screenshot captured; visual content not validated'
            } catch { Log "INFO portable screenshot unavailable: $($_.Exception.Message)" }
        }
        if (-not $proc.HasExited) { $proc.Kill($true); $proc.WaitForExit() }
        $proc.Dispose()
    }
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
}
