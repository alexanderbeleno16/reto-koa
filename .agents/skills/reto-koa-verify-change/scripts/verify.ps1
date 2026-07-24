[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('web', 'api', 'gateway', 'full')]
    [string]$Mode,

    [switch]$Prettier,

    [ValidateRange(1024, 65535)]
    [int]$GatewayPort = 18080,

    [ValidateRange(1, 600)]
    [int]$GatewayStartupTimeoutSeconds = 60,

    [ValidateRange(1, 600)]
    [int]$GatewayCleanupTimeoutSeconds = 60,

    [Parameter(DontShow = $true)]
    [switch]$ReturnExitCode
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:CompletedSteps = [System.Collections.Generic.List[string]]::new()
$script:FinalExitCode = 0
$repositoryRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..\..'))
$webRoot = Join-Path $repositoryRoot 'apps\web'
$apiRoot = Join-Path $repositoryRoot 'apps\api'

function New-VerificationException {
    param(
        [Parameter(Mandatory = $true)]
        [ValidateSet('ENVIRONMENT', 'UNCLASSIFIED')]
        [string]$Classification,

        [Parameter(Mandatory = $true)]
        [string]$Message,

        [ValidateRange(1, 2147483647)]
        [int]$ExitCode = 1
    )

    $exception = [System.InvalidOperationException]::new("[$Classification] $Message")
    $exception.Data['ExitCode'] = $ExitCode
    return $exception
}

function Get-FailureExitCode {
    param([Parameter(Mandatory = $true)][System.Exception]$Exception)

    if ($Exception.Data.Contains('ExitCode')) {
        return [int]$Exception.Data['ExitCode']
    }

    return 1
}

function Throw-EnvironmentFailure {
    param(
        [Parameter(Mandatory = $true)][string]$Message,
        [ValidateRange(1, 2147483647)][int]$ExitCode = 1
    )

    throw (New-VerificationException -Classification ENVIRONMENT -Message $Message -ExitCode $ExitCode)
}

function Throw-UnclassifiedFailure {
    param(
        [Parameter(Mandatory = $true)][string]$Message,
        [ValidateRange(1, 2147483647)][int]$ExitCode = 1
    )

    throw (New-VerificationException -Classification UNCLASSIFIED -Message $Message -ExitCode $ExitCode)
}

function Assert-RepositoryRoot {
    $currentDirectory = [System.IO.Path]::GetFullPath((Get-Location).Path).TrimEnd([char[]]'\/')
    $expectedDirectory = $repositoryRoot.TrimEnd([char[]]'\/')
    if ($currentDirectory -ine $expectedDirectory) {
        Throw-EnvironmentFailure "Run verification from the repository root '$repositoryRoot'; current directory is '$currentDirectory'."
    }
}

function Assert-Command {
    param([Parameter(Mandatory = $true)][string]$Name)

    if ($null -eq (Get-Command $Name -ErrorAction SilentlyContinue)) {
        Throw-EnvironmentFailure "Required command '$Name' was not found."
    }
}

function Assert-Path {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Description
    )

    if (-not (Test-Path -LiteralPath $Path)) {
        Throw-EnvironmentFailure "Missing $Description at '$Path'. Verification does not restore host dependencies."
    }
}

function Invoke-PreflightCommand {
    param(
        [Parameter(Mandatory = $true)][string]$Label,
        [Parameter(Mandatory = $true)][string]$Command,
        [Parameter()][string[]]$Arguments = @()
    )

    $output = @(& $Command @Arguments 2>&1)
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) {
        Throw-EnvironmentFailure "Preflight '$Label' failed with exit code $exitCode." -ExitCode $exitCode
    }

    return (($output | ForEach-Object { $_.ToString() }) -join "`n").Trim()
}

function Assert-WebToolchain {
    Assert-Command 'node'
    Assert-Command 'npm.cmd'
    Assert-Path (Join-Path $webRoot 'node_modules') 'web dependencies'

    $nodeVersion = Invoke-PreflightCommand 'Node version' 'node' @('--version')
    if ($nodeVersion -ne 'v22.22.3') {
        Throw-EnvironmentFailure "Expected Node v22.22.3, found '$nodeVersion'."
    }

    $npmVersion = Invoke-PreflightCommand 'npm version' 'npm.cmd' @('--version')
    if ($npmVersion -ne '10.9.8') {
        Throw-EnvironmentFailure "Expected npm 10.9.8, found '$npmVersion'."
    }
}

function Assert-ApiToolchain {
    Assert-Command 'uv'
    Assert-Path (Join-Path $apiRoot '.venv') 'API virtual environment'

    $uvVersion = Invoke-PreflightCommand 'uv version' 'uv' @('--version')
    if ($uvVersion -notmatch '^uv 0\.8\.17(?:\s|$)') {
        Throw-EnvironmentFailure "Expected uv 0.8.17, found '$uvVersion'."
    }

    Push-Location $apiRoot
    try {
        $pythonVersion = Invoke-PreflightCommand 'API Python version' 'uv' @(
            'run', '--frozen', '--no-sync', 'python', '--version'
        )
    }
    finally {
        Pop-Location
    }
    if ($pythonVersion -ne 'Python 3.12.11') {
        Throw-EnvironmentFailure "Expected API Python 3.12.11, found '$pythonVersion'."
    }
}

function Assert-DockerToolchain {
    Assert-Command 'docker'
    $null = Invoke-PreflightCommand 'Docker daemon' 'docker' @('info')
    $composeVersion = Invoke-PreflightCommand 'Docker Compose' 'docker' @('compose', 'version')
    if ([string]::IsNullOrWhiteSpace($composeVersion)) {
        Throw-EnvironmentFailure 'Docker Compose returned an empty version response.'
    }
}

function Assert-GatewayEnvironment {
    $environmentPath = Join-Path $repositoryRoot '.env'
    Assert-Path $environmentPath 'uncommitted Compose environment file'

    $contents = Get-Content -LiteralPath $environmentPath -Raw
    $passwordMatch = [regex]::Match(
        $contents,
        '(?m)^\s*COMPREFACE_POSTGRES_PASSWORD\s*=\s*(.*?)\s*$'
    )
    $password = if ($passwordMatch.Success) {
        $passwordMatch.Groups[1].Value.Trim().Trim('"').Trim("'")
    }
    else {
        ''
    }
    if ([string]::IsNullOrWhiteSpace($password)) {
        Throw-EnvironmentFailure 'COMPREFACE_POSTGRES_PASSWORD must be non-blank in the uncommitted .env file.'
    }
}

function Invoke-Checked {
    param(
        [Parameter(Mandatory = $true)][string]$Label,
        [Parameter(Mandatory = $true)][string]$WorkingDirectory,
        [Parameter(Mandatory = $true)][string]$Command,
        [Parameter()][string[]]$Arguments = @()
    )

    Write-Host "==> $Label"
    Push-Location $WorkingDirectory
    try {
        & $Command @Arguments
        $exitCode = $LASTEXITCODE
        if ($exitCode -ne 0) {
            Throw-UnclassifiedFailure "'$Label' failed with exit code $exitCode. Review the command diagnostics before assigning cause." -ExitCode $exitCode
        }
        $script:CompletedSteps.Add($Label)
    }
    finally {
        Pop-Location
    }
}

function Get-RunningGatewayServices {
    param(
        [Parameter(Mandatory = $true)]
        [ValidateSet('ENVIRONMENT', 'UNCLASSIFIED')]
        [string]$FailureClassification
    )

    $output = @(& docker compose ps --status running --services api web 2>&1)
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) {
        $message = "Unable to inspect running gateway services (exit $exitCode)."
        if ($FailureClassification -eq 'ENVIRONMENT') {
            Throw-EnvironmentFailure $message -ExitCode $exitCode
        }
        Throw-UnclassifiedFailure $message -ExitCode $exitCode
    }

    return @(
        $output |
            ForEach-Object { $_.ToString().Trim() } |
            Where-Object { $_ -in @('api', 'web') } |
            Sort-Object -Unique
    )
}

function Invoke-WebVerification {
    Assert-WebToolchain
    Invoke-Checked 'Web unit tests' $webRoot 'npm.cmd' @('run', 'test:ci')
    Invoke-Checked 'Web production build' $webRoot 'npm.cmd' @('run', 'build')

    if ($Prettier) {
        $prettierCommand = Join-Path $webRoot 'node_modules\.bin\prettier.cmd'
        Assert-Path $prettierCommand 'local Prettier executable'
        Invoke-Checked 'Web Prettier check' $webRoot $prettierCommand @('--check', '.')
    }
}

function Invoke-ApiVerification {
    Assert-ApiToolchain
    $uvPrefix = @('run', '--frozen', '--no-sync')
    Invoke-Checked 'API Ruff' $apiRoot 'uv' ($uvPrefix + @('ruff', 'check', '.'))
    Invoke-Checked 'API strict mypy' $apiRoot 'uv' ($uvPrefix + @('mypy', 'app'))
    Invoke-Checked 'API pytest' $apiRoot 'uv' ($uvPrefix + @('pytest'))
}

function Invoke-GatewayCleanup {
    param([Parameter(Mandatory = $true)][string[]]$Services)

    if ($Services.Count -eq 0) {
        return
    }

    Write-Host "==> Stop gateway services started by this invocation: $($Services -join ', ')"
    & docker compose stop --timeout $GatewayCleanupTimeoutSeconds @Services
    $stopExitCode = $LASTEXITCODE

    $remainingServices = @()
    $inspectionFailure = $null
    try {
        $runningServices = @(Get-RunningGatewayServices -FailureClassification UNCLASSIFIED)
        $remainingServices = @($runningServices | Where-Object { $_ -in $Services })
    }
    catch {
        $inspectionFailure = $_.Exception
    }

    $remainingState = if ($remainingServices.Count -gt 0) {
        $remainingServices -join ', '
    }
    elseif ($null -ne $inspectionFailure) {
        'inspection unavailable'
    }
    else {
        'none'
    }

    if ($stopExitCode -ne 0) {
        Throw-UnclassifiedFailure "Gateway cleanup failed with exit code $stopExitCode; remaining services: $remainingState." -ExitCode $stopExitCode
    }
    if ($null -ne $inspectionFailure) {
        throw $inspectionFailure
    }
    if ($remainingServices.Count -gt 0) {
        Throw-UnclassifiedFailure "Gateway cleanup reported success but services remain running: $remainingState."
    }

    $script:CompletedSteps.Add('Gateway cleanup')
}

function Invoke-GatewayVerification {
    Assert-ApiToolchain
    Assert-DockerToolchain
    Assert-GatewayEnvironment

    $priorServices = @(Get-RunningGatewayServices -FailureClassification ENVIRONMENT)
    if ($priorServices.Count -gt 0) {
        Throw-EnvironmentFailure "Refusing to mutate an active gateway. Already running: $($priorServices -join ', ')."
    }

    $previousAppPort = $env:APP_PORT
    $previousGatewayBaseUrl = $env:GATEWAY_BASE_URL
    $primaryFailure = $null
    $cleanupFailure = $null

    try {
        $env:APP_PORT = [string]$GatewayPort
        $env:GATEWAY_BASE_URL = "http://localhost:$GatewayPort"

        try {
            Invoke-Checked 'Compose configuration' $repositoryRoot 'docker' @('compose', 'config', '--quiet')
            Invoke-Checked 'Gateway image build' $repositoryRoot 'docker' @('compose', 'build', 'api', 'web')
            Invoke-Checked 'Gateway startup and health wait' $repositoryRoot 'docker' @(
                'compose', 'up', '-d', '--no-deps', '--wait', '--wait-timeout',
                [string]$GatewayStartupTimeoutSeconds, 'api', 'web'
            )

            $runningAfterStartup = @(Get-RunningGatewayServices -FailureClassification UNCLASSIFIED)
            $missingServices = @(@('api', 'web') | Where-Object { $_ -notin $runningAfterStartup })
            if ($missingServices.Count -gt 0) {
                Throw-UnclassifiedFailure "Gateway startup returned success but services are not running: $($missingServices -join ', ')."
            }

            Invoke-Checked 'Public gateway smoke' $apiRoot 'uv' @(
                'run', '--frozen', '--no-sync', 'pytest', 'smoke/test_gateway.py'
            )
        }
        catch {
            $primaryFailure = $_.Exception
        }
        finally {
            try {
                $currentServices = @(Get-RunningGatewayServices -FailureClassification UNCLASSIFIED)
                $startedServices = @(
                    $currentServices | Where-Object { $_ -notin $priorServices }
                )
                Invoke-GatewayCleanup -Services $startedServices
            }
            catch {
                $cleanupFailure = $_.Exception
            }

            $env:APP_PORT = $previousAppPort
            $env:GATEWAY_BASE_URL = $previousGatewayBaseUrl
        }
    }
    catch {
        if ($null -eq $primaryFailure) {
            $primaryFailure = $_.Exception
        }
    }

    if ($null -ne $primaryFailure) {
        if ($null -ne $cleanupFailure) {
            [Console]::Error.WriteLine("CLEANUP FAILURE after primary failure: $($cleanupFailure.Message)")
        }
        throw $primaryFailure
    }
    if ($null -ne $cleanupFailure) {
        throw $cleanupFailure
    }
}

function Invoke-Verification {
    try {
        Assert-RepositoryRoot
        switch ($Mode) {
            'web' { Invoke-WebVerification }
            'api' { Invoke-ApiVerification }
            'gateway' { Invoke-GatewayVerification }
            'full' {
                Invoke-WebVerification
                Invoke-ApiVerification
                Invoke-GatewayVerification
            }
        }
        Write-Host "PASS [$Mode]: $($script:CompletedSteps -join ', ')"
        $script:FinalExitCode = 0
    }
    catch {
        $script:FinalExitCode = Get-FailureExitCode -Exception $_.Exception
        [Console]::Error.WriteLine("FAIL [$Mode]: $($_.Exception.Message)")
        if ($script:CompletedSteps.Count -gt 0) {
            Write-Host "Completed before failure: $($script:CompletedSteps -join ', ')"
        }
    }
}

Invoke-Verification
if ($ReturnExitCode) {
    Write-Output $script:FinalExitCode
    return
}
exit $script:FinalExitCode
