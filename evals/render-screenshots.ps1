$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$fixtures = Get-Content -Encoding UTF8 -Raw -LiteralPath (Join-Path $PSScriptRoot 'cases.json') | ConvertFrom-Json
$directory = Join-Path $PSScriptRoot 'screenshots'
[IO.Directory]::CreateDirectory($directory) | Out-Null
$font = [Drawing.Font]::new('Segoe UI', 23)
$small = [Drawing.Font]::new('Segoe UI', 16)
$white = [Drawing.Brushes]::White
$ink = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(26, 39, 44))
$header = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(28, 77, 75))
$background = [Drawing.Color]::FromArgb(233, 238, 235)
try {
  foreach ($case in $fixtures.cases | Where-Object { $_.action -like '*_image' }) {
    $bitmap = [Drawing.Bitmap]::new(820, 510)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $format = [Drawing.StringFormat]::new()
    try {
      $graphics.Clear($background)
      $graphics.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
      $graphics.FillRectangle($header, 0, 0, 820, 68)
      $graphics.DrawString($case.style.ToUpperInvariant(), $small, $white, 28, 19)
      $graphics.FillRectangle($white, 26, 94, 768, 366)
      $graphics.DrawString('Client message', $small, $header, 48, 113)
      if ($case.message -match '^\p{IsHebrew}') {
        $format.FormatFlags = [Drawing.StringFormatFlags]::DirectionRightToLeft
      }
      $body = [Drawing.RectangleF]::new(48, 166, 720, 271)
      $graphics.DrawString($case.message, $font, $ink, $body, $format)
      $graphics.DrawString('Synthetic evaluation fixture', $small, $header, 28, 474)
      $bitmap.Save((Join-Path $directory ($case.id + '.png')), [Drawing.Imaging.ImageFormat]::Png)
    } finally {
      $format.Dispose()
      $graphics.Dispose()
      $bitmap.Dispose()
    }
  }
} finally {
  $font.Dispose()
  $small.Dispose()
  $ink.Dispose()
  $header.Dispose()
}
