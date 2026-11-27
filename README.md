# jmeter-to-k6 — k6 port of "AUP Scenario 1"

Hand-written Grafana k6 translation of `reference/Scenario-1_200_100_20_users_30_min.jmx`, following
`reference/Prompt_to_convert_jmx_to_K6.txt`. No JMeter-to-k6 converter library is used.
Every code file carries step-by-step comments, including a note of **which file each imported function comes from**.

> **Read this first**
> * The JMX has **5 Thread Groups** (WA, CA, QC, Sponsor, Market Monitor), not 3 — all five are converted.
> * Login is a 3-step flow: encrypted password → **TOTP (RFC 6238) → AES-256-CBC-encrypted TOTP** → tokens. The algorithms, key and IV rules were read from the two Groovy scripts in the JMX (nothing was guessed).
> * The **real API was not reachable** from where this was built. Everything was verified against a local mock (see "What was verified"). Do a `smoke` run against your environment first.

## Project structure

```text
jmeter-to-k6/
├── main.js                 entry point: exports options, the 5 scenario functions and handleSummary
├── config.js               ALL settings: env vars, URLs, 5 scenarios (workload model), thresholds
├── package.json            npm-style shortcuts (optional)
├── data/
│   ├── *_MFA_Secrete_Keys.csv   your 5 user files (username,password,genAcNo,Users,SecreteKey) – DO NOT COMMIT
│   ├── files.csv                which bid template is uploaded by which group (+ original JMeter file name / MIME)
│   ├── bid-templates/*.xlsx     the 3 upload files
│   └── samples/                 fake CSV templates safe to commit
├── utils/
│   ├── crypto.js           TOTP + AES-256-CBC (port of the Groovy scripts)
│   ├── dataLoader.js       CSV Data Set Config -> SharedArray (Papa Parse); pre-loads upload files (init context)
│   ├── context.js          per-iteration state (replaces JMeter variables + BeanShell props.put)
│   ├── httpClient.js       builds/sends requests, Header-manager merge, status checks, correlation checks
│   ├── headers.js          Test-Plan headers + the 4 browser header sets used by samplers
│   ├── extractors.js       Regex / JSON extractor replacements (JMeter "Match No." + default value rules)
│   ├── jsonPath.js         small JSONPath engine (filters, [*], .., index)
│   ├── parallel.js         emulation of the bzm Parallel Controller (+ Runtime Controller + Constant Timers)
│   └── summary.js          handleSummary -> reports/
├── requests/
│   ├── auth.js             Login -> TOTP -> mfa-login-verify
│   ├── common.js           get_user_byToken, add-page-view-user-activity, shared header builder
│   ├── arReports.js        WA/CA/QC requests (jurisdiction, entity, report list/download, live event, bidding, add bid)
│   ├── monitoring.js       Sponsor / Market Monitor requests
│   └── upload.js           multipart bid upload (http.file)
├── scenarios/
│   ├── group1_wa.js  group2_ca.js  group3_qc.js  group4_sponsor.js  group5_marketMonitor.js
├── tools/mock-server.js    local stand-in API for smoke tests (also verifies password/TOTP decryption)
├── tests/unit.test.js      RFC 6238 vectors, AES vector, JSONPath/regex tests
├── scripts/run.ps1 / run.sh
├── docs/JMX_ANALYSIS_AND_MAPPING.md   full JMX analysis, per-request tables, mapping
├── reference/              your original JMX + prompt note
└── reports/                generated output
```

`scenarios/groupN_*.js` instead of `group1..3.js` because there are five groups.

## How it works (one paragraph)

`main.js` imports `options` from `config.js`, which creates one scenario per Thread Group. Each scenario calls its
`scenarios/groupN_*.js` function once per user: it takes the user's CSV row (`utils/context.js` → `utils/dataLoader.js`), logs in
(`requests/auth.js`), runs the sequential samplers in the original JMX order passing extracted values along on `ctx`, uploads the bid
template (WA/CA/QC), and finally runs the Parallel Controller for `ScenarioTime_Second` (1800 s) via `utils/parallel.js`.

### Workload model (preserved)

| Group | Users | Ramp-up | k6 executor |
|---|---|---|---|
| WA / CA / QC | 100 each | 300 s | `constant-arrival-rate`, 1 iteration every 3 s, 100 iterations, 100 VUs |
| Sponsor / Market Monitor | 10 each | 90 s | `constant-arrival-rate`, 1 iteration every 9 s, 10 iterations, 10 VUs |

JMeter starts thread *i* at `i × ramp/users` and each thread runs the flow once; `constant-arrival-rate` reproduces exactly that
(`ramping-vus` would loop and re-login). `gracefulStop` is set to *ScenarioTime + 300 s* so the 30-minute iterations are not killed.
All five run in parallel; total 320 VUs, ~35 minutes. **CSV mapping:** iteration *i* uses row *i* (JMeter "All threads").

## Installing k6 on Windows

Use any one of:

```powershell
winget install k6 --source winget
# or
choco install k6
# or download the MSI from https://github.com/grafana/k6/releases and run it
```

Verify (open a **new** terminal):

```powershell
k6 version
```

Built and tested with **k6 v2.4.0**. It needs a k6 with the global WebCrypto API (`crypto.subtle`) and `open()` resolved relative to
the calling module (current releases).

## Configure and run

1. Put your CSVs in `data/` (already copied from your upload). Keep the file names or change them in `config.js` → `GROUP_DEFINITIONS`.
   Format: `username,password,genAcNo,Users,SecreteKey` (WA/CA/QC) and `username,password,Users,SecreteKey` (Sponsor/MM). See `data/samples/`.
2. Optionally set environment values (all have the JMX values as defaults).
3. Run from the **project root** (reports are written to `./reports`):

```powershell
k6 run main.js                                   # full workload (320 users, ~35 min)
k6 run -e SMOKE=true main.js                     # 1 user per group, 30 s polling phase -> run this first
k6 run -e GROUPS=WA main.js                      # standalone WA group: download all three AR reports
k6 run -e RUN_GROUPS=WA main.js                  # existing WA reports + bidding workload
k6 run `
  -e RUN_GROUPS=WA,CA,QC,SPONSOR,MM,WA_REPORTS `
  -e USERS_WA=5 -e RAMP_WA=30 `
  -e USERS_CA=5 -e RAMP_CA=30 `
  -e USERS_QC=5 -e RAMP_QC=30 `
  -e USERS_SPONSOR=2 -e RAMP_SPONSOR=30 `
  -e USERS_MM=2 -e RAMP_MM=30 `
  -e USERS_WA_REPORTS=5 -e RAMP_WA_REPORTS=30 `
  -e SCENARIO_TIME_SECONDS=300 `
  main.js                                         # selected groups with reduced users
k6 run -e ENV=qa -e BASE_URL=https://api.qa-wci-auction.org main.js
k6 run --out json=reports/results.json main.js   # + raw per-request data (JMeter .jtl equivalent)
```

Local dry run without touching the real system:

```powershell
node tools/mock-server.js                         # terminal 1
k6 run -e BASE_URL=http://localhost:8080 -e SMOKE=true -e SCENARIO_TIME_SECONDS=25 main.js   # terminal 2
```
(or `.\scripts\run.ps1 -Mode mock`)

### Environment variables

| Variable | Default (from the JMX) | Meaning |
|---|---|---|
| `ENV` | `qa` | JMeter `${ENV}` (host + `/{ENV}-user/api` …) |
| `BASE_URL` | `https://api.${ENV}-wci-auction.org` | API host |
| `EVENT_NAME_1` / `EVENT_NAME_2` | `A115_Perfomance_Testing_Jmeter23Nov_1` / `A194_…` | `${eventName1}` / `${eventName2}` |
| `AUCTION_EVENT_DATE` | `11-23-2026` | `${AuctionEventDate}` |
| `SCENARIO_TIME_SECONDS` | `1800` | `${ScenarioTime_Second}` (polling phase length) |
| `USERS_WA` `RAMP_WA` (also `_WA_REPORTS` `_CA` `_QC` `_SPONSOR` `_MM`) | 100/300, 100/60, 10/90 | override users / ramp-up seconds of one group |
| `RUN_GROUPS` | `WA,CA,QC,SPONSOR,MM` | run only some groups, e.g. `-e RUN_GROUPS=WA,SPONSOR` |
| `GROUPS` | unset | `GROUPS=WA` runs the standalone WA "Download All AR Reports" thread group; overrides `RUN_GROUPS` when set |
| `SMOKE` | `false` | 1 user per group + 30 s polling |
| `AES_KEY` | key from the Groovy script | 32-char AES key; prefer injecting it (CI secret) |
| `REPORT_FILE_EVENT_NAME` | `${eventName}` (literal, as JMeter sends it) | text used in the download `fileName` |
| `DEFAULT_POST_CONTENT_TYPE` | `application/x-www-form-urlencoded` | Content-Type of the 3 page-view POSTs |
| `CONTINUE_ON_LOGIN_FAILURE` | `false` | `true` = keep going with missing tokens like JMeter |
| `INCLUDE_DISABLED_JMX_BRANCHES` | `false` | include the disabled *Add Bid-2/3* branches |
| `HTTP_TIMEOUT` | `90s` | per-request timeout |
| `THRESHOLD_P95_MS` / `THRESHOLD_FAILED_RATE` / `THRESHOLD_CHECKS_RATE` | 10000 / 0.05 / 0.95 | **placeholders** (the JMX has no SLAs) |
| `REPORT_PREFIX` | — | prefix for report file names |
| `VERBOSE` | `false` | extra logging (never prints secrets, tokens or OTPs) |

Override workload values only with these variables (not by editing `executor` fields): VU counts, ramp and iteration counts are derived
together in `config.js`, so e.g. `-e USERS_WA=20 -e RAMP_WA=60` stays consistent. Do **not** use k6's `--vus/--duration/--iterations`
flags: they replace `scenarios`.

## Reports

Written by `handleSummary` into `reports/`:

* `report.html` — standalone dark dashboard with KPI cards, HTTP status-code and request-latency charts, searchable/filterable/sortable tables, thresholds, failed checks, and test configuration
* `key-metrics.json` / `key-metrics.md` — total requests, request rate, avg / median / p90 / p95 / max response time, failed %, checks passed/failed, iterations, VUs
* `summary.json` (everything), `summary.txt` (the console summary)
* the console summary includes one line per request name and per Thread Group (`name:` and `jmx_group:` sub-metrics) = JMeter *Aggregate Report*
* `--out json=reports/results.json` adds every data point (`--out csv=…` also works)

Exit code 99 means a threshold was crossed.

## Sending metrics to InfluxDB (replaces the JMeter Backend Listener)

The JMX listener targets **InfluxDB v2** (`http://localhost:8086`, organization `Eqanim`, bucket `jmeter`; the JMX names the measurement `jmeter`
and requests percentiles 90/95/99 for all samplers). k6 does not read or apply the JMX listener settings, so explicitly enable an output when
running k6. The steps below use the `xk6-output-influxdb` extension and do not require changes to the running InfluxDB or Grafana configuration.

### Windows PowerShell setup and run

1. Install Go if it is not already available, then open PowerShell in the project root:
   ```powershell
   Set-Location 'C:\Users\autom\Downloads\jmeter-to-k6\jmeter-to-k6'
   ```
2. Install xk6 and build a k6 executable with native InfluxDB v2 support. This is a one-time setup:
   ```powershell
   go install go.k6.io/xk6/cmd/xk6@latest
   $env:Path += ";$env:USERPROFILE\go\bin"
   xk6 build --with github.com/grafana/xk6-output-influxdb
   .\k6.exe version
   ```
3. Set the destination settings. Enter a **rotated token** with write access to the `jmeter` bucket; do not put it in source files or commit it:
   ```powershell
   $env:K6_INFLUXDB_ORGANIZATION = "Eqanim"
   $env:K6_INFLUXDB_BUCKET = "jmeter"
   $secureToken = Read-Host "InfluxDB write token" -AsSecureString
   $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
   try {
       $env:K6_INFLUXDB_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
   } finally {
       [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
   }
   ```
4. Run the test with InfluxDB output enabled. Change the URL if InfluxDB is not listening locally:
   ```powershell
   .\k6.exe run -o xk6-influxdb=http://localhost:8086 `
     --tag application=AUP --tag testTitle=Scenario-1 main.js
   ```
5. Clear the token from this PowerShell session after the run:
   ```powershell
   $env:K6_INFLUXDB_TOKEN = $null
   ```

The project's `start:influx-v1` script uses k6's built-in v1 output; it is **not** the command to use for a native InfluxDB v2 endpoint.
The built-in v1 output can work with InfluxDB v2 only through its v1-compatibility API (DBRP mapping and basic auth); that configuration has
not been tested here.

Notes: k6 writes its own metrics (`http_reqs`, `http_req_duration`, `checks`, … tagged `name`, `scenario`, `jmx_group`, `status`), **not** the
JMeter `jmeter` measurement. Grafana can remain connected to the same bucket, but dashboards querying JMeter's measurement/field layout may need
query updates to display k6 data. The JMeter listener's `application` and `testTitle` tags are passed above; this project's k6 summary requests
percentiles 90/95/99, while Grafana queries may need to calculate percentiles from k6 trend data. This integration has not been tested against a
real InfluxDB instance.

## What was verified (and what was not)

Verified (k6 v2.4.0, local mock API):

* All files load; 5 scenarios start; unit tests pass (`k6 run tests/unit.test.js`: RFC 6238 vectors, AES vector from Node.js crypto, 10 JSONPath/regex checks)
* Mock verified **end to end**: the mock decrypts each password and TOTP with Node's native crypto + an independent TOTP implementation, and rejected nothing (all logins accepted, 0 unauthorized, 0 failed requests)
* The 72 sampler definitions in the JMX (54 AR-group + 18 monitoring-group, sequential and parallel) were compared with the requests actually sent: method, path, query-parameter order, header names and static header values — 0 mismatches
* Correlations: per-group `entity-id`/`languageId`/event-name sources checked with distinct IDs; multipart upload received with part name `bidTemplate`
* Workload: exactly *users* iterations, 0 dropped, 100 distinct CSV rows consumed for 100 users, polling loop counts match JMeter's Runtime/Timer logic
* Clean failure handling for wrong AES key and bad CSV header; no passwords/tokens/OTPs in console output

**Not verified** (needs your environment): behaviour against the real API — response shapes are assumed from the extractor expressions;
whether the server accepts the exact request bytes; real TOTP clock skew; k6 memory with 320 VUs on your load generator.

## Assumptions and differences from JMeter

1. **No assertions exist in the JMX.** Added: HTTP 2xx/3xx check per request and "value extracted" checks for each correlation. Thresholds are placeholders.
2. **Content-Type of the 3 page-view POSTs.** The JMX sets none; JMeter falls back to `application/x-www-form-urlencoded`. Reproduced; switch with `DEFAULT_POST_CONTENT_TYPE` if the API expects JSON.
3. **Parallel Controller.** JMeter runs each branch in its own thread. k6 has no per-VU threads, so due branches are fired together with `http.batch()` and each branch keeps its own timer/runtime. Request counts and cadence match; sub-second jitter differs.
4. **AES key** is read from the Groovy script (it says it equals the front-end key, i.e. an app constant) and used as the default of `AES_KEY`. Move it to a secret if your policy requires.
5. **Login failure aborts that user's iteration** (JMeter would continue with `NOT_FOUND` tokens). Switch with `CONTINUE_ON_LOGIN_FAILURE=true`.
6. `mfa-login-verify` URL is derived from `ENV` (JMX hard-codes `qa`; identical for ENV=qa).
7. `vintageID` and `saleEventId` extractors have no default in the JMX; `NotFound` is used so failures are visible.
8. JSON-extractor "Match No. 0" = random match, as in JMeter (single matches are deterministic).
9. The report download body is discarded (`responseType: 'none'`); transfer time is still measured.
10. Upload file names are the original JMeter names (`data/files.csv` column `uploadFileName`), although the files on disk use underscores.
11. Trailing spaces in header values / JSONPath strings are trimmed; the literal `${eventName}` in the download `fileName` is preserved (undefined JMeter variable).
12. Memory: 320 VUs are pre-allocated (one per concurrent 30-minute user); the bid templates are shared through a `SharedArray`.
13. **Data warning:** the WA / CA / QC CSVs contain only 48 / 39 / 56 unique accounts for their 100 rows. Concurrent sessions of one account may invalidate each other — same as in JMeter.

## Not translated / partially translated

| JMeter element | Status |
|---|---|
| Backend Listener (InfluxDB **v2**: org `Eqanim`, bucket `jmeter`, measurement `jmeter`; its token is stored in the JMX — consider rotating it) | Not copied. k6's built-in `influxdb` output is v1-only (tested) – see "Sending metrics to InfluxDB" below |
| View Results Tree / Summary / Aggregate / Table listeners | Replaced by `handleSummary` + `--out` |
| HTTP Cache Manager, DNS Cache Manager | No k6 equivalent (k6 has no HTTP cache) |
| Connect timeout 20 s | k6 cannot set it per request; response timeout 90 s is applied |
| `nz.co.breakpoint…RetryPostProcessor` ×28 (plugin) | All disabled in the JMX; not translated |
| Disabled: Simple Controller with *Add Bid-2/3*, regex `EntityId` extractors, "User Defined Variables (wat)" | Ignored; Add Bid-2/3 available with `INCLUDE_DISABLED_JMX_BRANCHES=true` |
| 2 Groovy JSR223 scripts | Fully ported (`utils/crypto.js`) |
| 37 BeanShell post-processors (`props.put`) | Not needed (`ctx` holds the values) |
| bzm Parallel Controller (BlazeMeter plugin) | Emulated (`utils/parallel.js`), see assumption 3 |
