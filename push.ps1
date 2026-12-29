$ErrorActionPreference = "Continue"
$env:GIT_TERMINAL_PROMPT = "0"
$env:GCM_INTERACTIVE = "never"
Set-Location "C:\Users\ricar\restaurantos-push"
$log = "C:\Users\ricar\restaurantos-push\push.log"
"inicio=" + (Get-Date -Format o) | Out-File $log -Encoding utf8
git push origin main *>> $log
"push_exit=" + $LASTEXITCODE >> $log
git ls-remote origin main *>> $log
"fim=" + (Get-Date -Format o) >> $log
