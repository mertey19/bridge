$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$folder=New-Item -ItemType Directory -Path 'apps/desktop/src-tauri/icons' -Force
$bitmap=[Drawing.Bitmap]::new(256,256)
$graphics=[Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode='AntiAlias'
$brush=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(36,91,228))
$pen=[Drawing.Pen]::new([Drawing.Color]::White,16)
$pen.StartCap='Round'
$pen.EndCap='Round'
$shape=[Drawing.Drawing2D.GraphicsPath]::new()
$shape.AddArc(0,0,128,128,180,90)
$shape.AddArc(128,0,128,128,270,90)
$shape.AddArc(128,128,128,128,0,90)
$shape.AddArc(0,128,128,128,90,90)
$shape.CloseFigure()
$graphics.FillPath($brush,$shape)
$graphics.DrawLine($pen,30,180,226,180)
$graphics.DrawLine($pen,46,88,46,180)
$graphics.DrawLine($pen,210,88,210,180)
$graphics.DrawBezier($pen,46,110,100,176,156,176,210,110)
$graphics.DrawLine($pen,87,147,87,180)
$graphics.DrawLine($pen,169,147,169,180)
$graphics.FillEllipse([Drawing.Brushes]::LightCyan,34,50,24,24)
$graphics.FillEllipse([Drawing.Brushes]::LightCyan,198,50,24,24)
$png=Join-Path $folder.FullName 'icon.png'
$bitmap.Save($png,[Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose()
$bitmap.Dispose()
$bytes=[IO.File]::ReadAllBytes($png)
$writer=[IO.BinaryWriter]::new([IO.File]::Create((Join-Path $folder.FullName 'icon.ico')))
$writer.Write([byte[]]@(0,0,1,0,1,0,0,0,0,0,1,0,32,0))
$writer.Write([int]$bytes.Length)
$writer.Write([int]22)
$writer.Write($bytes)
$writer.Close()
