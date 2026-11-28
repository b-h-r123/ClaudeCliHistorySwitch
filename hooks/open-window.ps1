param(
  [Parameter(Mandatory = $true)][string]$Cwd,
  [Parameter(Mandatory = $true)][string]$Id
)

try {
  $cmd = Get-Command claude -ErrorAction Stop
  Start-Process -FilePath $cmd.Source -ArgumentList '--resume', $Id -WorkingDirectory $Cwd
  exit 0
} catch {
  exit 1
}
