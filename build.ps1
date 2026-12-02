# Hearth build script: bundles index.html + src/**/*.js (ES modules) into a single
# file that works when opened directly via file:// (no local server needed).
#
# Usage:  powershell -ExecutionPolicy Bypass -File build.ps1 [-OutFile path\to\out.html]
param(
  [string]$OutFile = (Join-Path $PSScriptRoot 'standalone.html')
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$enc  = New-Object System.Text.UTF8Encoding($false)

# Module order = dependency order (each module only imports from modules listed above it).
$modules = @(
  @{ Path = 'src/shaders/common.glsl.js';   Name = 'common' }
  @{ Path = 'src/shaders/backdrop.glsl.js'; Name = 'backdrop' }
  @{ Path = 'src/shaders/aurora.glsl.js';   Name = 'aurora' }
  @{ Path = 'src/shaders/scene.glsl.js';    Name = 'scene' }
  @{ Path = 'src/shaders/post.glsl.js';     Name = 'post' }
  @{ Path = 'src/game/sceneAnchors.js';     Name = 'sceneAnchors' }
  @{ Path = 'src/game/moonHotspot.js';      Name = 'moonHotspot' }
  @{ Path = 'src/gl/noiseTexture.js';       Name = 'noiseTexture' }
  @{ Path = 'src/gl/pbrMaterials.js';       Name = 'pbrMaterials' }
  @{ Path = 'src/gl/renderer.js';           Name = 'renderer' }
  @{ Path = 'src/game/state.js';            Name = 'state' }
  @{ Path = 'src/game/particles.js';        Name = 'particles' }
  @{ Path = 'src/game/interactions.js';     Name = 'interactions' }
  @{ Path = 'src/game/overlay2d.js';        Name = 'overlay2d' }
  @{ Path = 'src/audio/audioSupervisor.js'; Name = 'audioSupervisor' }
  @{ Path = 'src/audio/soundscape.js';      Name = 'soundscape' }
  @{ Path = 'src/diag/eventLog.js';         Name = 'eventLog' }
  @{ Path = 'src/diag/lifecycleProbe.js';   Name = 'lifecycleProbe' }
  @{ Path = 'src/ui/fullscreenPolicy.js';   Name = 'fullscreenPolicy' }
  @{ Path = 'src/app/safeStorage.js';       Name = 'safeStorage' }
  @{ Path = 'src/app/recoveryPolicy.js';    Name = 'recoveryPolicy' }
  @{ Path = 'src/app/recoveryController.js'; Name = 'recoveryController' }
  @{ Path = 'src/app/frameHeartbeat.js';    Name = 'frameHeartbeat' }
  @{ Path = 'src/app/offlineCache.js';      Name = 'offlineCache' }
  @{ Path = 'src/main.js';                  Name = 'main' }
)
$nameOf = @{}; foreach ($m in $modules) { $nameOf[$m.Path] = $m.Name }

function Resolve-Spec([string]$fromPath, [string]$spec) {
  $dir = [System.Collections.Generic.List[string]]($fromPath -split '/'); $dir.RemoveAt($dir.Count - 1)
  foreach ($seg in ($spec -split '/')) {
    if ($seg -eq '..') { $dir.RemoveAt($dir.Count - 1) } elseif ($seg -ne '.') { $dir.Add($seg) }
  }
  return ($dir -join '/')
}

# Fingerprint of index.html, this script and every .js file under src/. tests/browser/standalone.test.mjs computes the
# same value and fails when standalone.html was built from other sources. Line endings are ignored,
# because git may check the files out with either kind.
function Get-SourcesHash {
  $rels = [System.Collections.Generic.List[string]]::new()
  $rels.Add('index.html')
  $rels.Add('build.ps1')
  $srcRoot = Join-Path $root 'src'
  foreach ($f in [System.IO.Directory]::GetFiles($srcRoot, '*.js', [System.IO.SearchOption]::AllDirectories)) {
    $rels.Add('src/' + ($f.Substring($srcRoot.Length + 1) -replace '\\', '/'))
  }
  $arr = $rels.ToArray(); [Array]::Sort($arr, [StringComparer]::Ordinal)
  $sb = [System.Text.StringBuilder]::new()
  foreach ($rel in $arr) {
    $text = [System.IO.File]::ReadAllText((Join-Path $root ($rel -replace '/', '\')), $enc)
    [void]$sb.Append($rel).Append("`n").Append($text.Replace("`r", '')).Append("`n")
  }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $bytes = $sha.ComputeHash($enc.GetBytes($sb.ToString()))
  return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

$out = [System.Collections.Generic.List[string]]::new()
$html = [System.IO.File]::ReadAllLines((Join-Path $root 'index.html'), $enc)
$tag = '  <script type="module" src="./src/main.js"></script>'
$tagIdx = [Array]::IndexOf($html, $tag)
if ($tagIdx -lt 0) { throw "index.html: entry tag not found: $tag" }

for ($k = 0; $k -lt $tagIdx; $k++) { $out.Add($html[$k]) }
$out.Add('  <script>')
$out.Add('(function () {')
$out.Add('  "use strict";')
$out.Add("  // sources-sha256: $(Get-SourcesHash)")
$out.Add('  const __M = Object.create(null);')

$loaded = @{}
foreach ($m in $modules) {
  $file = Join-Path $root ($m.Path -replace '/', '\')
  $lines = [System.Collections.Generic.List[string]]([System.IO.File]::ReadAllLines($file, $enc))
  $exports = @(); $lastImp = -1
  for ($k = 0; $k -lt $lines.Count; $k++) {
    $l = $lines[$k]
    if ($l -match "^import \{ (.+) \} from '(.+)';\s*$") {
      $target = Resolve-Spec $m.Path $Matches[2]
      if (-not $nameOf.ContainsKey($target)) { throw "$($m.Path): unknown import '$($Matches[2])'" }
      if (-not $loaded.ContainsKey($target)) { throw "$($m.Path): imports '$target' before it is bundled (fix module order)" }
      $lines[$k] = "const { $($Matches[1]) } = __M.$($nameOf[$target]);"; $lastImp = $k
    } elseif ($l -match '^import ') {
      throw "$($m.Path):$($k+1): unsupported import form: $l"
    } elseif ($l -match '^export (const|let|var|class|function\*?|async function) ([A-Za-z_$][\w$]*)') {
      $exports += $Matches[2]; $lines[$k] = $l.Substring(7)
    } elseif ($l -match '^export ') {
      throw "$($m.Path):$($k+1): unsupported export form: $l"
    }
  }
  if ($lastImp -ge 0 -and $lastImp + 1 -lt $lines.Count -and $lines[$lastImp + 1] -eq '') { $lines.RemoveAt($lastImp + 1) }

  $out.Add("  // --- $($m.Path) ---")
  $out.Add("  __M.$($m.Name) = (function() {")
  foreach ($l in $lines) { $out.Add($l) }
  $out.Add('')
  if ($exports.Count) { $out.Add("return { $($exports -join ', ') };") } else { $out.Add('') }
  $out.Add('  })();')
  $out.Add('')
  $loaded[$m.Path] = $true
}
$out.Add('})();')
$out.Add('</script>')
for ($k = $tagIdx + 1; $k -lt $html.Length; $k++) { $out.Add($html[$k]) }

New-Item -ItemType Directory -Force -Path (Split-Path $OutFile) | Out-Null
[System.IO.File]::WriteAllText($OutFile, (($out -join "`n") + "`n"), $enc)
"Built $OutFile ($((Get-Item $OutFile).Length) bytes)"
