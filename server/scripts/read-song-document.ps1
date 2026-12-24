# Lector local de canciones que ejecuta song-import.js. Escribe el resultado en la salida estándar.
# Word se lee del XML. PDF e imágenes usan el OCR de Windows y conservan las columnas con espacios.
# -Geometry devuelve JSON con la posición en pixeles de cada palabra de una imagen.
# -PixelsPath guarda los pixeles en un archivo y devuelve solo el ancho y el alto, sin usar el OCR.

param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Format,
    [switch]$Geometry,
    [string]$PixelsPath
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

# DOCX guarda el texto en XML. Conserva saltos y tabulaciones para alinear los acordes.
function Read-WordDocument {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($Path)
    try {
        $entry = $archive.GetEntry('word/document.xml')
        if (!$entry -or $entry.Length -gt 2000000) { throw 'Documento Word invalido o demasiado extenso.' }
        $settings = [System.Xml.XmlReaderSettings]::new()
        $settings.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
        $settings.MaxCharactersInDocument = 2000000
        $settings.CloseInput = $true
        $reader = [System.Xml.XmlReader]::Create($entry.Open(), $settings)
        try {
            $document = [System.Xml.XmlDocument]::new()
            $document.PreserveWhitespace = $true
            $document.Load($reader)
            $namespaces = [System.Xml.XmlNamespaceManager]::new($document.NameTable)
            $namespaces.AddNamespace('w', $document.DocumentElement.NamespaceURI)
            $namespaces.AddNamespace('mc', 'http://schemas.openxmlformats.org/markup-compatibility/2006')
            # Word puede guardar un cuadro de texto dos veces, en formato moderno y compatible. Se lee una sola vez.
            $hiddenCopy = 'ancestor::mc:Fallback[parent::mc:AlternateContent/mc:Choice[.//w:t]] or ancestor::mc:Choice[preceding-sibling::mc:Choice[.//w:t]]'
            foreach ($paragraph in $document.SelectNodes("/w:document/w:body//w:p[not($hiddenCopy)]", $namespaces)) {
                $text = [System.Text.StringBuilder]::new()
                foreach ($node in $paragraph.SelectNodes('.//w:t|.//w:tab|.//w:br|.//w:cr', $namespaces)) {
                    if (![object]::ReferenceEquals($node.SelectSingleNode('ancestor::w:p[1]', $namespaces), $paragraph)) { continue }
                    switch ($node.LocalName) {
                        't' { [void]$text.Append($node.InnerText) }
                        'tab' { [void]$text.Append("`t") }
                        default { [void]$text.Append("`n") }
                    }
                }
                $text.ToString()
            }
        } finally {
            $reader.Dispose()
        }
    } finally {
        $archive.Dispose()
    }
}

# Convierte las operaciones asíncronas de Windows Runtime en tareas .NET que PowerShell puede esperar.
function Wait-WinRt($operation, [Type]$resultType) {
    if (!$resultType) {
        $task = $script:asActionTask.Invoke($null, @($operation))
        [void]$task.GetAwaiter().GetResult()
        return
    }
    $task = $script:asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    $task.GetAwaiter().GetResult()
}

# Devuelve cuatro bytes por pixel, en el orden azul, verde, rojo y alfa.
function Get-BitmapPixels($bitmap) {
    $width = $bitmap.PixelWidth
    $height = $bitmap.PixelHeight
    $buffer = [Windows.Storage.Streams.Buffer]::new([uint32]($width * $height * 4))
    $bitmap.CopyToBuffer($buffer)
    $reader = [Windows.Storage.Streams.DataReader]::FromBuffer($buffer)
    $pixels = [byte[]]::new($width * $height * 4)
    try { $reader.ReadBytes($pixels) } finally { $reader.Dispose() }
    return ,$pixels
}

# El OCR suele fallar con acordes cortos impresos en color. Aquí se buscan por su color y se leen uno a uno:
# primero se comparan con formas conocidas y, si no hay coincidencia, se pasan al OCR en un recorte ampliado.
function Read-ColoredChordRows($bitmap) {
    $width = $bitmap.PixelWidth
    $height = $bitmap.PixelHeight
    $pixels = Get-BitmapPixels $bitmap
    $bands = [ChordImageRows]::Find($pixels, $width, $height)
    if ($bands.Count -gt 80) { return }
    for ($index = 0; $index -lt $bands.Count; $index += 2) {
        $start = $bands[$index]
        $end = $bands[$index + 1]
        if ($end - $start -gt 55) { continue }
        $words = [ChordImageRows]::FindWords($pixels, $width, $start, $end)
        if ($words.Count -gt 36) { continue }
        for ($wordIndex = 0; $wordIndex -lt $words.Count; $wordIndex += 2) {
            $left = $words[$wordIndex]
            $right = $words[$wordIndex + 1]
            if ($right - $left -lt 3 -or $right - $left -gt ($end - $start) * 8) { continue }
            $box = @{ X = $left; Y = $start; Width = $right - $left; Height = $end - $start }
            $matched = [ChordImageRows]::Match($pixels, $width, $start, $end, $left, $right)
            if ($matched) {
                @{ Text = $matched; BoundingRect = $box }
                continue
            }
            $crop = [ChordImageRows]::Crop($pixels, $width, $start, $end, $left, $right)
            $stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
            $writer = [Windows.Storage.Streams.DataWriter]::new($stream)
            try {
                $writer.WriteBytes($crop)
                [void](Wait-WinRt ($writer.StoreAsync()) ([uint32]))
                [void]$writer.DetachStream()
                $stream.Seek(0)
                $decoder = Wait-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
                $image = Wait-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
                try {
                    $found = Wait-WinRt ($script:ocr.RecognizeAsync($image)) ([Windows.Media.Ocr.OcrResult])
                    if ($found.Text -match '(?i)Tono\s*\[?\s*([a-g](?:#|b)?(?:(?:maj|min|dim|aug|sus|add|m|[0-9+#b(),-]))*(?:/[a-g](?:#|b)?)?)\s*\]?\s*Canta\b') {
                        $token = $Matches[1].Substring(0, 1).ToUpperInvariant() + $Matches[1].Substring(1)
                        @{ Text = $token; BoundingRect = $box }
                    }
                } finally { $image.Dispose() }
            } finally {
                $writer.Dispose()
                $stream.Dispose()
            }
        }
    }
}

# Reconoce una imagen o una página de PDF y reconstruye sus renglones según la posición de cada palabra.
function Read-ImageStream($stream) {
    $decoder = Wait-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $width = $decoder.OrientedPixelWidth
    $height = $decoder.OrientedPixelHeight
    $scale = [Math]::Min(1, [Windows.Media.Ocr.OcrEngine]::MaxImageDimension / [Math]::Max($width, $height))
    $transform = [Windows.Graphics.Imaging.BitmapTransform]::new()
    $transform.ScaledWidth = [uint32][Math]::Max(1, [Math]::Floor($decoder.PixelWidth * $scale))
    $transform.ScaledHeight = [uint32][Math]::Max(1, [Math]::Floor($decoder.PixelHeight * $scale))
    $bitmap = Wait-WinRt ($decoder.GetSoftwareBitmapAsync(
        [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
        [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore,
        $transform,
        [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation,
        [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage
    )) ([Windows.Graphics.Imaging.SoftwareBitmap])
    try {
        if ($PixelsPath) {
            # El servidor mide las posiciones en los pixeles, sin esperar al reconocimiento de texto.
            [IO.File]::WriteAllBytes($PixelsPath, (Get-BitmapPixels $bitmap))
            return "$($bitmap.PixelWidth) $($bitmap.PixelHeight)"
        }
        $result = Wait-WinRt ($script:ocr.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        $words = @($result.Lines | ForEach-Object { $_.Words })
        if ($Format -ne 'pdf') {
            # Los acordes leídos por color sustituyen a las palabras del OCR que ocupan el mismo lugar.
            $colored = @(Read-ColoredChordRows $bitmap)
            if ($colored.Count) {
                $words = @($words | Where-Object {
                    $original = $_.BoundingRect
                    $match = $false
                    foreach ($chord in $colored) {
                        $box = $chord.BoundingRect
                        if ($original.X + $original.Width -gt $box.X -and $box.X + $box.Width -gt $original.X -and
                            $original.Y + $original.Height -gt $box.Y -and $box.Y + $box.Height -gt $original.Y) {
                            $match = $true
                            break
                        }
                    }
                    !$match
                }) + $colored
            }
        }
        if (!$words.Count) { return }
        $left = ($words | ForEach-Object { $_.BoundingRect.X } | Measure-Object -Minimum).Minimum
        $widths = @($words | ForEach-Object { $_.BoundingRect.Width / [Math]::Max(1, $_.Text.Length) } | Sort-Object)
        $columnWidth = [Math]::Max(1, $widths[[int][Math]::Floor($widths.Count / 2)])
        $heights = @($words | ForEach-Object { $_.BoundingRect.Height } | Sort-Object)
        $rowTolerance = $heights[[int][Math]::Floor($heights.Count / 2)] * 0.5
        $rows = [System.Collections.Generic.List[object]]::new()
        $row = $null
        foreach ($word in ($words | Sort-Object { $_.BoundingRect.Y + $_.BoundingRect.Height / 2 })) {
            $center = $word.BoundingRect.Y + $word.BoundingRect.Height / 2
            if (!$row -or ($center - $row.Center) -gt $rowTolerance) {
                $row = @{ Center = $center; Words = [System.Collections.Generic.List[object]]::new() }
                $rows.Add($row)
            }
            $row.Words.Add($word)
        }
        $previousCenter = $null
        foreach ($row in $rows) {
            if ($null -ne $previousCenter -and ($row.Center - $previousCenter) -gt $rowTolerance * 4.8) {
                if ($Geometry) { $script:geometryRows.Add(@{ text = ''; words = @() }) }
                ''
            }
            $previousCenter = $row.Center
            $text = [System.Text.StringBuilder]::new()
            $boxes = [System.Collections.Generic.List[object]]::new()
            foreach ($word in ($row.Words | Sort-Object { $_.BoundingRect.X })) {
                $column = [int][Math]::Min(240, [Math]::Round(($word.BoundingRect.X - $left) / $columnWidth))
                if ($text.Length -gt 0) { $column = [Math]::Max($text.Length + 1, $column) }
                [void]$text.Append(' ', [Math]::Max(0, $column - $text.Length))
                if ($Geometry) {
                    $boxes.Add(@{ text = $word.Text; start = $text.Length; x = [double]$word.BoundingRect.X; width = [double]$word.BoundingRect.Width })
                }
                [void]$text.Append($word.Text)
            }
            if ($Geometry) { $script:geometryRows.Add(@{ text = $text.ToString(); words = @($boxes.ToArray()) }) }
            $text.ToString()
        }
    } finally {
        $bitmap.Dispose()
    }
}

# Carga los componentes de Windows Runtime y procesa la imagen, o cada página del PDF.
function Read-ScannedDocument {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
    $null = [Windows.Storage.Streams.DataWriter, Windows.Storage.Streams, ContentType=WindowsRuntime]
    $null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType=WindowsRuntime]
    $null = [Windows.Storage.Streams.Buffer, Windows.Storage.Streams, ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapTransform, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.ExifOrientationMode, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.ColorManagementMode, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
    $null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]
    $null = [Windows.Media.Ocr.OcrResult, Windows.Media.Ocr, ContentType=WindowsRuntime]
    $script:asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    } | Select-Object -First 1
    $script:asActionTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and !$_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
    } | Select-Object -First 1
    $language = [Windows.Globalization.Language]::new('es')
    $script:ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
    if (!$script:ocr) { $script:ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
    if (!$script:ocr -and !$PixelsPath) { throw 'Instala un idioma con reconocimiento de texto (OCR) en Windows.' }
    if ($Format -ne 'pdf' -and !$PixelsPath) { Add-Type -Path (Join-Path $PSScriptRoot 'chord-image-rows.cs') -ReferencedAssemblies System.Drawing }

    $inputStream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
    try {
        $writer = [Windows.Storage.Streams.DataWriter]::new($inputStream)
        try {
            $writer.WriteBytes([IO.File]::ReadAllBytes($Path))
            [void](Wait-WinRt ($writer.StoreAsync()) ([uint32]))
            [void]$writer.DetachStream()
        } finally {
            $writer.Dispose()
        }
        $inputStream.Seek(0)
        if ($Format -ne 'pdf') {
            Read-ImageStream $inputStream
            return
        }

        $null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType=WindowsRuntime]
        $null = [Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType=WindowsRuntime]
        $pdf = Wait-WinRt ([Windows.Data.Pdf.PdfDocument]::LoadFromStreamAsync($inputStream)) ([Windows.Data.Pdf.PdfDocument])
        if ($pdf.PageCount -gt 12) { throw 'El PDF admite un maximo de 12 paginas por importacion.' }
        for ($number = 0; $number -lt $pdf.PageCount; $number++) {
            $page = $pdf.GetPage($number)
            $stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
            try {
                $options = [Windows.Data.Pdf.PdfPageRenderOptions]::new()
                $scale = 2200 / [Math]::Max($page.Size.Width, $page.Size.Height)
                $options.DestinationWidth = [uint32][Math]::Max(1, [Math]::Round($page.Size.Width * $scale))
                $options.DestinationHeight = [uint32][Math]::Max(1, [Math]::Round($page.Size.Height * $scale))
                Wait-WinRt ($page.RenderToStreamAsync($stream, $options))
                $stream.Seek(0)
                Read-ImageStream $stream
                ''
            } finally {
                $stream.Dispose()
                $page.Dispose()
            }
        }
    } finally {
        $inputStream.Dispose()
    }
}

try {
    $script:geometryRows = [System.Collections.Generic.List[object]]::new()
    $lines = if ($Format -eq 'docx') { Read-WordDocument } else { Read-ScannedDocument }
    if ($Geometry -and $Format -in @('png', 'jpg')) {
        $payload = @{ rows = @($script:geometryRows.ToArray()) }
        [Console]::Write(($payload | ConvertTo-Json -Depth 8 -Compress))
    } else {
        [Console]::Write(($lines -join "`n"))
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
