$ErrorActionPreference = "Stop"

$root = [System.IO.Path]::GetFullPath($PSScriptRoot)
$separator = [System.IO.Path]::DirectorySeparatorChar
$rootPrefix = $root.TrimEnd($separator) + $separator
$address = "http://127.0.0.1:8000/"

$mimeTypes = @{
    ".html" = "text/html; charset=utf-8"
    ".css" = "text/css; charset=utf-8"
    ".js" = "text/javascript; charset=utf-8"
    ".json" = "application/json; charset=utf-8"
    ".webmanifest" = "application/manifest+json; charset=utf-8"
    ".png" = "image/png"
    ".jpg" = "image/jpeg"
    ".jpeg" = "image/jpeg"
    ".webp" = "image/webp"
    ".mp4" = "video/mp4"
    ".svg" = "image/svg+xml"
    ".ico" = "image/x-icon"
    ".woff" = "font/woff"
    ".woff2" = "font/woff2"
    ".txt" = "text/plain; charset=utf-8"
}

function Send-TextResponse {
    param($Response, [int]$Status, [string]$Message)
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Message)
    $Response.StatusCode = $Status
    $Response.ContentType = "text/plain; charset=utf-8"
    $Response.ContentLength64 = $bytes.Length
    $Response.Headers["Cache-Control"] = "no-store"
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($address)

try {
    $listener.Start()
}
catch {
    Write-Host "SERVER START FAILED" -ForegroundColor Red
    Write-Host $_.Exception.Message
    Read-Host "Press Enter to exit"
    exit 1
}

Write-Host ""
Write-Host "======================================" -ForegroundColor DarkGray
Write-Host "              ECHO" -ForegroundColor White
Write-Host "          LOCAL SERVER" -ForegroundColor Gray
Write-Host "======================================" -ForegroundColor DarkGray
Write-Host ""
Write-Host "SERVER IS RUNNING" -ForegroundColor Green
Write-Host "Address: http://127.0.0.1:8000/"
Write-Host ""
Write-Host "Press Ctrl+C to stop." -ForegroundColor Yellow
Write-Host ""

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $request = $context.Request
        $response = $context.Response

        try {
            $relativePath = [Uri]::UnescapeDataString($request.Url.AbsolutePath.TrimStart('/'))
            if ([string]::IsNullOrWhiteSpace($relativePath)) {
                $relativePath = "index.html"
            }

            $relativePath = $relativePath.Replace([char]'/', $separator)
            $filePath = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($root, $relativePath))

            if (-not $filePath.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
                Send-TextResponse $response 403 "Access denied."
            }
            elseif (-not [System.IO.File]::Exists($filePath)) {
                Send-TextResponse $response 404 "File not found."
            }
            else {
                $extension = [System.IO.Path]::GetExtension($filePath).ToLowerInvariant()
                $contentType = $mimeTypes[$extension]
                if (-not $contentType) {
                    $contentType = "application/octet-stream"
                }

                $bytes = [System.IO.File]::ReadAllBytes($filePath)
                $response.StatusCode = 200
                $response.ContentType = $contentType
                $response.ContentLength64 = $bytes.Length
                $response.Headers["Cache-Control"] = "no-store"

                [long]$length = $bytes.LongLength
                [long]$start = 0
                [long]$end = $length - 1
                if ($extension -eq ".mp4") {
                    $response.Headers["Accept-Ranges"] = "bytes"
                    $range = $request.Headers["Range"]
                    if ($range -and -not $request.Headers["If-Range"]) {
                        $m = [regex]::Match($range, '^bytes=([0-9]*)-([0-9]*)$')
                        $valid = $m.Success -and $length -gt 0
                        if ($valid -and $m.Groups[1].Value) {
                            $valid = [long]::TryParse($m.Groups[1].Value, [ref]$start) -and $start -lt $length
                            if ($valid -and $m.Groups[2].Value) {
                                $valid = [long]::TryParse($m.Groups[2].Value, [ref]$end) -and $end -ge $start
                                $end = [Math]::Min($end, $length - 1)
                            }
                        }
                        elseif ($valid) {
                            [long]$suffix = 0
                            $valid = [long]::TryParse($m.Groups[2].Value, [ref]$suffix) -and $suffix -gt 0
                            $start = [Math]::Max(0, $length - $suffix)
                        }
                        if (-not $valid) {
                            $response.StatusCode = 416
                            $response.Headers["Content-Range"] = "bytes */${length}"
                            $response.ContentLength64 = 0
                        }
                        else {
                            $response.StatusCode = 206
                            $response.Headers["Content-Range"] = "bytes ${start}-${end}/${length}"
                            $response.ContentLength64 = $end - $start + 1
                        }
                    }
                }
                if ($request.HttpMethod -ne "HEAD" -and $response.StatusCode -ne 416 -and $response.ContentLength64 -gt 0) {
                    $response.OutputStream.Write($bytes, [int]$start, [int]$response.ContentLength64)
                }
            }
        }
        catch {
            Write-Host "Request error:" $_.Exception.Message -ForegroundColor Red
            try {
                Send-TextResponse $response 500 "Internal server error."
            }
            catch {}
        }
        finally {
            $response.Close()
        }
    }
}
finally {
    $listener.Stop()
    $listener.Close()
    Write-Host "SERVER STOPPED"
}
