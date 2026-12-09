param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$InputPaths
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$script:SignatureRegex = [regex]::new('<((?:[a-zA-Z0-9_-]+:)?)Signature\b[^>]*>[\s\S]*?<\/\1Signature>', [System.Text.RegularExpressions.RegexOptions]::Compiled)
$script:ChukySelfClosingRegex = [regex]::new('<CHUKYDONVI\b([^>]*)\/>', [System.Text.RegularExpressions.RegexOptions]::Compiled)
$script:ChukyPairedRegex = [regex]::new('<CHUKYDONVI\b([^>]*)>([\s\S]*?)<\/CHUKYDONVI>', [System.Text.RegularExpressions.RegexOptions]::Compiled)
$script:ClosingRootRegex = [regex]::new('<\/GIAMDINHHS>', ([System.Text.RegularExpressions.RegexOptions]::Compiled -bor [System.Text.RegularExpressions.RegexOptions]::IgnoreCase))

function Move-SignatureToChukyDonVi {
    param([string]$XmlContent)

    if ([string]::IsNullOrWhiteSpace($XmlContent)) {
        return @{ Changed = $false; Status = 'error'; Message = 'Nội dung XML rỗng hoặc không hợp lệ.'; Content = $XmlContent }
    }

    $pairedMatch = $script:ChukyPairedRegex.Match($XmlContent)
    if ($pairedMatch.Success -and $script:SignatureRegex.IsMatch($pairedMatch.Groups[2].Value)) {
        return @{ Changed = $false; Status = 'skip'; Message = 'Thẻ <Signature> đã nằm sẵn trong <CHUKYDONVI>.'; Content = $XmlContent }
    }

    $sigMatch = $script:SignatureRegex.Match($XmlContent)
    if (-not $sigMatch.Success) {
        return @{ Changed = $false; Status = 'skip'; Message = 'Không tìm thấy thẻ <Signature> trong file XML.'; Content = $XmlContent }
    }

    $signatureXml = $sigMatch.Value
    $updated = $XmlContent.Remove($sigMatch.Index, $sigMatch.Length)

    if ($script:ChukySelfClosingRegex.IsMatch($updated)) {
        $updated = $script:ChukySelfClosingRegex.Replace($updated, {
            param($m)
            $attrs = $m.Groups[1].Value.TrimEnd()
            return "<CHUKYDONVI$attrs>$signatureXml</CHUKYDONVI>"
        }, 1)
    }
    elseif ($script:ChukyPairedRegex.IsMatch($updated)) {
        $updated = $script:ChukyPairedRegex.Replace($updated, {
            param($m)
            $attrs = $m.Groups[1].Value
            $inner = $m.Groups[2].Value.Trim()
            return "<CHUKYDONVI$attrs>$inner$signatureXml</CHUKYDONVI>"
        }, 1)
    }
    elseif ($script:ClosingRootRegex.IsMatch($updated)) {
        $updated = $script:ClosingRootRegex.Replace($updated, {
            param($m)
            return "<CHUKYDONVI>$signatureXml</CHUKYDONVI>$($m.Value)"
        }, 1)
    }
    else {
        return @{ Changed = $false; Status = 'error'; Message = 'Không tìm thấy thẻ <CHUKYDONVI> hoặc </GIAMDINHHS>.'; Content = $XmlContent }
    }

    return @{ Changed = $true; Status = 'ok'; Message = 'Đã chuyển <Signature> vào trong <CHUKYDONVI>.'; Content = $updated }
}

function Read-XmlPreserveBom {
    param([string]$FilePath)
    $bytes = [System.IO.File]::ReadAllBytes($FilePath)
    $hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
    $encoding = [System.Text.UTF8Encoding]::new($hasBom)
    $text = if ($hasBom) {
        [System.Text.Encoding]::UTF8.GetString($bytes, 3, $bytes.Length - 3)
    } else {
        [System.Text.Encoding]::UTF8.GetString($bytes)
    }
    return @{ Text = $text; Encoding = $encoding }
}

function Get-TargetXmlFiles {
    param([string[]]$Paths)
    $result = New-Object System.Collections.Generic.List[string]
    foreach ($p in $Paths) {
        if ([string]::IsNullOrWhiteSpace($p) -or -not (Test-Path -LiteralPath $p)) { continue }
        $item = Get-Item -LiteralPath $p
        if ($item.PSIsContainer) {
            Get-ChildItem -LiteralPath $p -Filter '*.xml' -File | ForEach-Object {
                $result.Add($_.FullName)
            }
        } elseif ($item.Extension -ieq '.xml') {
            $result.Add($item.FullName)
        }
    }
    return $result
}

function Get-DefaultOutputPath {
    param([string]$FilePath)
    $dir = [System.IO.Path]::GetDirectoryName($FilePath)
    $name = [System.IO.Path]::GetFileNameWithoutExtension($FilePath)
    $ext = [System.IO.Path]::GetExtension($FilePath)
    if ([string]::IsNullOrEmpty($ext)) { $ext = '.xml' }
    return [System.IO.Path]::Combine($dir, "${name}_fixed${ext}")
}

# Build Windows Form
$form = New-Object System.Windows.Forms.Form
$form.Text = 'Chuyển thẻ Signature vào CHUKYDONVI (XML BHXH)'
$form.Size = New-Object System.Drawing.Size(720, 480)
$form.MinimumSize = New-Object System.Drawing.Size(600, 400)
$form.StartPosition = 'CenterScreen'
$form.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)
$form.AllowDrop = $true

$lblTitle = New-Object System.Windows.Forms.Label
$lblTitle.Text = 'Kéo thả file XML hoặc thư mục chứa file XML vào cửa sổ này, hoặc bấm nút bên dưới:'
$lblTitle.Location = New-Object System.Drawing.Point(16, 14)
$lblTitle.Size = New-Object System.Drawing.Size(670, 24)
$lblTitle.Anchor = 'Top, Left, Right'
$form.Controls.Add($lblTitle)

$btnSelectFiles = New-Object System.Windows.Forms.Button
$btnSelectFiles.Text = 'Chọn file XML...'
$btnSelectFiles.Location = New-Object System.Drawing.Point(16, 46)
$btnSelectFiles.Size = New-Object System.Drawing.Size(140, 34)
$form.Controls.Add($btnSelectFiles)

$btnSelectFolder = New-Object System.Windows.Forms.Button
$btnSelectFolder.Text = 'Chọn thư mục...'
$btnSelectFolder.Location = New-Object System.Drawing.Point(168, 46)
$btnSelectFolder.Size = New-Object System.Drawing.Size(140, 34)
$form.Controls.Add($btnSelectFolder)

$btnClear = New-Object System.Windows.Forms.Button
$btnClear.Text = 'Xóa nhật ký'
$btnClear.Location = New-Object System.Drawing.Point(586, 46)
$btnClear.Size = New-Object System.Drawing.Size(100, 34)
$btnClear.Anchor = 'Top, Right'
$form.Controls.Add($btnClear)

$chkInPlace = New-Object System.Windows.Forms.CheckBox
$chkInPlace.Text = 'Ghi đè trực tiếp lên file gốc (bỏ chọn để xuất file *_fixed.xml)'
$chkInPlace.Location = New-Object System.Drawing.Point(16, 90)
$chkInPlace.Size = New-Object System.Drawing.Size(500, 24)
$chkInPlace.Checked = $false
$form.Controls.Add($chkInPlace)

$txtLog = New-Object System.Windows.Forms.TextBox
$txtLog.Multiline = $true
$txtLog.ReadOnly = $true
$txtLog.ScrollBars = 'Both'
$txtLog.WordWrap = $false
$txtLog.BackColor = [System.Drawing.Color]::White
$txtLog.Font = New-Object System.Drawing.Font('Consolas', 9.5)
$txtLog.Location = New-Object System.Drawing.Point(16, 122)
$txtLog.Size = New-Object System.Drawing.Size(670, 280)
$txtLog.Anchor = 'Top, Bottom, Left, Right'
$txtLog.AllowDrop = $true
$form.Controls.Add($txtLog)

$lblStatus = New-Object System.Windows.Forms.Label
$lblStatus.Text = 'Sẵn sàng. Kéo thả file .xml vào đây để bắt đầu.'
$lblStatus.Location = New-Object System.Drawing.Point(16, 410)
$lblStatus.Size = New-Object System.Drawing.Size(670, 22)
$lblStatus.Anchor = 'Bottom, Left, Right'
$form.Controls.Add($lblStatus)

function Append-Log {
    param([string]$Line)
    $txtLog.AppendText("$Line`r`n")
}

function Process-Paths {
    param([string[]]$Paths)
    $files = Get-TargetXmlFiles -Paths $Paths
    if ($files.Count -eq 0) {
        Append-Log '[CẢNH BÁO] Không tìm thấy file .xml nào.'
        $lblStatus.Text = 'Không tìm thấy file .xml nào.'
        return
    }

    $okCount = 0
    $skipCount = 0
    $errCount = 0

    foreach ($filePath in $files) {
        $fileName = [System.IO.Path]::GetFileName($filePath)
        try {
            $loaded = Read-XmlPreserveBom -FilePath $filePath
            $res = Move-SignatureToChukyDonVi -XmlContent $loaded.Text
            if ($res.Changed) {
                $outPath = if ($chkInPlace.Checked) { $filePath } else { Get-DefaultOutputPath -FilePath $filePath }
                [System.IO.File]::WriteAllText($outPath, $res.Content, $loaded.Encoding)
                $okCount++
                Append-Log "[OK] $fileName -> $outPath"
            } elseif ($res.Status -eq 'skip') {
                $skipCount++
                Append-Log "[BỎ QUA] $fileName : $($res.Message)"
            } else {
                $errCount++
                Append-Log "[LỖI] $fileName : $($res.Message)"
            }
        } catch {
            $errCount++
            Append-Log "[LỖI] $fileName : $($_.Exception.Message)"
        }
    }

    $summary = "Hoàn tất: $okCount thành công, $skipCount bỏ qua, $errCount lỗi (Tổng $($files.Count) file)."
    Append-Log "--- $summary ---"
    $lblStatus.Text = $summary
}

$onDragEnter = {
    param($sender, $e)
    if ($e.Data.GetDataPresent([System.Windows.Forms.DataFormats]::FileDrop)) {
        $e.Effect = [System.Windows.Forms.DragDropEffects]::Copy
    }
}

$onDragDrop = {
    param($sender, $e)
    $dropped = $e.Data.GetData([System.Windows.Forms.DataFormats]::FileDrop)
    if ($dropped) {
        Process-Paths -Paths $dropped
    }
}

$form.Add_DragEnter($onDragEnter)
$form.Add_DragDrop($onDragDrop)
$txtLog.Add_DragEnter($onDragEnter)
$txtLog.Add_DragDrop($onDragDrop)

$btnSelectFiles.Add_Click({
    $dlg = New-Object System.Windows.Forms.OpenFileDialog
    $dlg.Filter = 'XML Files (*.xml)|*.xml|All Files (*.*)|*.*'
    $dlg.Multiselect = $true
    $dlg.Title = 'Chọn các file XML cần chuyển Signature vào CHUKYDONVI'
    if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        Process-Paths -Paths $dlg.FileNames
    }
})

$btnSelectFolder.Add_Click({
    $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
    $dlg.Description = 'Chọn thư mục chứa các file XML'
    if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        Process-Paths -Paths @($dlg.SelectedPath)
    }
})

$btnClear.Add_Click({
    $txtLog.Clear()
    $lblStatus.Text = 'Đã xóa nhật ký.'
})

$form.Add_Shown({
    if ($InputPaths -and $InputPaths.Count -gt 0) {
        Process-Paths -Paths $InputPaths
    }
})

[void]$form.ShowDialog()
