param(
    [Parameter(Mandatory = $true)][string]$Tool,
    [switch]$d,
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$ToolArgs = @()
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$utf8 = [System.Text.UTF8Encoding]::new($false)
if ($d) {
    $normalizedArguments = [System.Collections.Generic.List[string]]::new()
    $normalizedArguments.AddRange([string[]]$ToolArgs)
    $upIndex = $normalizedArguments.IndexOf('up')
    if ($upIndex -ge 0) {
        $normalizedArguments.Insert($upIndex + 1, '-d')
    }
    else {
        $normalizedArguments.Add('-d')
    }
    $ToolArgs = $normalizedArguments.ToArray()
}
$argumentsText = $ToolArgs -join ' '
[System.IO.File]::AppendAllText(
    $env:FAKE_TOOL_LOG,
    "$Tool $argumentsText`n",
    $utf8
)

function Get-EnvironmentValue {
    param([Parameter(Mandatory = $true)][string]$Name, [string]$Default = '')
    $value = [Environment]::GetEnvironmentVariable($Name, 'Process')
    if ([string]::IsNullOrEmpty($value)) { return $Default }
    return $value
}

function Get-FailureCode {
    param([Parameter(Mandatory = $true)][string]$Prefix)
    $raw = Get-EnvironmentValue "FAKE_${Prefix}_FAIL_CODE" '1'
    return [int]$raw
}

function Test-ConfiguredFailure {
    param([Parameter(Mandatory = $true)][string]$Prefix)
    $match = Get-EnvironmentValue "FAKE_${Prefix}_FAIL_MATCH"
    return -not [string]::IsNullOrWhiteSpace($match) -and $argumentsText.Contains($match)
}

function Read-State {
    if (-not (Test-Path -LiteralPath $env:FAKE_DOCKER_STATE)) { return @() }
    return @(
        [System.IO.File]::ReadAllLines($env:FAKE_DOCKER_STATE) |
            ForEach-Object { $_.Trim() } |
            Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
    )
}

function Write-State {
    param([string[]]$Services = @())
    [System.IO.File]::WriteAllLines(
        $env:FAKE_DOCKER_STATE,
        @($Services | Sort-Object -Unique),
        $utf8
    )
}

switch ($Tool) {
    'node' {
        if (Test-ConfiguredFailure 'NODE') {
            [Console]::Error.WriteLine("FAKE node failure: $argumentsText")
            exit (Get-FailureCode 'NODE')
        }
        if ($argumentsText -eq '--version') {
            Write-Output (Get-EnvironmentValue 'FAKE_NODE_VERSION' 'v22.22.3')
            exit 0
        }
    }
    'npm' {
        if (Test-ConfiguredFailure 'NPM') {
            [Console]::Error.WriteLine("FAKE npm failure: $argumentsText")
            exit (Get-FailureCode 'NPM')
        }
        if ($argumentsText -eq '--version') {
            Write-Output (Get-EnvironmentValue 'FAKE_NPM_VERSION' '10.9.8')
            exit 0
        }
    }
    'uv' {
        if (Test-ConfiguredFailure 'UV') {
            [Console]::Error.WriteLine("FAKE uv failure: $argumentsText")
            exit (Get-FailureCode 'UV')
        }
        if ($argumentsText -eq '--version') {
            Write-Output (Get-EnvironmentValue 'FAKE_UV_VERSION' 'uv 0.8.17')
            exit 0
        }
        if ($argumentsText -eq 'run --frozen --no-sync python --version') {
            if ((Get-EnvironmentValue 'FAKE_UV_REQUIRE_PROJECT') -eq 'true') {
                $projectPath = Join-Path (Get-Location).Path 'pyproject.toml'
                if (-not (Test-Path -LiteralPath $projectPath)) {
                    [Console]::Error.WriteLine('FAKE uv refused to run outside a project')
                    exit 41
                }
            }
            Write-Output (Get-EnvironmentValue 'FAKE_PYTHON_VERSION' 'Python 3.12.11')
            exit 0
        }
    }
    'docker' {
        if ($argumentsText -eq 'info') {
            if (Test-ConfiguredFailure 'DOCKER') {
                [Console]::Error.WriteLine('FAKE docker daemon failure')
                exit (Get-FailureCode 'DOCKER')
            }
            Write-Output 'Fake Docker daemon available'
            exit 0
        }
        if ($argumentsText -eq 'compose version') {
            Write-Output 'Docker Compose version v2.99.0-fake'
            exit 0
        }
        if ($argumentsText -eq 'compose ps --status running --services api web') {
            if (Test-ConfiguredFailure 'DOCKER') {
                [Console]::Error.WriteLine('FAKE docker state inspection failure')
                exit (Get-FailureCode 'DOCKER')
            }
            Read-State | ForEach-Object { Write-Output $_ }
            exit 0
        }
        if ($argumentsText.StartsWith('compose up ')) {
            $requestedState = Get-EnvironmentValue 'FAKE_DOCKER_UP_STATE' 'api,web'
            Write-State @($requestedState.Split(',') | ForEach-Object { $_.Trim() })
            if (Test-ConfiguredFailure 'DOCKER') {
                [Console]::Error.WriteLine("FAKE docker startup failure: $argumentsText")
                exit (Get-FailureCode 'DOCKER')
            }
            Write-Output 'Fake gateway started'
            exit 0
        }
        if ($argumentsText.StartsWith('compose stop ')) {
            if (Test-ConfiguredFailure 'DOCKER') {
                [Console]::Error.WriteLine("FAKE docker cleanup failure: $argumentsText")
                exit (Get-FailureCode 'DOCKER')
            }
            $remaining = @(Read-State | Where-Object { $_ -notin $ToolArgs })
            Write-State $remaining
            Write-Output 'Fake gateway stopped'
            exit 0
        }
        if (Test-ConfiguredFailure 'DOCKER') {
            [Console]::Error.WriteLine("FAKE docker failure: $argumentsText")
            exit (Get-FailureCode 'DOCKER')
        }
    }
}

Write-Output "FAKE $Tool success: $argumentsText"
exit 0
