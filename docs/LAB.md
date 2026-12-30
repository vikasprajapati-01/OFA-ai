# Performance and scaling lab

[OFA architecture and setup](../README.md) · [Release checks](#release-checks) · [December 30 regression](#december-30-2026-regression-protocol) · [December 29 samples and SQL plans](lab-2026-12-29.jsonl) · [Historical results](#results)

## Quick start

Use Node 22, Docker Compose and k6 on a development computer. The lab runs synthetic identities and providers. Use only generated files and disposable services. Keep real environment files out of Compose. The API and worker join an internal network with PostgreSQL and Redis. Only NGINX, Prometheus and Grafana publish ports, bound to loopback.

```powershell
docker compose -p ofalab config --quiet
docker compose -p ofalab up -d --build --scale app=2
docker compose -p ofalab restart nginx
k6 run --no-usage-report -e SECRET=lab-secret -e BASE_URL=http://127.0.0.1:8080 loadtest/smoke.js
```

For a smaller run, start only `nginx worker` with one app. Restart NGINX after changing replica count or recreating apps so it resolves the current addresses. Smoke uses new identities on each run and expects 16 checks across 21 requests, including five intentional errors. On a fresh volume PostgreSQL runs the [application migration](../backend/migrations/001_operations.sql), then the [lab guard](../loadtest/schema.sql). A restart can retain data. Use `docker compose -p ofalab down -v` to discard this project's containers and volumes.

| Service | Local interface and purpose |
| --- | --- |
| NGINX | http://127.0.0.1:8080 balances requests across API processes. It blocks the metrics route. |
| API | Express on internal port 3000. Default pool size 15 per process. |
| Worker | BullMQ consumers, pending-job reconciliation, internal metrics on port 3001. |
| PostgreSQL 16 | Durable operation receipts, quota and creations within the lab lifetime. |
| Redis 7 | BullMQ delivery, locks and short-lived history pages. |
| Prometheus | http://127.0.0.1:9090/targets discovers app and worker replicas every five seconds. |
| Grafana | http://127.0.0.1:3030, anonymous viewer. Dashboards are provisioned from Git. |

### Isolation and controls

- `LOAD_TEST=true` needs `NODE_ENV=test`, a non-empty `LOAD_TEST_SECRET`, a local `LOCAL_DATABASE_URL` ending in `/loadtest` and a dedicated local `REDIS_URL`. The allowed hosts are loopback or the corresponding Compose service names. Connection options in these URLs are rejected. Vercel and provider credentials are incompatible with this mode. Test entry points never need a real Clerk, database or provider key.
- The API accepts `x-load-test-secret: lab-secret`, `x-load-test-user: loadtest_example` and optional `x-load-test-plan: premium`. Invalid identities are rejected. Use the browser lab command in the README for the UI.
- `QUEUE_ENABLED=true` and `METRICS=true` require lab mode. `CACHE_ENABLED=false` disables caching without disabling the queue. Default TTL is 30 seconds. `WORKER_CONCURRENCY` defaults to 5, `FAKE_AI_DELAY_MS` to 800 and `FAKE_AI_FAIL_RATE` to 0. Image creation simulates 2 seconds plus a 500 ms upload. The lab raises `RATE_LIMIT_PER_MIN` to 100000. Changing the Compose variables requires recreating affected services.
- The k6 clients restrict their API URL to loopback and disable redirects. The lab uses no real resume. The synthetic PDF in `local.js` exercises the real parser. Avoid pointing tests at shared services.
- Run backend regression tests with a separate project and no independent worker. This avoids interference with the controlled interruption tests. CI provisions its own local services.

```powershell
docker compose -p ofatests run --build --rm app npm test
docker compose -p ofatests down -v
node loadtest/production-check.mjs
```

## Release checks

On December 30 the final review repeated a bounded part of the workload after input, upload and UI changes. The two standalone stages below ran **500 first, then 400**, after regression tests in the same disposable project. These runs used k6 2.2.0 on Windows, an i5-13450HX, 16 GB RAM and Docker Desktop with 16 logical CPUs and 8,172,240,896 bytes available. NGINX 1.31.11 balanced two Node 22.24.0 APIs. PostgreSQL 16.16, pool size 15 per process, Redis 7.4.12, one worker at concurrency 5 and five-second Prometheus scrapes used the Compose defaults. The stages used synchronous endpoints only. Use fresh RUN labels for repeats.

```powershell
k6 run --quiet --no-usage-report --include-system-env-vars=false -e MODE=sustained -e RATE=500 -e SECONDS=60 -e RUN=review30 loadtest/stage.js
k6 run --quiet --no-usage-report --include-system-env-vars=false -e MODE=sustained -e RATE=400 -e SECONDS=60 -e RUN=review400 loadtest/stage.js
```

| Scheduled starts/s | Successful requests | Failed checks | Dropped starts | Successes/s including drain | History p50 / p95 / p99 ms | Saved results / charged uses |
| ---: | ---: | ---: | ---: | ---: | --- | ---: |
| 500 | 29,952 | 0 | 49 (0.16%) | 479.207 | 2.623 / 8.125 / 26.441 | 12,580 / 8,429 |
| 400 | 24,001 | 0 | 0 | 383.988 | 2.736 / 14.548 / 37.371 | 10,080 / 6,707 |

The 58/20/10/10/2 history, article, title, image and background-removal mix used synthetic sessions and 800/800/2,500/500 ms simulated delays. SQL checks scoped to each run found one owned, nonempty result per receipt, all completed and zero mismatches between charged receipts and per-user counters. At 500/s k6 warned about exhausting the 360 allocated VUs despite a lower sampled peak. The 2% abort threshold allowed the run to finish. Those drops prevent a zero-drop claim. The earlier s27 result used a different warm-up, accumulated dataset, worker setting and monitoring interval. The lower rate also had a higher history p95. These single runs do not identify the bottleneck or prove a throughput ceiling.

<details>
<summary>Raw k6 stage summaries, in execution order</summary>

Arrays contain p50, p95, p99, p90, maximum in milliseconds, then request count.

```jsonl
{"rate":500,"seconds":60,"elapsedMs":62503.208,"requests":29952,"httpRps":479.207,"success":29952,"successRate":479.207,"errors":0,"dropped":49,"writes":12580,"peakVUs":262,"allocated":360,"all":[4.509,2508.976,2518.707,1237.581,2904.392,29952],"byRoute":{"list":[2.623,8.125,26.441,5.316,412.106,17372],"article":[809.113,823.768,907.159,819.159,1238.367,5991],"title":[809.105,824.089,904.988,818.954,1215.795,2995],"image":[2508.977,2523.954,2643.751,2518.711,2904.392,2995],"bg":[509.8,522.055,566.544,516.966,887.229,599]}}
{"rate":400,"seconds":60,"elapsedMs":62504.552,"requests":24001,"httpRps":383.988,"success":24001,"successRate":383.988,"errors":0,"dropped":0,"writes":10080,"peakVUs":216,"allocated":291,"all":[5.579,2507.216,2515.502,982.488,2631.381,24001],"byRoute":{"list":[2.736,14.548,37.371,7.524,299.793,13921],"article":[807.81,820.792,841.686,815.811,982.488,4800],"title":[807.894,821.524,843.349,815.407,928.317,2400],"image":[2507.219,2519.892,2535.991,2515.502,2631.381,2400],"bg":[508.686,522.765,543.081,515.592,616.424,480]}}
```

</details>

The [additional k6 workloads](#additional-k6-workloads) passed smoke (16 checks), queue (42), resume (29), mixed (329) and liveness (230). The initial mixed run passed 328 checks with two dropped starts. The repeat with 20 preallocated VUs had zero drops. This adjustment changes the load generator. It does not establish a server speedup.

Production isolation passed seven checks with dummy configuration. The final backend suite passed 27/27, including upgrade, readiness and replay. After a worker interruption test failed on reused services, each test process was given its own queue shared with its child worker. Both ordinary and instrumented runs passed on the separate test project, and the ordinary suite passed again on the reused lab with its independent worker stopped. Chromium passed both fixtures and the Compose journey. The production build with dummy public settings emitted a 457,879-byte entry. The following archived results predate these release checks.

## December 30, 2026 regression protocol

[Raw trials, plans and checks](lab-2026-12-30.jsonl) · [Runner](../loadtest/assess.mjs) · [k6 workload](../loadtest/stage.js) · [Monitoring and limits](../loadtest/capacity.mjs) · [Chromium measurements](../frontend/test/perf.mjs)

Use the repository root, existing local images, installed frontend packages, Playwright Chromium and k6. Set `LAB_IMAGE` to a trusted local backend image with the working tree's lockfile and installed Linux dependencies in `/app`. The harness checks that lockfile and builds both sources offline with the same dependency tree. It uses a separate Compose project per run, binds only loopback ports, and leaves volumes intact. Use a new output filename. The tests phase needs 3100 and 5190 free in addition to the normal lab ports. The browser phase uses 5188.

```powershell
docker build -t ofa-lab-deps ./backend
$env:LAB_IMAGE = 'ofa-lab-deps'
# Set CHROMIUM_PATH if using a locally installed headless shell.
foreach ($phase in 'current','previous','scale','browser','tests') {
    node loadtest/assess.mjs $phase loadtest/run.json
    if ($LASTEXITCODE) { throw "Stopped during $phase" }
}
```

**Reading the data.** All latency arrays use milliseconds in the order **p50, p95, p99, p90, maximum** to preserve the first three offsets from December 29. k6 adds count as the sixth element. The Node client uses nearest ranks, k6 interpolates. Each reported median is across trial statistics. HTTP rate includes polls and drain time. Logical rate counts successful results, including the wait until queued text is returned. Route checks count each valid HTTP operation. A short stage can achieve its scheduled starts while its completion rate including drain is lower. The old API has no worker metrics endpoint or cache event counters. Its zero cache and worker counter fields mean unavailable. Its CPU, memory and pool samples cover only API processes.

**Backend comparison.** The harness exports commit `19aa62d` with Git archive. It uses the original tables for that source and the migration for the working tree. The old API requires dummy provider settings and uses Clerk middleware even on synthetic requests. Its cache-off run omits Redis from the API, which also disables unused queue routes. The working tree has separate cache control. The parser changed, so the old source with shared dependencies is excluded from PDF comparisons. Both versions use the current NGINX configuration and the same Node 22.24.0 base, PostgreSQL 16, Redis 7, pool limit of 15 per process, 16 logical CPUs and about 8.17 GB of Docker memory with no extra container limits. This compares source behavior under a common lab stack. It cannot isolate every change or predict hosted performance.

The A–G conditions below supply warm-up, data, rates and polling intervals. For the SQL test a warm pooled `SELECT 1` is also timed in each pair. Its median across blocks was 0.12 ms. The earlier pair of parallel statements took 0.30 ms versus 0.41 ms for the consistent single snapshot (+36.7%). EXPLAIN ANALYZE showed an indexed page scan, incremental sort and a sequential count for the account owning all rows. Keeping the snapshot avoids inconsistent page counts. The remote 225 and 3 ms measurements below include distance and are incomparable.

The main comparison uses the uninterrupted pair starting at the `ofaperfe840b56d` (previous) and `ofaperf57249901` (current) markers. A first session in reverse order ended with an incomplete previous mixed trial. Its complete read trials gave one-API cached p95 of 10.01 → 8.10 ms, two cached 10.37 → 7.66 ms, two uncached 12.40 → 8.85 ms. That session's warm SQL round trip was 0.20 ms. Session variation is large enough to reverse some conclusions. Use the raw trial range and the same-session controls. The December 29 run already contained many of the changes.

**Capacity and route checks.** The scale phase starts with the existing smoke checks. A warm-up and three 12-second trials at two scenarios/s use fresh identities, one seeded article each, a cold and warm read, a detail read, quota, rename, delete, health, readiness and one rotating tool. Only the history cache is cold. The current parser reads a synthetic one-page PDF. The traffic steps use 58% history, 20% articles, 10% titles, 10% images and 2% background removal. Text takes a simulated 800 ms, images 2,500 ms and edits 500 ms. Each stage has fresh user prefixes and rotates free accounts every eight iterations. This deterministic mix, the changed accounting, shared laptop, short bursts and fixed VU limits differ from the old 130-second capacity experiment. Neither measures a real provider.

The next step is withheld above 0.5% drops, any failed check, history p95 above 150 ms, article above 1,300 ms, image above 3,100 ms, or sampled pressure above 0.92 CPU cores per API, 80 ms event-loop p99, ten pool waiters, 850 MiB RSS per API or less than 1,350 MiB free host memory. k6 aborts at its 2% drop budget or failed check threshold. The harness also watches host memory every 500 ms. Prometheus scrapes once per second. The dashboard queries and short samples can miss peaks. API CPU is in cores, RSS in MiB. Windows generator CPU and peak working set are process samples. The post-stage monitor window includes some startup and drain. Database statement times are execution times in ms, excluding pool and network waits.

**Browser method.** Real production bundles use dummy settings. Timed builds substitute the repository's synthetic Clerk component and run against the same seeded local API via NGINX. External requests are blocked, including the earlier Google Fonts import. The baseline patch applies only to a temporary source copy. Each route uses one warm-up and three fresh browser contexts at 1440 × 900 or 390 × 844 with 4× CPU slowdown, 40 ms latency and 5 Mbps down on mobile. Resource entries give path, encoded bytes, decoded bytes and duration. Dashboard readiness is the first history text in the DOM. Expansion includes Playwright interaction time. CLS uses session windows without recent input. Blocking time sums long-task excess over 50 ms after first contentful paint through the observation window, ending 800 ms after content and fonts are ready. This is a TBT proxy with a different endpoint from Lighthouse. These are local lab results with synthetic authentication. There are no field Core Web Vitals.

### Paired backend trials

Median p95 in milliseconds with min–max across three trials. Same simulated delays and 50 ms queue polling. Negative latency changes are faster.

| Workload | Previous | Current | Change |
| --- | ---: | ---: | ---: |
| History, one API cached | 5.21 (4.60–6.50) | 5.61 (5.05–6.00) | +7.7% |
| History, two cached | 7.27 (5.70–7.61) | 5.39 (4.87–5.59) | −25.9% |
| History, two uncached | 6.00 (5.50–6.74) | 4.73 (4.70–4.87) | −21.2% |
| Article, synchronous | 413.99 (413.23–414.69) | 418.72 (417.88–419.47) | +1.1% |
| Queue POST, concurrency 2 | 6.75 (6.54–6.84) | 11.32 (9.05–11.91) | +67.7% |
| Queue completion, concurrency 2 | 3,314.25 (3,285.66–3,335.81) | 3,334.83 (3,324.50–3,340.46) | +0.6% |
| Queue POST, concurrency 8 | 6.24 (6.18–6.92) | 11.60 (10.63–11.61) | +85.9% |
| Queue completion, concurrency 8 | 442.90 (435.43–446.53) | 443.17 (442.83–447.24) | +0.1% |
| 80% history / 20% articles | 411.71 (411.64–411.83) | 419.19 (419.15–420.24) | +1.8% |

All 3,870 measured logical operations per version succeeded with zero drops. Polling included, the clients sent 7,713 and 7,746 HTTP requests. Each database held the expected 482 generated results including warm-ups and zero free charges for those premium users. The current schema also had 482 matching completed receipts. Mixed rates were 14.943 and 14.939 operations/s. In the current three mixed windows, total API and worker RSS rose from 358 to 365 MiB, mean CPU ranged from 0.068 to 0.075 cores and at most one of 45 connections was busy at a sample. A minute cannot establish memory stability.

The revised lab skips real Clerk middleware and the old per-path test histograms. Faster reads cannot be attributed to SQL alone. Both sources sustained all 60 reads/s. Current default-page hits were 900/900 for one API and 899/900 for two. At this latency Redis and compression still cost time. Uncached PostgreSQL won this two-API trial, while caching won in the first session. The one-API ranges overlap.

The old premium queue wrote to Redis directly. The new path reserves a durable PostgreSQL operation before dispatch, and completion and quota settlement are transactional. The higher POST times are consistent with the extra work. No individual overhead was isolated. Raising current concurrency from 2 to 8 cut median mean queue wait from 1,449 to 6.27 ms, peak sampled waiting depth from 11 to 1 and post-burst drain from 3,247 to 347 ms. Mean processing remained 405–406 ms. Logical results/s including drain went from 4.80 to 8.96, versus 9.04 synchronously. Worker and API settings were left unchanged. Higher simulated concurrency says nothing about provider limits.

### Endpoint samples and overload

Median of three k6 trial p95s in ms, excluding the short warm-up. Each read and mutation has 25 observations per trial. Individual tool tails are indicative with only four or five observations per trial. The queue experiments below use 400 ms text delays and a different client.

| Route | p95 ms | Route | p95 ms |
| --- | ---: | --- | ---: |
| Cold list | 3.97 | Warm list | 2.28 |
| Detail | 2.58 | Usage, new account | 8.57 |
| Rename | 6.19 | Delete | 5.84 |
| Liveness | 3.86 | Readiness | 2.84 |
| Article | 815.90 | Blog title | 813.95 |
| Image | 2,512.13 | Resume | 817.92 |
| Background removal | 510.26 | Object removal | 510.72 |

The 75 measured scenarios passed all 675 calls. Smoke's two unauthorized responses, one bad prompt, one premium denial and one quota denial are expected. They are excluded from positive-load failure rates.

| Mixed arrival rate | One API history p95 ms | Two APIs history p95 ms |
| ---: | ---: | ---: |
| 10 | 7.31 | 20.46 |
| 50 | 5.87 | 37.37 |
| 100 | 3.87 | 25.78 |
| 250 | 3.50 | 19.66 |
| 500 | 3.62 | 8.50 |
| 750 | 84.00 | 37.31 |
| 1,000 | aborted | aborted |
| Recovery at 10 | 26.13 | 36.91 |

Each step through 750/s completed with no drops or failed checks. These are single 5-second steps below 100/s and 10-second steps thereafter. They are too short to rank replica counts. The second API starts after the single-process tests on the same growing database. The two 750/s spikes finished about 599 operations/s including image drain.

* **One API at 1,000/s.** At abort, 235 starts were dropped and 113 of 1,841 completed checks failed (6.14%). The client counted 1,844 HTTP requests. History p95 reached 1,323 ms. PostgreSQL pool use hit 15/15 with nine waiting. The next one-second sample showed zero waiting. A 15-second Prometheus range and NGINX counts span the abort and drain in the raw data. The six-second recovery run completed 60/60.
* **Two APIs at 1,000/s.** At abort, 2,488 starts were dropped and 471 of 573 completed checks failed (82.20%). k6 counted 577 requests, many with zero duration. Its measured peak was 568 active VUs out of 705 allocated. API cores averaged 0.035 and 0.061 over the sample with no pool waiters. NGINX logged client disconnects (499) and far fewer requests than scheduled. The generator, host and Docker forwarding path cannot be ruled out. The six-second recovery run completed 60/60. Neither interrupted trial establishes application-only capacity or a server 5xx rate. No 1,500/s attempt followed.
* **Repeated holds.** One API at 250/s and two at 500/s each passed three 20-second holds with zero failures or drops. Median operations/s including drain were 222.17 (222.09–222.22) and 444.36 (444.36–444.44). History p95s were 21.75 (10.62–27.69) and 36.17 (29.08–36.81) ms. These different offered loads cannot establish a scaling factor.

**Sustained run.** Two APIs handled 30,000 mixed operations at 500 scheduled starts/s over 60 seconds with zero failures or drops. Including 2.51 seconds of drain gives **479.96 successful operations/s**. This is the highest sustained rate verified here. It is a lower bound for this mix, not a 30-minute soak. History p50/p90/p95/p99/max were 2.23/11.59/24.46/59.63/232.64 ms. Article and image p95s were 835.93 and 2,533.46 ms. Cache counters recorded 9,609 hits and 7,791 misses (55.22%). Each process peaked at 3 of 15 busy connections with no sampled waiters. Combined mean CPU was 0.574 cores, peak per-process RSS 192.3 and 170.9 MiB, and worst sampled event-loop p99 12.68 ms. k6 used about 0.41 cores, peaked at 199 MiB and reached 283 active VUs out of 360. Across the scale phase PostgreSQL reported mean server execution of 0.199 ms for reservation, 0.182 ms for save and 0.051 ms for the history query. These means cannot exclude connection contention.

**Accounting.** The original client equality assertion failed after the interrupted spikes. Among the 46,443 completed operations, 45,808 successful writes were observed by the client, including smoke. Independent queries of reserved identities showed 970 commits versus 432 observed for s11, and 132 versus 35 for s22. Those 538 + 97 missing responses explain the full discrepancy. k6 recorded a refused loopback connection in s22. NGINX reported client cancellations in both windows. A disconnected client cannot infer rollback. Reuse its idempotency key. The final join found zero missing, empty or wrong-owner results, zero unfinished operations, 30,901 charged receipts, 30,901 units used and zero user-level mismatches. The runner now separates aborted stages when checking responses against receipts. See the intermediate `audit` snapshots and final `accounting` and `reconciliation` records.

### Production builds and browser trials

The unmodified auth dependency is included in these production sizes. Initial dashboard JS is the entry plus static imports needed by the dashboard. Decimal kB, before compression except where indicated. “Final” here means the December 30 viewport experiment, before the release checks above. Its entry was 26.2% smaller than the commit in the paired build.

| JS payload | Commit | Working tree before tuning | Final |
| --- | ---: | ---: | ---: |
| Entry | 619.86 | 453.79 | 457.71 |
| Entry gzip | 181.24 | 139.78 | 140.99 |
| Dashboard through history, before opening a result | 619.86 | 574.61 | 457.71 |

The earlier 573.70 → 451.76 kB figures come from different builds. Here all sources use the same installed Vite toolchain and dummy settings. The previous dashboard also fetched a 1,368,400-byte logo. The new shell uses a small SVG with dimensions and the homepage embeds its illustration. The timed synthetic build has a smaller JS payload because it omits real authentication. It showed one history and one usage call per new dashboard, zero API calls on home and no duplicate startup calls. Each new context blocked external traffic. The previous page attempted an external font, so it used a fallback. The final dashboard fetched six subresources instead of eight in the pre-tuning build.

The dashboard used to wait for its own chunk plus a shared result renderer. The final build includes the small dashboard in the entry and downloads the renderer in parallel with the first detail request. The tool route stays lazy. Relative to the pre-tuning tree, this costs 3.92 kB on the homepage and saves 116.90 kB on initial dashboard navigation. The first experiment (`optimized` in JSONL) brought desktop history readiness to 133 ms, but one desktop CLS sample still reached 0.285. The second (`preload`) reserved two mobile summary lines and preloaded the local Latin font. Mobile home LCP rose to 764 ms. The intermediate `final` trial applied a desktop media query before the viewport was known and still fetched the font first on mobile. **Use the last variant, `viewport`, for the delivered code.** Moving viewport configuration ahead of the link made the font request follow JS on mobile. The [reverse patch](../loadtest/dashboard-before.patch) reconstructs the untuned frontend for comparison in a temporary directory.

Three cold Chromium 159 trials per cell, after warm-up. Median times in ms with final ranges. Each CLS and blocking column lists commit / untuned / delivered.

| Page | LCP commit | LCP untuned | LCP delivered | CLS | Blocking proxy ms |
| --- | ---: | ---: | ---: | --- | --- |
| Desktop home | 140 | 92 | 140 (104–140) | 0 / 0.005 / 0 | 0 / 0 / 0 |
| Desktop dashboard | 96 | 396 | 96 (92–104) | 0 / 0.294 / <0.001 | 0 / 0 / 0 |
| Mobile home | 824 | 676 | 688 (656–752) | 0 / 0.001 / <0.001 | 0 / 0 / 0 |
| Mobile dashboard | 712 | 904 | 604 (580–628) | 0.001 / 0.041 / <0.001 | 59 / 38 / 54 |

* History first appeared at 128.7 → 424.2 → 119.7 ms on desktop (final range 117.9–128.3) and 978.7 → 1,063.4 → 840.1 ms on mobile (823.1–873.5). All final trials showed the expected requests with no horizontal overflow.
* The first mobile detail open went from 217.9 to 306.0 ms after tuning. The desktop equivalent was 70.4 → 60.6 ms. Deferring rendering moves transfer and parsing work to that first action. Reopening the same result does not refetch it. Desktop home LCP increased 48 ms versus untuned and mobile dashboard blocking increased 16 ms. Keep these trade-offs visible when evaluating a dashboard-first change.
* The tests phase runs the backend suites before starting a worker, then k6 smoke, production-mode rejection checks with disabled outbound fetch, synthetic resume cases, lint, mocked browser tests, Compose browser smoke and an in-memory Vite production build. Its PDF and text checks use the 400 ms fixture. The six deliberately invalid PDF requests are excluded from load errors.

## Experiments A–G

Run the repeatable comparison with port 8080 free, from a fresh PowerShell session. The script creates a uniquely named Compose project and removes its own volumes on exit. The output includes one JSON object per trial and the three EXPLAIN ANALYZE plans. Use the separate test project for experiment E.

```powershell
docker compose -p ofalab down
./loadtest/benchmark.ps1 | Where-Object { $_ -match '^\{' } | Set-Content -Encoding utf8 loadtest/run.json
docker compose -p ofatests run --build --rm app npm run test:queue
docker compose -p ofatests down -v
```

### December 29, 2026 measurements

The frontend entry bundle in this earlier comparison went from 573.70 kB to 451.76 kB before compression after splitting the workspace routes. These sizes apply to the historical build.

These results use the changed local implementation, PostgreSQL 16 and Redis 7. Docker Desktop reported 16 logical CPUs and 8,172,228,608 bytes of memory for the Linux engine. No separate per-container limits were configured. Windows, the clients and containers shared one laptop. The Node client ran inside Compose through NGINX. Prometheus-format snapshots measured aggregate API and worker resources. The full dashboards were outside these comparison runs.

HTTP conditions began with 2 seconds at 5 arrivals/s, followed by three repeats per condition. The client capped outstanding requests at 48, counted starts more than 150 ms late as drops and stopped unstable runs. Table values are the median of three run p95s, with ranges in parentheses. Each read trial sent 300 requests over 5 seconds. Each writing burst sent 30 premium articles over 3 seconds with 400 ms of simulated provider latency. Polls were spaced 50 ms apart. Throughput includes drain time. All 3,870 measured logical operations succeeded with no client drops. This count excludes warm-ups, status polls and the separate SQL microbenchmark.

| Experiment | Workload | POST or read p95, ms | User-visible p95, ms | Successful operations/s |
| --- | --- | ---: | ---: | ---: |
| A | One API, cached history, 60/s | 7.10 (5.57–7.52) | 7.10 | 60 |
| A/B | Two APIs, cached history, 60/s | 4.98 (4.18–6.32) | 4.98 | 60 |
| B | Two APIs, uncached history, 60/s | 8.54 (7.67–8.74) | 8.55 | 60 |
| C | Synchronous, 10/s | 419.36 (418.95–427.49) | 419.36 | 9.03–9.05 |
| C/D | Queue, concurrency 2, 10/s | 10.01 (9.42–11.75) | 3322.52 (3317.18–3343.92) | 4.80–4.82 |
| D | Queue, concurrency 8, 10/s | 9.89 (7.16–10.50) | 442.81 (435.10–444.54) | 8.99–9.00 |
| F | Two APIs, mixed workload, 15/s | 415.93 (413.55–416.75) | 415.93 | 14.93–14.94 |

- **A and B.** The history workload repeatedly reads one account with 1,000 synthetic rows. Two cached replicas recorded 899 hits and one miss in 900 reads. The single replica recorded 900 hits. With caching off every request used PostgreSQL. Both configurations kept up with the offered rate. The runs are short, fixed-order and below saturation. They cannot establish maximum throughput or typical customer hit rates.
- **C and D.** At concurrency 2, peak sampled waiting depth was 10–11 and mean wait was 1,445–1,450 ms. At concurrency 8, peak sampled depth was 1 and mean wait was 3.8–5.0 ms. Mean processing stayed near 404–406 ms. The queue provides admission control and fast acknowledgement. Synchronous completion was faster here. External quotas and costs were simulated.
- **E.** The queue suite killed a child worker after commit and before acknowledgement. A replacement observed one redelivery, skipped the provider and left one row and one usage charge. The test uses a 1.2-second lock and 400 ms stall checks to make this deterministic. Other tests cover a missing job, insertion failure, rollback after provider completion, three unsuccessful attempts and delayed refund. A separate manual Redis stop returned pending with zero creations, then completed with one row and one charge after restart.
- **F.** Three consecutive 20-second windows each sent 80% history reads and 20% synchronous generations. Total observed API and worker RSS rose from 376.1 to 381.8 MiB. CPU averaged 0.067–0.077 cores. One-second samples saw at most one busy connection of 45. Short samples miss peaks and cannot rule out long-term growth.
- **G.** Interleave 100 pairs after 100 warm-up pairs, repeated for three measured blocks. Two parallel statements (list and count) had p50s of 0.37, 0.35 and 0.35 ms. The single-snapshot JSON statement measured 0.51, 0.47 and 0.48 ms. Respective p95s were 0.83/0.53/0.46 and 0.68/0.64/0.62 ms. The first old-query tail was unusually high. No cause was isolated. One query uses one connection and gives a consistent count even for empty pages, at a measured local median cost. EXPLAIN showed an existing user/time index scan and a small incremental sort for the ID tie-breaker. Counting one user owning all rows used a sequential scan. No additional history index was justified. For a second plan check, a transaction inserted 20,000 synthetic receipts with 100 pending and ran ANALYZE. PostgreSQL selected the partial indexes operations_recovery and operations_expiry for the two pending-work queries. On a tiny table it used sequential scans. The transaction was rolled back.

[Raw results](lab-2026-12-29.jsonl) include p50/p95/p99 arrays in milliseconds. `ack` is HTTP response time including reading the body. `done` includes polling. `completed` counts worker commits, `successRate` counts successful logical results per second, and `rss*` uses MiB. Pool and backlog peaks are snapshots. The synthetic workload and fixed experiment order limit generalization. The benchmark client and the application shared resources with local development work.

## Additional k6 workloads

With `ofalab` running, begin at low rates. The existing load script chooses roughly 55–59% history reads with the balance split across tools, or use `MIX=listonly`. Use fresh data for independent runs that reuse identities. `health.js` tests liveness. `queue-load.js` separates acknowledgement and observed completion. The fixed-rate executor can schedule one extra iteration at a boundary. Check actual counts.

```powershell
k6 run --no-usage-report -e BASE_URL=http://127.0.0.1:8080 -e VUS=2 loadtest/health.js
k6 run --no-usage-report -e BASE_URL=http://127.0.0.1:8080 -e SECRET=lab-secret -e RATE=10 -e HOLD_RATE=10s loadtest/load.js
k6 run --no-usage-report -e BASE_URL=http://127.0.0.1:8080 -e SECRET=lab-secret -e MODE=queue -e JOBS=20 -e RATE=5 -e POLL_MS=200 loadtest/queue-load.js
k6 run --no-usage-report -e BASE_URL=http://127.0.0.1:8080 -e SECRET=lab-secret -e RATE=1 loadtest/resume.js
```

Repeat the queue command with `MODE=sync` for comparison. Queue checks now require a result, zero unfinished jobs and zero dropped iterations. The mixed workload assigns fresh identities per scenario except for deliberately seeded reads. At arrival rates up to 10/s it fails on any drop. For k6 panels, set `K6_PROMETHEUS_RW_SERVER_URL=http://127.0.0.1:9090/api/v1/write` and `K6_PROMETHEUS_RW_TREND_STATS=p(95),p(99),max`, then use `-o experimental-prometheus-rw` with a compatible k6 release. Keep labels bounded and avoid raw job URLs.

## Recovery and diagnosis

- **Slow API.** Compare k6 p95 and dropped iterations with server histograms by route. Check CPU, event-loop lag, pool utilization and waiting connections. HTTP errors alone miss overload. Histograms approximate quantiles.
- **Queue growth.** Compare waiting, delayed and active gauges with commits/s and worker duration. A short POST time hides a long queue. Increase concurrency only within provider and database capacity. Test a new setting with `$env:WORKER_CONCURRENCY='8'` and `docker compose -p ofalab up -d worker`.
- **Excess retries.** Check retry and terminal-failure rates alongside worker errors. Simulate failures by setting `FAKE_AI_FAIL_RATE` for the worker. Backoff is 1 then 2 seconds. Reset the variable and recreate the worker afterward. Pending jobs are checked in batches of up to 100 every three seconds once five seconds old.
- **Redis or worker loss.** Stop Redis with `docker compose -p ofalab stop redis`, submit a synthetic queued article, poll its ID and restart with `docker compose -p ofalab start redis`. During an outage status can remain pending. A restarted worker can redispatch missing IDs and repair missed refunds for retained failed jobs. Redis retains up to 1,000 successes for an hour and 1,000 failures for a day, subject to BullMQ's lazy cleanup. Losing failure records before reconciliation can cause another delivery. Provider calls can repeat. Without a functioning worker, queued reservations remain pending.
- **Logs and dashboards.** Correlate request and operation UUIDs in `docker compose -p ofalab logs app worker`. Never use them as metric labels. Missing metrics can indicate an unreachable scrape target or a counter with no events yet. Check Prometheus targets and data source provisioning. Stop the lab before another run uses port 8080.

## Results

### Historical measurement context

The following sections preserve the original experiments, limitations, dependency findings and version notes. They describe the earlier implementation. Historical Neon and region experiments used real infrastructure. Do not repeat them with this isolated lab. The newer code changes receipt handling, provider simulation, the parser and observability. No historical throughput result was revalidated for the revised code.

All numbers were measured by the scripts in this repository on the hardware described under [Method and caveats](#method-and-caveats). They are single runs unless stated otherwise.

### 1. Database distance (production, Vercel to Neon)

Vercel functions defaulted to Washington (`iad1`) while the Neon database is in Singapore. Moving the function region to Singapore (`sin1`):

| | Median round trip (second `SELECT 1`) | Range |
| --- | --- | --- |
| `iad1` (before) | 225 ms | 224 to 226 ms (two spikes of about 685 ms) |
| `sin1` (after) | 3 ms | 3 to 4 ms (spikes of 13 and 17 ms) |

15 samples each, about 75 times lower and 222 ms saved per query. Because a request used several queries one after the other, this matters more than any code change.

### 2. 500 simulated users on Neon, one process, simulated AI

| Run | Requests | Failed | History list | Notes |
| --- | --- | --- | --- | --- |
| Local PostgreSQL | 16,500 | 0 | p95 8.4 ms | 59 req/s |
| Neon, no cache | 16,217 | 0 | mean 80.6 ms, p95 103 ms, p99 249 ms | 58.4 req/s, 34 MB received |
| Neon, Redis cache (run 1) | not recorded | 0 | mean 52.8 ms, p95 121 ms, p99 381 ms | hit rate 51.3% |
| Neon, Redis cache (run 2) | not recorded | 0 | mean 40.8 ms, p95 93 ms, p99 145 ms | hit rate 51.4% |

The cache lowered the mean by 35 to 49% but not the p95, and it only helps because this workload is about 55% repeated history reads (an assumption of the test script, not a measured production mix). The median is unreliable at a 50% hit rate. An earlier version that sent the full text in the history list received 185 MB per run instead of 34 MB (p95 296 ms against 103 ms), but the runs had different request counts and the script was edited in between, so treat that comparison as indicative.

### 3. One versus two app containers (capacity mode)

Local PostgreSQL and Redis, simulated AI, about 130 seconds per run.

| | 1 container, 600/s | 1 container, 1,000/s | 1 container, 1,500/s | 2 containers, 1,500/s |
| --- | --- | --- | --- | --- |
| Requests completed | 67,791 | 112,999 | 147,262 of 169,499 | 169,499 of 169,499 |
| Dropped by k6 | 8 | 0 | 22,237 (13.1%) | 0 |
| History list p95 | 15.9 ms | 16.0 ms | 2.67 s | 29 ms |
| Article p95 | 849 ms | 833 ms | 13.4 s | 857 ms |
| Image p95 | 2.54 s | 2.53 s | 15.0 s | 2.55 s |
| App CPU | about 59% | 87 to 100% | 104 to 106% | 84 to 104% each |
| Worst database-pool wait | not measured | not measured | 4,463 queued queries | 0 |

One Node process uses at most about one CPU core, and at about 1,000 requests per second it was at its limit. Two containers share the load evenly and handled the same 1,500 per second cleanly. Two containers are also close to their own limit at that rate; the true ceiling for two was not measured. Nothing returned an error in the overloaded run: the damage showed up only as latency and requests that k6 could not start, which is why latency and dropped iterations are the numbers to read.

### 4. Losing a container at 600 requests per second

Two app containers; one is stopped after 60 seconds and restarted 40 seconds later.

| | Hard kill | Hard kill (repeat) | Planned stop with graceful shutdown |
| --- | --- | --- | --- |
| Requests | 85,714 | 85,791 | 85,740 |
| Failed | 163 (0.19%) | 148 (0.17%) | **0** |
| Failed routes | in-flight POST routes | article 46, title 25, image 75, upload 2, list 0 | none |
| Slowest request | 36.5 s | 38.1 s | 38.3 s |
| Time to stop the container | instant | instant | 3 s |

- Before graceful shutdown was added, stopping a container always took about 10.4 seconds: the Node process ignored the stop signal and Docker force-killed it. The new handler finishes running requests, closes idle connections and exits.
- The failed requests are the POSTs that were in flight when the container died. The history list (a GET) never failed. Nginx can safely retry a GET on the other container but not a POST it already sent; this fits the pattern, but it was not tested separately.
- The surviving container absorbed all the traffic (about 600 requests per second), and the restarted container received traffic again about 15 seconds after it started.
- A handful of requests still waited up to about 38 seconds in every run, graceful or not. Open-source Nginx only notices a dead server passively. In the run with the shortened connect timeout (see below), the Nginx error log showed "timed out while connecting" bursts of 16 at roughly 13-second intervals, which fits Nginx re-testing the missing container every so often. The mechanism behind the 38-second waits with the default settings was not proven, and the default-run logs were no longer available to check.
- An earlier baseline run on the same day dropped 1.55% of iterations for an unknown reason and was not used.

**Tried and reverted:** lowering Nginx's connect timeout to 2 seconds. The failover run got worse (586 failures) but so did a control run with no failure at all (16,283 dropped), so the experiment said more about that day's machine than about the setting, and it was reverted.

### 5. Job queue (600 jobs arriving at 100 per second)

| | Synchronous | Queue, worker concurrency 5 | Queue, worker concurrency 20 |
| --- | --- | --- | --- |
| Time until the server answers the request | median 813 ms | **median 5.7 ms**, p95 53 ms | median 6.8 ms, p95 186 ms |
| Time until the user has the text, median | 0.81 s | 48 s | 12 s |
| Time until the user has the text, p95 | 0.85 s | 88 s | 20 s |
| Last job finished | 0.9 s | 94 s | 21 s |
| HTTP requests sent | 601 | 14,799 (status polling every 2 s) | 3,868 |
| Simultaneous AI calls | about 83 | 5 | 20 |
| Jobs saved | 601 | 601 | 601 |

The queue is **slower to finish a burst** than waiting for the result, because the simulated AI has no rate limit and the worker takes jobs in turn. Its benefits are a fast answer, a cap on simultaneous AI calls, retries and durability. Whether the cap matters in practice depends on the real Gemini and Clipdrop quotas, which were not measured here.

| Worker disturbance during a burst | Saved / distinct prompts | Slowest job |
| --- | --- | --- |
| Hard kill at +15 s, back after 10 s | 601 / 601 | 116 s |
| Graceful stop at +15 s, back after 10 s | 600 / 600 | 102 s |

No job was lost and no duplicate row appeared. Delivery is "at least once", so a crash at exactly the wrong moment (after saving a row but before reporting the job done) could in principle repeat a job; the window is a few milliseconds wide and was not hit. The worker stopped in 1 second when stopped gracefully.

**Retries and refunds.** With `FAKE_AI_FAIL_RATE=0.7`, ten jobs from one free user ended as 6 completed and 4 failed. Each job is tried up to 3 times with a wait of 1 s and then 2 s, and the free-usage counter ended at 6, equal to the 6 saved results: slots of failed jobs were given back.

### 6. Soak test (30 minutes, two containers, 200 requests per second)

364,589 requests, 0 failed, 10 dropped. p95: article 821 ms, title 821 ms, image 2.52 s, upload 513 ms, history list 8.8 ms.

| Minute | Process memory, container A (MiB) | Container B (MiB) | JS heap in use (both) |
| --- | --- | --- | --- |
| 6 | 144 | 139 | 29 to 30 |
| 12 | 148 | 146 | 29 to 31 |
| 18 | 149 | 148 | 29 to 30 |
| 24 | 151 | 150 | 30 to 31 |
| 30 | 152 | 151 | 30 to 31 |

(Lowest value in each 5-minute window.) The JavaScript heap is flat. Process memory is still creeping up by about 1 to 2 MiB per 6 minutes at the end, with the growth slowing; it is outside the JS heap, but whether it stops was not established in 30 minutes. 151,141 rows (56 MB) were written to the database.

### 7. Resume route

- Valid PDF, text file, missing file, free user, over 5 MB, over 10 MB and corrupt PDF all return the intended status (`200`, `400`, `400`, `403`, `413`, `413`, and `400` for an unreadable PDF; a corrupt PDF used to return `500`).
- 401 uploads of a real resume PDF at 20 per second: 0 failed, p95 844 ms.
- Uploaded files are deleted after processing: each container's temp folder held 1 file before and after the runs.
- The lab's Nginx originally rejected anything over 1 MB (its default). It is now set to 12 MB so the application's own limits apply.
- A tiny hand-made 846-byte PDF made with a custom script was rejected by the PDF parser in 23 to 48% of requests, even at one request per second, while its structure checked out in other parsers. The real resume never failed. The parser (`pdf-parse` 1.x, based on a 2017 PDF.js) may reject unusual files.

### 8. Dependencies

`npm audit` after `npm audit fix`: 0 vulnerabilities in production dependencies for both the backend and the frontend. Two moderate findings remain in the backend development tools (`nodemon` through `minimatch`); the suggested fix would downgrade `nodemon`, and those tools are not part of the production install.

## Method and caveats

- **Hardware:** a laptop with an Intel i5-13450HX (16 threads), 16 GB RAM, Windows and Docker Desktop (about 8 GB available to containers). k6, the containers and the database all share it, so results are lower than a dedicated server would give, and runs from different days are not directly comparable. One baseline run on one day was clearly slower than identical runs on other days, for reasons that were not found.
- **Single runs.** Unless stated, each number comes from one run. Differences of a few percent are noise.
- **Simulated AI.** The lab never calls Gemini, Clipdrop or Cloudinary. Nothing here says anything about their latency, quotas or failure behaviour.
- **Workload assumptions.** The 55% history-read mix, the 1-second think time and the burst sizes are choices made in the test scripts, not measurements of real users.
- **Production** runs on Vercel serverless functions, so the queue, the worker, Prometheus and the Redis cache are not part of it. Only the region move, the lighter history list, the atomic usage accounting, rate limiting and the validation fixes apply to production.
- **Not tested:** more than two app containers, runs longer than 30 minutes, a proxy with active health checks, the real AI providers under burst, and a real Clerk login under load.

## Versions

| Component | Version |
| --- | --- |
| Node.js | 22 (Docker image `node:22-slim`; CI uses 22) |
| Express | 5 |
| PostgreSQL / Redis | 16 / 7 |
| Nginx | 1.27 (alpine image) |
| BullMQ | 6.x (`^6.7.8` in `package.json`) |
| prom-client | 15.1.3 (deprecated by its authors in favour of `@prometheus-io/client`) |
| Prometheus / Grafana | 3.16.0 / 13.3.1 (the `latest` images at the time of testing, November 2026) |
| Docker Compose | 5.2.0 |
| k6 | installed locally (version not recorded) |
