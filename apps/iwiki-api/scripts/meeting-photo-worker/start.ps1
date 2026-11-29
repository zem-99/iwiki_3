$ErrorActionPreference='Stop'
$bundle='C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt\dependencies'
$env:IWIKI_NODE=Join-Path $bundle 'node\bin\node.exe'
$env:NODE_PATH=Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..')) 'node_modules'
$env:PYTHONUTF8='1'
$env:PYTHONDONTWRITEBYTECODE='1'
$env:Path=(Join-Path $bundle 'native\libheif\libheif\bin')+';'+(Join-Path $bundle 'native\poppler\Library\bin')+';'+$env:Path
$env:IWIKI_POWERSHELL=Join-Path $bundle 'native\powershell\pwsh.exe'
& (Join-Path $bundle 'python\python.exe') -u (Join-Path $PSScriptRoot 'server.py')
exit $LASTEXITCODE
