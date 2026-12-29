# CrimeTimeSnacks WEEKLY EPISODE (Mondays 08:00, scheduled). Drafts the next
# case from automation/cases.json, checks every claim against that episode's own
# research notes, voices it, renders the art and the Instagram kit, publishes and
# pushes, then messages Cory on Telegram.
#
# Publishing is automatic, and the gate is episode-verify.mjs, not a human tick:
# an episode goes out only if every claim on its list is carried by the notes.
# Anything held blocks the publish and the held claims are in the Telegram message
# and in the draft's fact-check.md. Add -NoPublish to build without publishing.
#
# Native commands run through cmd /c so Windows PowerShell 5.1 never sees their
# stderr (it would turn a harmless stderr line into a fatal error). See cts-content.ps1.
param([switch]$NoPublish, [switch]$Detached)

# The task opens a console window on the desktop, and closing that window ends everything
# attached to it (exit 0xC000013A, no log line). It took the Yingying Zhang run on 2026-12-28,
# seven paragraphs in, and two Murdaugh runs in September. So the work runs in a second
# PowerShell with a hidden console of its own, and this one only waits for it: the window can
# be closed and the episode carries on.
if (-not $Detached) {
    $again = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"", "-Detached")
    if ($NoPublish) { $again += "-NoPublish" }
    $child = Start-Process powershell -ArgumentList $again -WindowStyle Hidden -PassThru
    $null = $child.Handle   # keeps ExitCode readable after it ends
    $child.WaitForExit()
    exit $child.ExitCode
}
$repo = "D:\dev\github\crimetime"
$log  = Join-Path $repo "automation\cron\cron.log"
Set-Location $repo
Add-Content -Path $log -Value "$(Get-Date -Format o)  EPISODE START" -Encoding UTF8

# The network is not always up when the task fires, and a job that does not wait for it
# loses the whole run. See wait-for-network.ps1.
$netHelper = Join-Path $PSScriptRoot "wait-for-network.ps1"
if (Test-Path $netHelper) { . $netHelper; $null = Wait-ForNetwork -MaxSeconds 600 -LogPath $log }
$flag = if ($NoPublish) { "--no-publish" } else { "" }
cmd /c "node automation\episode-weekly.mjs $flag >> ""$log"" 2>&1"
# Capture it before Add-Content, which clobbers $LASTEXITCODE, and hand it back to Task
# Scheduler. This used to always exit 0: the run that lost the 2026-09-21 episode is recorded
# in the task history as Last Result 0, so nothing but cron.log knew it had failed.
$code = $LASTEXITCODE
if ($code -eq 0) {
    Add-Content -Path $log -Value "$(Get-Date -Format o)  EPISODE OK" -Encoding UTF8
} elseif ($code -eq 3) {
    # Held: a claim or the audio after the render, or the script before it (unsupported claims,
    # length, repetition), which needs a text edit. Not a crash, not a success.
    Add-Content -Path $log -Value "$(Get-Date -Format o)  EPISODE HELD  not published (read the lines above)" -Encoding UTF8
    exit $code
} else {
    Add-Content -Path $log -Value "$(Get-Date -Format o)  EPISODE ERROR  node exited $code (read the lines above)" -Encoding UTF8
    exit $code
}
