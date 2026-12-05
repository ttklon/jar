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
    // Tauri patches only the first full UNK marker to NSS for an NSIS bundle,
    // then restores the unpatched build output. All other bytes must match.
    public static bool MatchesNsis(byte[] built, byte[] installed) {
        byte[] token = System.Text.Encoding.ASCII.GetBytes("__TAURI_BUNDLE_TYPE_VAR_UNK");
        if (built.Length != installed.Length) return false;
        int marker = -1;
        for (int i = 0; i <= built.Length - token.Length; i++) {
            int j = 0; while (j < token.Length && built[i + j] == token[j]) j++;
            if (j == token.Length) { marker = i; break; }
        }
        if (marker < 0) return false;
        int p = marker + token.Length - 3;
        for (int i = 0; i < built.Length; i++) {
            byte expected = i == p ? (byte)'N' : i == p + 1 || i == p + 2 ? (byte)'S' : built[i];
            if (installed[i] != expected) return false;
        }
        return true;
    }
    public static string Diff(string a, string b) {
        byte[] x = System.IO.File.ReadAllBytes(a), y = System.IO.File.ReadAllBytes(b);
        int count = 0, first = -1, last = -1;
        int n = Math.Min(x.Length, y.Length);
        for (int i = 0; i < n; i++) if (x[i] != y[i]) { if (first < 0) first = i; last = i; count++; }
        string sample = first < 0 ? "none" : BitConverter.ToString(x, first, Math.Min(16, n - first)) + "/" + BitConverter.ToString(y, first, Math.Min(16, n - first));
        return "built_bytes=" + x.Length + " installed_bytes=" + y.Length + " changed=" + count + " first=" + first + " last=" + last + " sample=" + sample;
    }
}
'@
    # Verify the comparison itself: one marker patch passes; other changes fail.
    $testRaw = [Text.Encoding]::ASCII.GetBytes('pre__TAURI_BUNDLE_TYPE_VAR_UNKpost__TAURI_BUNDLE_TYPE_VAR_UNK')
    $testGood = [Text.Encoding]::ASCII.GetBytes('pre__TAURI_BUNDLE_TYPE_VAR_NSSpost__TAURI_BUNDLE_TYPE_VAR_UNK')
    $testWrong = [Text.Encoding]::ASCII.GetBytes('pre__TAURI_BUNDLE_TYPE_VAR_NSSpost__TAURI_BUNDLE_TYPE_VAR_NSS')
    if (-not [InstalledWindowNative]::MatchesNsis($testRaw, $testGood) -or
        [InstalledWindowNative]::MatchesNsis($testRaw, $testWrong) -or
        [InstalledWindowNative]::MatchesNsis($testRaw, $testRaw) -or
        [InstalledWindowNative]::MatchesNsis([Text.Encoding]::ASCII.GetBytes('none'), [Text.Encoding]::ASCII.GetBytes('none'))) {
        throw 'NSIS binary comparison self-test failed'
    }
    if (@(Get-Process -Name 'zshelper' -ErrorAction SilentlyContinue).Count -gt 0) { throw 'Previous ZShelper process exists' }
    New-Item -ItemType Directory -Path $root | Out-Null
    $setup = (Resolve-Path -LiteralPath $Installer).Path
    $install = Start-Process -FilePath $setup -ArgumentList @('/S', "/D=$target") -Wait -PassThru
    if ($install.ExitCode -ne 0) { throw "Installer exit code $($install.ExitCode)" }
    $exe = Join-Path $target 'zshelper.exe'
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Installed executable not found' }
    if ($Label -eq 'released') {
        Log "INFO released installed executable sha256=$((Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash)"
    }
    if ($Label -eq 'candidate') {
        $built = (Get-FileHash -Algorithm SHA256 -LiteralPath 'src-tauri/target/release/zshelper.exe').Hash
        $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash
        Log "INFO candidate hashes built=$built installed=$actual"
        $mismatch = -not [InstalledWindowNative]::MatchesNsis(
            [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath 'src-tauri/target/release/zshelper.exe').Path),
            [IO.File]::ReadAllBytes($exe)
        )
        if (-not $mismatch) { Log 'PASS candidate binary matches built executable with expected NSIS marker' }
        if ($mismatch) {
            $diff = [InstalledWindowNative]::Diff((Resolve-Path -LiteralPath 'src-tauri/target/release/zshelper.exe').Path, $exe)
            Log "INFO candidate binary differences $diff"
            Log "INFO candidate installer=$([IO.Path]::GetFileName($setup)) sha256=$((Get-FileHash -Algorithm SHA256 -LiteralPath $setup).Hash)"
        }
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
            } catch [System.Windows.Automation.ElementNotAvailableException] { }
        }
        try {
            $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
                [System.Windows.Automation.TreeScope]::Children,
                [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $proc.Id))
            foreach ($candidate in $windows) {
                if ($candidate.Current.IsOffscreen) { continue }
                # Released baseline may use the old main window; candidate must use the new panel.
                if ($Label -eq 'candidate' -and $candidate.Current.Name -ne ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('WlNoZWxwZXIg4oCUINC00LjQsNC70L7Qsw==')))) { continue }
                $field = $candidate.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $entryCondition)
                if ($null -ne $field -and -not $field.Current.IsOffscreen -and $field.Current.BoundingRectangle.Width -gt 0) {
                    if (-not $clicked) { Log "INFO $Label conversation opened without welcome (existing profile)" }
                    $ready = $true; break
                }
            }
        } catch [System.Windows.Automation.ElementNotAvailableException] { }
        if ($ready) { break }
        Start-Sleep -Milliseconds 250
    }
    if (-not $ready) {
        try {
            if ($proc.MainWindowHandle -ne [IntPtr]::Zero) {
                $win = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
                if ($null -ne $win) {
                    $all = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
                    $names = @($all | ForEach-Object { $_.Current.Name } | Where-Object { $_ } | Select-Object -First 35)
                    $bytes = [Text.Encoding]::UTF8.GetBytes(($names -join ' | '))
                    Log "INFO $Label UIA names base64=$([Convert]::ToBase64String($bytes))"
                }
            }
        } catch { Log "INFO $Label UIA details unavailable: $($_.Exception.Message)" }
        throw 'No visible conversation entry after installation'
    }
    if ($mismatch) { throw 'Installed executable differs from build' }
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
                    $thumbnail = $bitmap.GetThumbnailImage(240, [int](240 * $height / $width), $null, [IntPtr]::Zero)
                    try {
                        $stream = [IO.MemoryStream]::new()
                        try { $thumbnail.Save($stream, [System.Drawing.Imaging.ImageFormat]::Jpeg); $encoded = [Convert]::ToBase64String($stream.ToArray()) } finally { $stream.Dispose() }
                        if ($encoded.Length -lt 20000) { Set-Content -LiteralPath (Join-Path (Get-Location) "installed-$Label-thumbnail.txt") -Value $encoded -NoNewline -Encoding ascii }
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
