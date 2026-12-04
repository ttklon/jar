# CI ONLY: installs an NSIS package on a disposable Windows runner and exercises
# its real WebView. A successful UIA check does not prove GPU output on all PCs.
param(
    [Parameter(Mandatory=$true)][string]$Installer,
    [Parameter(Mandatory=$true)][ValidateSet('released','candidate')][string]$Label
)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:RUNNER_TEMP ('zshelper-installed-' + $Label + '-' + [Guid]::NewGuid().ToString('N'))
$log = Join-Path (Get-Location) ("installed-$Label.log")
$proc = $null
$target = Join-Path $root 'app'
function Log([string]$message) { Write-Host $message; Add-Content -LiteralPath $log -Value $message -Encoding UTF8 }
try {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    Add-Type -AssemblyName System.Drawing
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class InstalledWindowNative {
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
}
'@
    if (@(Get-Process -Name 'zshelper' -ErrorAction SilentlyContinue).Count -gt 0) { throw 'Previous ZShelper process exists' }
    New-Item -ItemType Directory -Path $root | Out-Null
    $setup = (Resolve-Path -LiteralPath $Installer).Path
    $install = Start-Process -FilePath $setup -ArgumentList @('/S', "/D=$target") -Wait -PassThru
    if ($install.ExitCode -ne 0) { throw "Installer exit code $($install.ExitCode)" }
    $exe = Join-Path $target 'zshelper.exe'
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Installed executable not found' }
    if ($Label -eq 'candidate') {
        $built = (Get-FileHash -Algorithm SHA256 -LiteralPath 'src-tauri/target/release/zshelper.exe').Hash
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash -ne $built) { throw 'Installed executable differs from build' }
    }
    $roaming = Join-Path $root 'roaming'; $local = Join-Path $root 'local'
    New-Item -ItemType Directory -Path $roaming, $local | Out-Null
    $psi = [Diagnostics.ProcessStartInfo]::new()
    $psi.FileName = $exe; $psi.WorkingDirectory = $target; $psi.UseShellExecute = $false
    $psi.Environment['APPDATA'] = $roaming; $psi.Environment['LOCALAPPDATA'] = $local
    $proc = [Diagnostics.Process]::Start($psi)
    $welcome = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('0Jog0YDQsNC30LPQvtCy0L7RgNGD'))
    $entry = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('0KPRgdC70YvRiNCw0Ls='))
    $welcomeCondition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $welcome)
    $entryCondition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $entry)
    $clock = [Diagnostics.Stopwatch]::StartNew(); $clicked = $false; $ready = $false
    while ($clock.Elapsed.TotalSeconds -lt 45) {
        $proc.Refresh()
        if ($proc.HasExited) { throw "App exited with code $($proc.ExitCode)" }
        if ($proc.MainWindowHandle -ne [IntPtr]::Zero -and [InstalledWindowNative]::IsWindowVisible($proc.MainWindowHandle)) {
            try {
                $win = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
                if ($null -ne $win -and -not $clicked) {
                    $button = $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $welcomeCondition)
                    if ($null -ne $button -and -not $button.Current.IsOffscreen) {
                        $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
                        $clicked = $true
                        Log "PASS $Label installed welcome"
                    }
                }
                if ($null -ne $win -and $clicked) {
                    $field = $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $entryCondition)
                    if ($null -ne $field -and -not $field.Current.IsOffscreen -and $field.Current.BoundingRectangle.Width -gt 0) { $ready = $true; break }
                }
            } catch [System.Windows.Automation.ElementNotAvailableException] { }
        }
        Start-Sleep -Milliseconds 250
    }
    if (-not $ready) { throw 'No visible conversation entry after installation' }
    # Welcome and entry are only rendered after registry_snapshot IPC completes.
    Log "PASS $Label installed UI and registry IPC elapsed_ms=$($clock.ElapsedMilliseconds)"
    Start-Sleep -Seconds 5
} catch {
    Log "FAIL $Label installed window: $($_.Exception.Message)"
    $failed = $true
} finally {
    if ($null -ne $proc) {
        $proc.Refresh()
        if (-not $proc.HasExited -and $proc.MainWindowHandle -ne [IntPtr]::Zero) {
            try {
                $rect = [InstalledWindowNative+Rect]::new()
                if (-not [InstalledWindowNative]::GetWindowRect($proc.MainWindowHandle, [ref]$rect)) { throw 'GetWindowRect failed' }
                $width = $rect.Right - $rect.Left; $height = $rect.Bottom - $rect.Top
                if ($width -le 0 -or $height -le 0 -or $width -gt 4096 -or $height -gt 4096) { throw 'Invalid window rectangle' }
                $bitmap = [System.Drawing.Bitmap]::new($width, $height)
                try {
                    $g = [System.Drawing.Graphics]::FromImage($bitmap)
                    try { $g.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $bitmap.Size) } finally { $g.Dispose() }
                    $bitmap.Save((Join-Path (Get-Location) "installed-$Label.png"), [System.Drawing.Imaging.ImageFormat]::Png)
                    # A small, clean-runner-only thumbnail in an annotation permits inspection
                    # when the CI artifact store cannot be reached. Not a visual pass/fail.
                    $thumbnail = $bitmap.GetThumbnailImage(480, [int](480 * $height / $width), $null, [IntPtr]::Zero)
                    try {
                        $stream = [IO.MemoryStream]::new()
                        try { $thumbnail.Save($stream, [System.Drawing.Imaging.ImageFormat]::Jpeg); $encoded = [Convert]::ToBase64String($stream.ToArray()) } finally { $stream.Dispose() }
                        if ($encoded.Length -lt 50000) { Set-Content -LiteralPath (Join-Path (Get-Location) "installed-$Label-thumbnail.txt") -Value $encoded -NoNewline -Encoding ascii }
                    } finally { $thumbnail.Dispose() }
                } finally { $bitmap.Dispose() }
                Log "INFO $Label screenshot captured, not automatically validated"
            } catch { Log "INFO $Label screenshot unavailable: $($_.Exception.Message)" }
        }
        if (-not $proc.HasExited) { $proc.Kill($true); $proc.WaitForExit() }
        $proc.Dispose()
    }
    $uninstaller = Get-ChildItem -LiteralPath $target -Filter '*uninstall*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($uninstaller) {
        try { $remove = Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -Wait -PassThru; Log "INFO $Label uninstaller exit=$($remove.ExitCode)" } catch { Log "INFO $Label uninstall failed: $($_.Exception.Message)" }
    }
    if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
}
if ($failed) { exit 1 }
