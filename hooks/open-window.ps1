param(
  [Parameter(Mandatory = $true)][string]$Cwd,
  [Parameter(Mandatory = $true)][string]$Id
)

try {
  $cmd = Get-Command claude -ErrorAction Stop
  $process = Start-Process -FilePath $cmd.Source -ArgumentList '--resume', $Id -WorkingDirectory $Cwd -PassThru
  Start-Sleep -Milliseconds 1500
  if ($process.HasExited) { exit 1 }
  exit 0
} catch {
  exit 1
}
