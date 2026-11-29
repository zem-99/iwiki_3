param([Parameter(Mandatory=$true)][string]$InputFile,[Parameter(Mandatory=$true)][string]$OutputFile,
      [ValidateSet('Wps','Word')][string]$Engine='Wps')
$ErrorActionPreference='Stop'
$processName = if ($Engine -eq 'Word') { 'WINWORD' } else { 'wps' }
$programName = if ($Engine -eq 'Word') { 'Word.Application' } else { 'KWPS.Application' }
$wasOpen=[bool](Get-Process $processName -ErrorAction SilentlyContinue)
$app=$null
$doc=$null
try {
    $app=New-Object -ComObject $programName
    if(-not $wasOpen){try{$app.DisplayAlerts=0;$app.Visible=$false}catch{}}
    $doc=$app.Documents.Open($InputFile,$false,$true)
    try{$doc.ExportAsFixedFormat($OutputFile,17)}
    catch{$doc.SaveAs($OutputFile,17)}
    if(-not(Test-Path -LiteralPath $OutputFile)){throw 'PDF conversion produced no file'}
} finally {
    if($null -ne $doc){$doc.Close(0);[void][Runtime.InteropServices.Marshal]::ReleaseComObject($doc)}
    if($null -ne $app){
        if(-not $wasOpen){$app.Quit()}
        [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app)
    }
}
