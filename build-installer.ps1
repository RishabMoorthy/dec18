<#
.SYNOPSIS
    Builds the StubServer MSI installer.

.DESCRIPTION
    1. Builds the JAR via Gradle
    2. Downloads WinSW if not present
    3. Stages all files into installer\staging\
    4. Harvests the JRE, dependency jars, and customJar using heat.exe
    5. Compiles the WiX sources into an MSI

.NOTES
    Prerequisites:
      - JAVA_HOME set (or java on PATH)
      - WiX Toolset 3.14 installed (candle.exe / light.exe / heat.exe on PATH or in default location)
#>

param(
   # [string]$JavaHome = Join-Path $StagingDir "staging\jre"
)

$ErrorActionPreference = "Stop"
$ProjectRoot = $PSScriptRoot
$InstallerDir = Join-Path $ProjectRoot "installer"
$StagingDir   = Join-Path $InstallerDir "staging"
$OutputDir    = Join-Path $InstallerDir "output"
$WinswDir     = Join-Path $ProjectRoot "winsw"



$JavaHome = Join-Path $StagingDir "jre"

# ── Helper ────────────────────────────────────────────────────────
function Write-Step($msg) { Write-Host "`n>> $msg" -ForegroundColor Cyan }


 #Ensure staging exists
New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null

# ── Copy bundled JRE ─────────────────────────────────
Write-Step "Copying bundled JRE..."

$SourceJre = "D:\StubServerPortal\stubServer\corretto-25.0.5"
$TargetJre = Join-Path $StagingDir "jre"
if (-not (Test-Path $SourceJre)) {
    throw "Source JRE not found at $SourceJre"
}


New-Item -ItemType Directory -Path $TargetJre -Force | Out-Null

Copy-Item "$SourceJre\*" $TargetJre -Recurse -Force



# ── 1. Set JAVA_HOME ─────────────────────────────────────────────
Write-Step "Setting JAVA_HOME to $JavaHome"
$env:JAVA_HOME = "D:\StubServerPortal\stubServer\corretto-25.0.5"

# ── 2. Build the JAR ─────────────────────────────────────────────
Write-Step "Building JAR with Gradle..."
& "$ProjectRoot\gradlew.bat" clean build -x test
if ($LASTEXITCODE -ne 0) { throw "Gradle build failed" }

#switch to bundle jre
Write-Step "Setting JAVA_HOME to bundled JRE"
$env:JAVA_HOME = $JavaHome

$JarPath = Join-Path $ProjectRoot "build\libs\StubServer-1.0-SNAPSHOT.jar"
if (-not (Test-Path $JarPath)) { throw "JAR not found at $JarPath" }
Write-Host "   JAR built: $JarPath"

# ── 3. Validate dependency jars folder ───────────────────────────
$DepsDir = Join-Path $ProjectRoot "build\lib"
if (-not (Test-Path $DepsDir)) { throw "Dependency folder not found at $DepsDir" }

$DepJars = Get-ChildItem $DepsDir -Filter *.jar -File -ErrorAction SilentlyContinue
if (-not $DepJars -or $DepJars.Count -eq 0) {
    throw "No dependency jars found in $DepsDir"
}
Write-Host "   Dependency jars found: $($DepJars.Count)"

# ── 4. Download WinSW if needed ──────────────────────────────────
$WinswExe = Join-Path $WinswDir "StubServer.exe"
if (-not (Test-Path $WinswExe)) {
    Write-Step "Downloading WinSW..."
    $WinswUrl = "https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe"
    New-Item -ItemType Directory -Path $WinswDir -Force | Out-Null
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $WinswUrl -OutFile $WinswExe -UseBasicParsing
    Write-Host "   Downloaded to: $WinswExe"
} else {
    Write-Step "WinSW already present at $WinswExe"
}

# ── 5. Stage files ───────────────────────────────────────────────
Write-Step "Staging files..."
New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null

$StagingLibDir = Join-Path $StagingDir "lib"
New-Item -ItemType Directory -Path $StagingLibDir -Force | Out-Null

Copy-Item $JarPath                                    (Join-Path $StagingDir "StubServer-1.0-SNAPSHOT.jar") -Force
Copy-Item $WinswExe                                   (Join-Path $StagingDir "StubServer.exe") -Force
Copy-Item (Join-Path $WinswDir "StubServer.xml")      (Join-Path $StagingDir "StubServer.xml") -Force

Copy-Item (Join-Path $WinswDir "NodeFEStubServer.exe")   (Join-Path $StagingDir "NodeFEStubServer.exe") -Force
Copy-Item (Join-Path $WinswDir "NodeFEStubServer.xml")      (Join-Path $StagingDir "NodeFEStubServer.xml") -Force

Copy-Item (Join-Path $WinswDir "NodeBEStubServer.exe")   (Join-Path $StagingDir "NodeBEStubServer.exe") -Force
Copy-Item (Join-Path $WinswDir "NodeBEStubServer.xml")      (Join-Path $StagingDir "NodeBEStubServer.xml") -Force

Copy-Item (Join-Path $WinswDir "start.bat") (Join-Path $StagingDir "start.bat") -Force
Copy-Item (Join-Path $WinswDir "stop.bat") (Join-Path $StagingDir "stop.bat") -Force

Copy-Item (Join-Path $DepsDir "*.jar")                $StagingLibDir -Force
Copy-Item (Join-Path $WinswDir "nodefrontend.exe") $StagingDir -Force
#Copy-Item (Join-Path $WinswDir "nodebackend.exe") $StagingDir -Force
Copy-Item (Join-Path $WinswDir stubserverAuth-backend-1.0.0.jar)   (Join-Path $StagingDir "stubserverAuth-backend-1.0.0.jar") -Force



Write-Host "   Staged files:"
Get-ChildItem $StagingDir | ForEach-Object {
    if ($_.PSIsContainer) {
        Write-Host "     - $($_.Name)\"
    } else {
        Write-Host "     - $($_.Name)  ($([math]::Round($_.Length/1KB, 1)) KB)"
    }
}

Write-Host "   Staged lib files:"
Get-ChildItem $StagingLibDir | ForEach-Object {
    Write-Host "     - $($_.Name)  ($([math]::Round($_.Length/1KB, 1)) KB)"
}

# ── 6. Find WiX tools ────────────────────────────────────────────
Write-Step "Locating WiX tools..."
$WixBin = $null
$WixPaths = @(
    "${env:ProgramFiles(x86)}\WiX Toolset v3.14\bin",
    "${env:ProgramFiles(x86)}\WiX Toolset v3.11\bin",
    "${env:ProgramFiles}\WiX Toolset v3.14\bin"
)
foreach ($p in $WixPaths) {
    if (Test-Path (Join-Path $p "candle.exe")) { $WixBin = $p; break }
}
if (-not $WixBin) {
    # Try PATH
    $candle = Get-Command candle.exe -ErrorAction SilentlyContinue
    if ($candle) { $WixBin = Split-Path $candle.Source }
}
if (-not $WixBin) { throw "WiX Toolset not found. Install wix314.exe first." }
Write-Host "   WiX bin: $WixBin"

$Candle = Join-Path $WixBin "candle.exe"
$Light  = Join-Path $WixBin "light.exe"
$Heat   = Join-Path $WixBin "heat.exe"

if (-not (Test-Path $Heat)) { throw "heat.exe not found in WiX bin: $WixBin" }

# ── 7. Run WiX commands from installer directory ────────────────
Push-Location $InstallerDir
try {


# ── Harvest JRE folder ─────────────────────────────
Write-Step "Harvesting JRE with heat.exe..."
$JreWxsFile = Join-Path $InstallerDir "Jre.wxs"

& $Heat dir "$TargetJre" `
    -cg JreFiles `
    -dr JREFOLDER `
    -gg `
    -sfrag `
    -srd `
    -sreg `
    -suid `
    -var var.JreSource `
    -out "$JreWxsFile"

if ($LASTEXITCODE -ne 0) { throw "heat.exe for JRE failed" }

Write-Host "   Harvested JRE fragment: $JreWxsFile"



    # ── 7. Harvest lib folder into LibJars.wxs ───────────────────────
    Write-Step "Harvesting dependency jars with heat.exe..."
  $LibWxsFile = Join-Path $InstallerDir "LibJars.wxs"

  & $Heat dir "$StagingLibDir" `
      -cg LibJars `
      -dr LIBFOLDER `
      -gg `
      -sfrag `
      -srd `
      -sreg `
      -suid `
      -var var.LibSource `
      -out "$LibWxsFile"

    if ($LASTEXITCODE -ne 0) { throw "heat.exe failed" }

    Write-Host "   Harvested WiX fragment: $LibWxsFile"

    # ── 7b. Harvest customJar folder into CustomJar.wxs ──────────────
    # Installs to <INSTALLFOLDER>\customJar: Groovy executors and custom jars.
    # No -suid here: customJar can hold a jar that is also in lib (e.g. hibernate),
    # and -suid would give both the same id and fail the build.
    Write-Step "Harvesting customJar with heat.exe..."
    $CustomJarDir     = Join-Path $ProjectRoot "customJar"
    $CustomJarWxsFile = Join-Path $InstallerDir "CustomJar.wxs"
    if (-not (Test-Path $CustomJarDir -PathType Container)) { throw "customJar folder not found at $CustomJarDir" }

    & $Heat dir "$CustomJarDir" `
        -cg CustomJarFiles `
        -dr CUSTOMJARFOLDER `
        -ag `
        -sfrag `
        -srd `
        -sreg `
        -var var.CustomJarSource `
        -out "$CustomJarWxsFile"

    if ($LASTEXITCODE -ne 0) { throw "heat.exe for customJar failed" }

    Write-Host "   Harvested customJar fragment: $CustomJarWxsFile"

    # ── 8. Compile WiX sources ───────────────────────────────────────
    Write-Step "Compiling WiX sources (candle)..."
    $WxsFile      = Join-Path $InstallerDir "Product.wxs"
    $ObjDir       = Join-Path $InstallerDir "obj"
    $LibSourceDir = $StagingLibDir

    New-Item -ItemType Directory -Path $ObjDir -Force | Out-Null

    if (-not (Test-Path $WxsFile))     { throw "Product.wxs not found at $WxsFile" }
    if (-not (Test-Path $LibWxsFile))  { throw "LibJars.wxs not found at $LibWxsFile" }
    if (-not (Test-Path $CustomJarWxsFile)) { throw "CustomJar.wxs not found at $CustomJarWxsFile" }

    & $Candle $WxsFile $LibWxsFile $JreWxsFile $CustomJarWxsFile `
        -out "$ObjDir\\" `
        "-dJreSource=$TargetJre" `
        "-dLibSource=$StagingLibDir" `
        "-dCustomJarSource=$CustomJarDir" `
        -ext WixUIExtension

    if ($LASTEXITCODE -ne 0) { throw "candle.exe failed" }

    # ── 9. Link into MSI ─────────────────────────────────────────────
    Write-Step "Linking MSI (light)..."
    New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
    $MsiFile = Join-Path $OutputDir "StubServer.msi"

    $ProductWixObj = Join-Path $ObjDir "Product.wixobj"
    $LibWixObj     = Join-Path $ObjDir "LibJars.wixobj"

    if (-not (Test-Path $ProductWixObj)) { throw "Missing object file: $ProductWixObj" }
    if (-not (Test-Path $LibWixObj))     { throw "Missing object file: $LibWixObj" }

$JreWixObj = Join-Path $ObjDir "Jre.wixobj"
    $CustomJarWixObj = Join-Path $ObjDir "CustomJar.wixobj"
    if (-not (Test-Path $CustomJarWixObj)) { throw "Missing object file: $CustomJarWixObj" }

    & $Light $ProductWixObj $LibWixObj $JreWixObj $CustomJarWixObj `
        -out $MsiFile `
        -ext WixUIExtension `
        -ext WixUtilExtension `
        -sice:ICE61

    if ($LASTEXITCODE -ne 0) { throw "light.exe failed" }
}
finally {
    Pop-Location
}

# ── Done! ────────────────────────────────────────────────────────
Write-Host "`n" -NoNewline
Write-Host "============================================" -ForegroundColor Green
Write-Host "  MSI Installer built successfully!" -ForegroundColor Green
Write-Host "  $MsiFile" -ForegroundColor Green
Write-Host "  Size: $([math]::Round((Get-Item $MsiFile).Length / 1KB, 1)) KB" -ForegroundColor Green
Write-Host "============================================" -ForegroundColor Green
Write-Host "`nTo install:  msiexec /i `"$MsiFile`""
Write-Host "To uninstall: msiexec /x `"$MsiFile`""
