$ErrorActionPreference = 'Stop'
$env:FAKE_AI_DELAY_MS = '400'
$project = 'ofabench' + (Get-Random -Minimum 10000 -Maximum 99999)
function Invoke-LabTrial([int]$replicas, [string]$cache, [int]$concurrency, [string[]]$modes) {
    $env:CACHE_ENABLED = $cache
    $env:WORKER_CONCURRENCY = "$concurrency"
    docker compose -p $project up -d --scale "app=$replicas" nginx worker
    if ($LASTEXITCODE) { throw 'Lab startup failed' }
    docker compose -p $project restart nginx
    if ($LASTEXITCODE) { throw 'Proxy restart failed' }
    foreach ($mode in $modes) {
        docker compose -p $project run --rm --no-deps app node test/benchmark.js $mode $concurrency
        if ($LASTEXITCODE) { throw 'Benchmark failed' }
    }
}
try {
    docker compose -p $project build app worker
    if ($LASTEXITCODE) { throw 'Build failed' }
    Invoke-LabTrial 1 'true' 2 @('query','history')
    Invoke-LabTrial 2 'true' 2 @('history')
    Invoke-LabTrial 2 'false' 2 @('history')
    Invoke-LabTrial 2 'true' 2 @('sync','queue')
    Invoke-LabTrial 2 'true' 8 @('queue','steady')
} finally {
    docker compose -p $project down -v
}
