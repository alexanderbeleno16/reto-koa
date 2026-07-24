[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$sourceScriptRoot = $PSScriptRoot
$script:Passed = 0
$script:Failed = 0
$managedEnvironmentNames = @(
    'FAKE_TOOL_LOG', 'FAKE_DOCKER_STATE', 'FAKE_NODE_VERSION', 'FAKE_NPM_VERSION',
    'FAKE_UV_VERSION', 'FAKE_PYTHON_VERSION', 'FAKE_NPM_FAIL_MATCH',
    'FAKE_NPM_FAIL_CODE', 'FAKE_UV_FAIL_MATCH', 'FAKE_UV_FAIL_CODE',
    'FAKE_UV_REQUIRE_PROJECT',
    'FAKE_DOCKER_FAIL_MATCH', 'FAKE_DOCKER_FAIL_CODE', 'FAKE_DOCKER_UP_STATE',
    'APP_PORT', 'GATEWAY_BASE_URL'
)
$originalEnvironment = @{}
foreach ($name in $managedEnvironmentNames) {
    $originalEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
$originalPath = $env:PATH
$tempBase = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
$testRoot = Join-Path $tempBase "reto-koa-verifier-tests-$([guid]::NewGuid().ToString('N'))"
$fixtureRoot = Join-Path $testRoot 'repo'
$fixtureScripts = Join-Path $fixtureRoot '.agents\skills\reto-koa-verify-change\scripts'
$fakeBin = Join-Path $testRoot 'fake-bin'
$fakeLog = Join-Path $testRoot 'fake-tools.log'
$fakeState = Join-Path $testRoot 'docker-state.txt'
$verifyScript = Join-Path $fixtureScripts 'verify.ps1'
$verifyLauncher = Join-Path $fixtureScripts 'verify.cmd'

function Write-Utf8NoBom {
    param([string]$Path, [string]$Content)
    [System.IO.File]::WriteAllText($Path, $Content, [System.Text.UTF8Encoding]::new($false))
}

function Set-ProcessEnvironment {
    param([string]$Name, [AllowNull()][string]$Value)
    [Environment]::SetEnvironmentVariable($Name, $Value, 'Process')
}

function Reset-Fakes {
    foreach ($name in $managedEnvironmentNames) { Set-ProcessEnvironment $name $null }
    Set-ProcessEnvironment 'FAKE_TOOL_LOG' $fakeLog
    Set-ProcessEnvironment 'FAKE_DOCKER_STATE' $fakeState
    Set-ProcessEnvironment 'FAKE_NODE_VERSION' 'v22.22.3'
    Set-ProcessEnvironment 'FAKE_NPM_VERSION' '10.9.8'
    Set-ProcessEnvironment 'FAKE_UV_VERSION' 'uv 0.8.17'
    Set-ProcessEnvironment 'FAKE_PYTHON_VERSION' 'Python 3.12.11'
    [System.IO.File]::WriteAllText($fakeLog, '', [System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::WriteAllText($fakeState, '', [System.Text.UTF8Encoding]::new($false))
}

function Set-DockerState {
    param([string[]]$Services = @())
    [System.IO.File]::WriteAllLines($fakeState, @($Services), [System.Text.UTF8Encoding]::new($false))
}

function Get-DockerState {
    if (Test-Path -LiteralPath $fakeState) {
        [System.IO.File]::ReadAllLines($fakeState) | Where-Object { $_.Trim() }
    }
}

function Get-FakeLog {
    if (Test-Path -LiteralPath $fakeLog) {
        [System.IO.File]::ReadAllLines($fakeLog) | Where-Object { $_.Trim() }
    }
}

function Get-OutputText {
    param($Result)
    return (($Result.Output | ForEach-Object { $_.ToString() }) -join "`n")
}

function Invoke-Launcher {
    param([string[]]$Arguments, [string]$WorkingDirectory = $fixtureRoot)
    Push-Location $WorkingDirectory
    $previousErrorActionPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = @(& $verifyLauncher @Arguments 2>&1)
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousErrorActionPreference
        Pop-Location
    }
    return [pscustomobject]@{ ExitCode = $exitCode; Output = $output }
}

function Invoke-ReturningVerifier {
    param(
        [ValidateSet('web', 'api', 'gateway', 'full')][string]$Mode,
        [int]$GatewayPort = 18080
    )
    Push-Location $fixtureRoot
    $previousErrorActionPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = @(
            & $verifyScript -Mode $Mode -GatewayPort $GatewayPort -ReturnExitCode 2>&1
        )
    }
    finally {
        $ErrorActionPreference = $previousErrorActionPreference
        Pop-Location
    }
    if ($output.Count -eq 0) { throw 'Returning verifier produced no exit code.' }
    return [pscustomobject]@{ ExitCode = [int]$output[-1]; Output = $output }
}

function Assert-True {
    param([bool]$Condition, [string]$Message)
    if (-not $Condition) { throw $Message }
}

function Assert-Equal {
    param([AllowNull()]$Expected, [AllowNull()]$Actual, [string]$Message)
    if ($Expected -ne $Actual) { throw "$Message Expected '$Expected', found '$Actual'." }
}

function Assert-Sequence {
    param([string[]]$Lines, [string[]]$Expected, [string]$Message)
    $cursor = 0
    foreach ($line in $Expected) {
        $found = $false
        while ($cursor -lt $Lines.Count) {
            if ($Lines[$cursor] -eq $line) { $found = $true; $cursor += 1; break }
            $cursor += 1
        }
        if (-not $found) {
            throw "$Message Missing ordered log entry '$line'. Log: $($Lines -join ' | ')"
        }
    }
}

function Invoke-TestCase {
    param([string]$Name, [scriptblock]$Body)
    try {
        & $Body
        $script:Passed += 1
        Write-Host "PASS: $Name"
    }
    catch {
        $script:Failed += 1
        [Console]::Error.WriteLine("FAIL: $Name - $($_.Exception.Message)")
    }
}

try {
    New-Item -ItemType Directory -Path $fixtureScripts, $fakeBin -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $fixtureRoot 'apps\web\node_modules') -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $fixtureRoot 'apps\api\.venv') -Force | Out-Null
    Write-Utf8NoBom (Join-Path $fixtureRoot 'apps\api\pyproject.toml') "[project]`nname = `"fixture`"`nversion = `"0.0.0`"`n"
    Copy-Item -LiteralPath (Join-Path $sourceScriptRoot 'verify.ps1') -Destination $verifyScript
    Copy-Item -LiteralPath (Join-Path $sourceScriptRoot 'verify.cmd') -Destination $verifyLauncher
    Copy-Item -LiteralPath (Join-Path $sourceScriptRoot 'test-fake-tool.ps1') -Destination (Join-Path $fakeBin 'fake-tool.ps1')
    Write-Utf8NoBom (Join-Path $fixtureRoot '.env') "COMPREFACE_POSTGRES_PASSWORD=test-only-password`n"

    foreach ($tool in @('node', 'npm', 'uv', 'docker')) {
        $wrapper = @"
@echo off
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0fake-tool.ps1" $tool %*
exit /b %ERRORLEVEL%
"@
        $fileName = if ($tool -eq 'npm') { 'npm.cmd' } else { "$tool.cmd" }
        Write-Utf8NoBom (Join-Path $fakeBin $fileName) $wrapper
    }

    $env:PATH = "$fakeBin;$originalPath"
    Reset-Fakes

    Invoke-TestCase 'web mode routes through launcher in order' {
        Reset-Fakes
        $result = Invoke-Launcher @('-Mode', 'web')
        Assert-Equal 0 $result.ExitCode 'Web launcher exit code.'
        Assert-Sequence (Get-FakeLog) @(
            'node --version', 'npm --version', 'npm run test:ci', 'npm run build'
        ) 'Web command order.'
    }

    Invoke-TestCase 'api mode uses frozen no-sync commands in order' {
        Reset-Fakes
        $result = Invoke-Launcher @('-Mode', 'api')
        Assert-Equal 0 $result.ExitCode 'API launcher exit code.'
        Assert-Sequence (Get-FakeLog) @(
            'uv --version',
            'uv run --frozen --no-sync python --version',
            'uv run --frozen --no-sync ruff check .',
            'uv run --frozen --no-sync mypy app',
            'uv run --frozen --no-sync pytest'
        ) 'API command order.'
    }

    Invoke-TestCase 'api Python preflight runs inside the uv project' {
        Reset-Fakes
        Set-ProcessEnvironment 'FAKE_UV_REQUIRE_PROJECT' 'true'
        $result = Invoke-Launcher @('-Mode', 'api')
        Assert-Equal 0 $result.ExitCode 'API project-aware preflight exit code.'
    }

    Invoke-TestCase 'full mode orders boundaries, names timeouts, and avoids volume deletion' {
        Reset-Fakes
        $result = Invoke-Launcher @(
            '-Mode', 'full', '-GatewayStartupTimeoutSeconds', '41',
            '-GatewayCleanupTimeoutSeconds', '17'
        )
        Assert-Equal 0 $result.ExitCode 'Full launcher exit code.'
        $log = Get-FakeLog
        Assert-Sequence $log @(
            'npm run build',
            'uv run --frozen --no-sync ruff check .',
            'uv run --frozen --no-sync pytest',
            'docker info',
            'docker compose ps --status running --services api web',
            'docker compose config --quiet',
            'docker compose build api web',
            'docker compose up -d --no-deps --wait --wait-timeout 41 api web',
            'uv run --frozen --no-sync pytest smoke/test_gateway.py',
            'docker compose stop --timeout 17 api web'
        ) 'Full command order.'
        $joined = $log -join "`n"
        Assert-True (-not $joined.Contains('compose down')) 'Verifier must not call docker compose down.'
        Assert-True (-not $joined.Contains('--volumes')) 'Verifier must not delete Docker volumes.'
        Assert-Equal 0 (@(Get-DockerState)).Count 'Gateway cleanup should leave no fake services.'
    }

    Invoke-TestCase 'ambiguous command failure is unclassified and preserves exit code' {
        Reset-Fakes
        Set-ProcessEnvironment 'FAKE_NPM_FAIL_MATCH' 'run test:ci'
        Set-ProcessEnvironment 'FAKE_NPM_FAIL_CODE' '23'
        $result = Invoke-Launcher @('-Mode', 'web')
        $text = Get-OutputText $result
        Assert-Equal 23 $result.ExitCode 'npm failure exit code propagation.'
        Assert-True $text.Contains('[UNCLASSIFIED]') 'Ambiguous npm failure must be unclassified.'
        Assert-True $text.Contains('FAKE npm failure') 'Underlying command diagnostics must be preserved.'
        Assert-True (-not ((Get-FakeLog) -contains 'npm run build')) 'Build must not run after test failure.'
    }

    Invoke-TestCase 'pinned Node mismatch is an environment preflight failure' {
        Reset-Fakes
        Set-ProcessEnvironment 'FAKE_NODE_VERSION' 'v22.21.0'
        $result = Invoke-Launcher @('-Mode', 'web')
        $text = Get-OutputText $result
        Assert-Equal 1 $result.ExitCode 'Node mismatch exit code.'
        Assert-True $text.Contains('[ENVIRONMENT]') 'Node mismatch must be environment-classified.'
        Assert-True $text.Contains('Expected Node v22.22.3') 'Node mismatch should name the expected version.'
        Assert-True (-not ((Get-FakeLog) -contains 'npm --version')) 'npm must not run after Node mismatch.'
    }

    Invoke-TestCase 'pinned npm, uv, and Python mismatches stop at their preflight' {
        $cases = @(
            @{
                EnvironmentName = 'FAKE_NPM_VERSION'
                Value = '10.9.7'
                Mode = 'web'
                ExpectedMessage = 'Expected npm 10.9.8'
                ForbiddenLog = 'npm run test:ci'
            },
            @{
                EnvironmentName = 'FAKE_UV_VERSION'
                Value = 'uv 0.8.16'
                Mode = 'api'
                ExpectedMessage = 'Expected uv 0.8.17'
                ForbiddenLog = 'uv run --frozen --no-sync python --version'
            },
            @{
                EnvironmentName = 'FAKE_PYTHON_VERSION'
                Value = 'Python 3.12.10'
                Mode = 'api'
                ExpectedMessage = 'Expected API Python 3.12.11'
                ForbiddenLog = 'uv run --frozen --no-sync ruff check .'
            }
        )

        foreach ($case in $cases) {
            Reset-Fakes
            Set-ProcessEnvironment $case.EnvironmentName $case.Value
            $result = Invoke-Launcher @('-Mode', $case.Mode)
            $text = Get-OutputText $result
            Assert-Equal 1 $result.ExitCode "$($case.EnvironmentName) mismatch exit code."
            Assert-True $text.Contains('[ENVIRONMENT]') "$($case.EnvironmentName) mismatch classification."
            Assert-True $text.Contains($case.ExpectedMessage) "$($case.EnvironmentName) expected-version message."
            Assert-True (-not ((Get-FakeLog) -contains $case.ForbiddenLog)) "$($case.EnvironmentName) must stop later execution."
        }
    }

    Invoke-TestCase 'launcher refuses execution outside repository root before tools run' {
        Reset-Fakes
        $result = Invoke-Launcher @('-Mode', 'web') (Join-Path $fixtureRoot 'apps')
        $text = Get-OutputText $result
        Assert-Equal 1 $result.ExitCode 'Wrong-root exit code.'
        Assert-True $text.Contains('[ENVIRONMENT]') 'Wrong root must be environment-classified.'
        Assert-True $text.Contains('Run verification from the repository root') 'Wrong-root message.'
        Assert-Equal 0 (@(Get-FakeLog)).Count 'No tools should run from the wrong directory.'
    }

    Invoke-TestCase 'gateway refuses already-running services without mutation' {
        Reset-Fakes
        Set-DockerState @('api')
        $result = Invoke-Launcher @('-Mode', 'gateway')
        $text = Get-OutputText $result
        $logText = (Get-FakeLog) -join "`n"
        Assert-Equal 1 $result.ExitCode 'Already-running gateway exit code.'
        Assert-True $text.Contains('[ENVIRONMENT]') 'Active gateway refusal must be environment-classified.'
        Assert-True $text.Contains('Already running: api') 'Active gateway message.'
        Assert-True (-not $logText.Contains('compose build')) 'Active gateway must not build.'
        Assert-True (-not $logText.Contains('compose up')) 'Active gateway must not start.'
        Assert-True (-not $logText.Contains('compose stop')) 'Active gateway must not stop existing services.'
        Assert-Equal 'api' (@(Get-DockerState))[0] 'Existing API state must remain unchanged.'
    }

    Invoke-TestCase 'partial startup failure stops only newly started services' {
        Reset-Fakes
        Set-ProcessEnvironment 'FAKE_DOCKER_FAIL_MATCH' 'compose up'
        Set-ProcessEnvironment 'FAKE_DOCKER_FAIL_CODE' '17'
        Set-ProcessEnvironment 'FAKE_DOCKER_UP_STATE' 'api'
        $result = Invoke-Launcher @('-Mode', 'gateway')
        $text = Get-OutputText $result
        $log = Get-FakeLog
        Assert-Equal 17 $result.ExitCode 'Startup failure exit code propagation.'
        Assert-True $text.Contains('[UNCLASSIFIED]') 'Startup failure must remain unclassified.'
        Assert-True ($log -contains 'docker compose stop --timeout 60 api') 'Cleanup must stop only the new API.'
        Assert-True (-not ($log -contains 'docker compose stop --timeout 60 api web')) 'Cleanup must not assume web started.'
        Assert-Equal 0 (@(Get-DockerState)).Count 'Partial startup cleanup should clear state.'
    }

    Invoke-TestCase 'gateway restores caller environment after success' {
        Reset-Fakes
        Set-ProcessEnvironment 'APP_PORT' '17777'
        Set-ProcessEnvironment 'GATEWAY_BASE_URL' 'http://original.invalid'
        $result = Invoke-ReturningVerifier -Mode gateway -GatewayPort 18888
        Assert-Equal 0 $result.ExitCode 'Returning gateway exit code.'
        Assert-Equal '17777' $env:APP_PORT 'APP_PORT restoration.'
        Assert-Equal 'http://original.invalid' $env:GATEWAY_BASE_URL 'GATEWAY_BASE_URL restoration.'
    }

    Invoke-TestCase 'cleanup failure is final and reports remaining state' {
        Reset-Fakes
        Set-ProcessEnvironment 'FAKE_DOCKER_FAIL_MATCH' 'compose stop'
        Set-ProcessEnvironment 'FAKE_DOCKER_FAIL_CODE' '31'
        $result = Invoke-Launcher @('-Mode', 'gateway')
        $text = Get-OutputText $result
        Assert-Equal 31 $result.ExitCode 'Cleanup failure exit code.'
        Assert-True $text.Contains('[UNCLASSIFIED]') 'Cleanup failure must remain unclassified.'
        Assert-True $text.Contains('remaining services: api, web') 'Cleanup must report remaining services.'
        Assert-Equal 2 (@(Get-DockerState)).Count 'Failed cleanup must leave both services visible.'
    }

    Invoke-TestCase 'primary failure survives cleanup failure with both diagnostics' {
        Reset-Fakes
        Set-ProcessEnvironment 'FAKE_UV_FAIL_MATCH' 'pytest smoke/test_gateway.py'
        Set-ProcessEnvironment 'FAKE_UV_FAIL_CODE' '23'
        Set-ProcessEnvironment 'FAKE_DOCKER_FAIL_MATCH' 'compose stop'
        Set-ProcessEnvironment 'FAKE_DOCKER_FAIL_CODE' '31'
        $result = Invoke-Launcher @('-Mode', 'gateway')
        $text = Get-OutputText $result
        Assert-Equal 23 $result.ExitCode 'Primary smoke failure exit code must win.'
        Assert-True $text.Contains('CLEANUP FAILURE after primary failure') 'Cleanup diagnostic must be reported.'
        Assert-True $text.Contains("'Public gateway smoke' failed with exit code 23") 'Primary diagnostic must be preserved.'
        Assert-True $text.Contains('remaining services: api, web') 'Cleanup diagnostic must include remaining state.'
    }
}
finally {
    $env:PATH = $originalPath
    foreach ($name in $managedEnvironmentNames) {
        Set-ProcessEnvironment $name $originalEnvironment[$name]
    }
    $resolvedTestRoot = [System.IO.Path]::GetFullPath($testRoot)
    $safePrefix = $tempBase.TrimEnd([char[]]'\/') + [System.IO.Path]::DirectorySeparatorChar
    $isUnderTemp = $resolvedTestRoot.StartsWith($safePrefix, [System.StringComparison]::OrdinalIgnoreCase)
    $hasExpectedName = [System.IO.Path]::GetFileName($resolvedTestRoot).StartsWith(
        'reto-koa-verifier-tests-', [System.StringComparison]::OrdinalIgnoreCase
    )
    if ($isUnderTemp -and $hasExpectedName -and (Test-Path -LiteralPath $resolvedTestRoot)) {
        Remove-Item -LiteralPath $resolvedTestRoot -Recurse -Force
    }
}

Write-Host "Verifier behavior tests: $script:Passed passed, $script:Failed failed."
if ($script:Failed -gt 0) { exit 1 }
exit 0
