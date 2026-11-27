/**
 * config.js  —  CENTRAL CONFIGURATION  (imported by almost every other file)
 * =============================================================================
 * Converted from : reference/Scenario-1_200_100_20_users_30_min.jmx
 *
 * What lives here (and which JMeter element it replaces):
 *
 *   JMeter element                                   ->  k6 equivalent in this file
 *   -----------------------------------------------      -------------------------------------------
 *   Test Plan  "User Defined Variables"              ->  TEST_VARS   (ENV, eventName1/2, ScenarioTime_Second, AuctionEventDate)
 *   Hard-coded host  api.${ENV}-wci-auction.org      ->  BASE_URL + API paths (SERVICE)
 *   HTTP Request Defaults (response timeout 90 000)  ->  HTTP_TIMEOUT
 *   5 x Thread Group (users / ramp-up / loops)       ->  GROUPS  +  options.scenarios
 *   (no JMeter equivalent – added)                   ->  thresholds
 *   JSR223 Groovy  (AES key / TOTP settings)         ->  AES_KEY / TOTP
 *
 * The original JMX contains FIVE Thread Groups, not three:
 *   1. WA  ARs Download Report / Add bidding   100 users, ramp 300 s
 *   2. CA  ARs Download Report / Add bidding   100 users, ramp 300 s
 *   3. QC  ARs Download Report / Add bidding   100 users, ramp 300 s
 *   4. Sponsor        Monitoring page           10 users, ramp  90 s
 *   5. Market Monitor Monitoring page           10 users, ramp  90 s
 * All five run in PARALLEL (JMeter runs every enabled Thread Group at once).
 * A separate WA report-only group from "Download All WA AUP Scenario 3.jmx" is also available as WA_REPORTS.
 *
 * Everything below can be overridden from the command line with  -e NAME=value
 * (read through k6's __ENV object).  See README.md -> "Environment variables".
 */

// -----------------------------------------------------------------------------
// Small helpers to read environment variables safely
// -----------------------------------------------------------------------------
const env = (name, fallback) =>
  __ENV[name] !== undefined && __ENV[name] !== '' ? __ENV[name] : fallback;

const envNumber = (name, fallback) => {
  const n = Number(env(name, fallback));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

const envBool = (name, fallback) => {
  const v = String(env(name, fallback)).toLowerCase();
  return v === 'true' || v === '1' || v === 'yes';
};

/** SMOKE=true -> 1 user per group, 30 s scenario. Handy to validate scripts quickly. */
export const SMOKE = envBool('SMOKE', false);

// -----------------------------------------------------------------------------
// 1) TEST PLAN "User Defined Variables"  (JMX: TestPlan.user_defined_variables)
//    The JMX also contains a DISABLED "User Defined Variables" element
//    (ENV=wat, 10000 s ...). Disabled elements are ignored, as JMeter does.
// -----------------------------------------------------------------------------
export const TEST_VARS = {
  // JMeter ${ENV}  -> used in host name and in the service path prefixes
  ENV: env('ENV', 'qa'),
  // JMeter ${eventName1}  (used by CA, QC, Sponsor and Market Monitor groups)
  eventName1: env('EVENT_NAME_1', 'A115_Perfomance_Testing_Jmeter24Nov_1'),
  // JMeter ${eventName2}  (used by the WA group)
  eventName2: env('EVENT_NAME_2', 'A194_Perfomance_Testing_Jmeter23Nov2'),
  // JMeter ${AuctionEventDate}  (used in the report download "fileName"/"eventDate")
  auctionEventDate: env('AUCTION_EVENT_DATE', '11-24-2026'),
  // JMeter ${ScenarioTime_Second}: how long every "Runtime Controller" keeps looping (seconds)
  scenarioTimeSeconds: envNumber('SCENARIO_TIME_SECONDS', SMOKE ? 30 : 1800),
};

const ENV_NAME = TEST_VARS.ENV;

/**
 * JMX QUIRK: the report download "fileName" is  'Client Bids Audit Report - ${eventName} ${AuctionEventDate} ${genAcNo}'
 * but the variable ${eventName} is NEVER defined in the JMX (only eventName1 / eventName2 exist), so JMeter sends the
 * text "${eventName}" literally. That behaviour is preserved by default. To send a real event name instead:
 *   -e REPORT_FILE_EVENT_NAME=A115_Perfomance_Testing_Jmeter23Nov_1
 */
export const REPORT_FILE_EVENT_NAME = env('REPORT_FILE_EVENT_NAME', '${eventName}');

// -----------------------------------------------------------------------------
// 2) URLs   (JMX: every sampler uses  https://api.${ENV}-wci-auction.org/${ENV}-<service>/api/...)
// -----------------------------------------------------------------------------
/** e.g. https://api.qa-wci-auction.org   (override with -e BASE_URL=https://... ) */
export const BASE_URL = env('BASE_URL', `https://api.${ENV_NAME}-wci-auction.org`);

/** Path prefix of each back-end micro-service:  /qa-user/api , /qa-auction/api , /qa-report/api */
export const SERVICE = {
  user: `/${ENV_NAME}-user/api`,
  auction: `/${ENV_NAME}-auction/api`,
  report: `/${ENV_NAME}-report/api`,
};

/**
 * Value of the "origin" request header.
 * The JMX hard-codes these two literals (they are NOT derived from ${ENV}), so they are kept as-is.
 */
export const ORIGIN_WEB = env('ORIGIN_WEB', 'https://www.qa-wci-auction.org'); // mfa-login-verify, get-event-list, get-report-event-entity-list
export const ORIGIN_MOCK = env('ORIGIN_MOCK', 'https://www.mock-wci-auction.org'); // Add Bid-1 only

/**
 * Content-Type JMeter sends for POST requests whose Header Manager has NO Content-Type
 * (the three "add-page-view-user-activity" calls). JMeter falls back to form-urlencoded.
 * ASSUMPTION (see README): override with -e DEFAULT_POST_CONTENT_TYPE=application/json if needed.
 */
export const DEFAULT_POST_CONTENT_TYPE = env('DEFAULT_POST_CONTENT_TYPE', 'application/x-www-form-urlencoded');

// -----------------------------------------------------------------------------
// 3) HTTP behaviour  (JMX: "HTTP Request Defaults")
//    response_timeout = 90000 ms  -> per-request timeout 90 s
//    connect_timeout  = 20000 ms  -> k6 cannot set a connect timeout per request (documented in README)
// -----------------------------------------------------------------------------
export const HTTP_TIMEOUT = env('HTTP_TIMEOUT', '90s');

// -----------------------------------------------------------------------------
// 4) AUTHENTICATION constants  (JMX: Groovy JSR223 PreProcessors of "Login" and "mfa-login-verify")
// -----------------------------------------------------------------------------
/**
 * AES-256-CBC key used to encrypt the password, the "isExistingUser" flag and the TOTP.
 * Taken from the Groovy script in the JMX:  final String KEY = "f1b82fa3..."  (32 chars, read as UTF-8 => 32 bytes).
 * The Groovy comment states it matches the key embedded in the web front-end, i.e. it is an application constant,
 * not a user credential. Prefer to inject it:  -e AES_KEY=<key>  (CI secret) instead of editing this file.
 */
export const AES_KEY = env('AES_KEY', 'f1b82fa36f5a28c67aded60c86073d20');

/** TOTP parameters exactly as coded in the Groovy script: HMAC-SHA1, 30 second step, 6 digits (RFC 6238). */
export const TOTP = { periodSeconds: 30, digits: 6, algorithm: 'sha1' };

/**
 * JMeter has no notion of "abort on failed login": it carries on with 'NOT_FOUND' tokens.
 * Default here: stop that virtual user's iteration (cleaner results). Set true to mimic JMeter exactly.
 */
export const CONTINUE_ON_LOGIN_FAILURE = envBool('CONTINUE_ON_LOGIN_FAILURE', false);

/** Include the Parallel-Controller branches that are DISABLED in the JMX (Add Bid-2 / Add Bid-3). */
export const INCLUDE_DISABLED_JMX_BRANCHES = envBool('INCLUDE_DISABLED_JMX_BRANCHES', false);

/** Extra console logging (never prints passwords, tokens, secrets or OTPs). */
export const VERBOSE = envBool('VERBOSE', false);

// -----------------------------------------------------------------------------
// 5) THREAD GROUPS  (JMX: 5 x ThreadGroup)
//    Each entry mirrors the original Thread Group properties.
// -----------------------------------------------------------------------------
/**
 * csv.recycle mirrors JMeter "Recycle on EOF?" of the CSV Data Set Config
 * (WA = false, all others = true; all have shareMode "All threads", ignoreFirstLine=true).
 * With 100 users and 100 CSV rows (or 10/10) recycling never actually happens.
 */
const GROUP_DEFINITIONS = {
  WA: {
    key: 'WA',
    jmxName: 'WA ARs Downlaod Report Add_bidding_Page WA 100 users',
    scenario: 'group1_WA', // name of the k6 scenario == name of the exported function in main.js
    users: 100, // ThreadGroup.num_threads
    rampSeconds: 300, // ThreadGroup.ramp_time
    loops: 1, // LoopController.loops (each user runs the flow ONCE)
    csv: { file: 'WA_100_Users_MFA_Secrete_Keys.csv', recycle: false, type: 'AR' },
    bidFileKey: 'WA', // row of data/files.csv used by "Upload Bids"
  },
  WA_REPORTS: {
    key: 'WA_REPORTS',
    jmxName: 'Download All AR Reports 100 users',
    scenario: 'group6_WAReports',
    users: 100,
    rampSeconds: 60,
    loops: 1,
    csv: { file: 'WA_100_Users_MFA_Secrete_Keys.csv', recycle: false, type: 'AR' },
    bidFileKey: null,
  },
  CA: {
    key: 'CA',
    jmxName: 'CA ARs Downlaod Report Add_bidding_Page 100 users',
    scenario: 'group2_CA',
    users: 100,
    rampSeconds: 300,
    loops: 1,
    csv: { file: 'CA_100_Users_MFA_Secrete_Keys.csv', recycle: true, type: 'AR' },
    bidFileKey: 'CA',
  },
  QC: {
    key: 'QC',
    jmxName: 'QC ARs Downlaod Report Add_bidding_Page 100 users',
    scenario: 'group3_QC',
    users: 100,
    rampSeconds: 300,
    loops: 1,
    csv: { file: 'QC_100_Users_MFA_Secrete_Keys.csv', recycle: true, type: 'AR' },
    bidFileKey: 'QC',
  },
  SPONSOR: {
    key: 'SPONSOR',
    jmxName: 'Monitoring_Page Sponsor 10 users',
    scenario: 'group4_Sponsor',
    users: 10,
    rampSeconds: 90,
    loops: 1,
    csv: { file: 'Sponsor_10_Users_MFA_Secrete_Keys.csv', recycle: true, type: 'MONITORING' },
    bidFileKey: null, // no upload in this group
  },
  MM: {
    key: 'MM',
    jmxName: 'Monitoring_Page Market Monitor 10 users',
    scenario: 'group5_MarketMonitor',
    users: 10,
    rampSeconds: 90,
    loops: 1,
    csv: { file: 'Market_Monitor_10_Users_MFA_Secrete_Keys.csv', recycle: true, type: 'MONITORING' },
    bidFileKey: null,
  },
};

// -- Apply optional overrides:  USERS_WA=5  RAMP_WA=30   (also WA_REPORTS, CA, QC, SPONSOR, MM) --------
for (const g of Object.values(GROUP_DEFINITIONS)) {
  g.users = Math.max(1, Math.floor(envNumber(`USERS_${g.key}`, SMOKE ? 1 : g.users)));
  g.rampSeconds = Math.max(1, envNumber(`RAMP_${g.key}`, SMOKE ? 1 : g.rampSeconds));
}

/** GROUPS=WA selects the standalone WA report-download group; RUN_GROUPS retains the original group selection. */
const selectedGroups = env('GROUPS', '');
const requested = (selectedGroups || env('RUN_GROUPS', 'WA,CA,QC,SPONSOR,MM'))
  .split(',')
  .map((s) => s.trim().toUpperCase())
  .map((key) => (selectedGroups && key === 'WA' ? 'WA_REPORTS' : key))
  .filter(Boolean);

for (const k of requested) {
  if (!GROUP_DEFINITIONS[k]) {
    throw new Error(`GROUPS/RUN_GROUPS contains unknown group "${k}". Valid: ${Object.keys(GROUP_DEFINITIONS).join(', ')}`);
  }
}

/** Groups that are actually going to run (data is only loaded for these - see utils/dataLoader.js). */
export const ACTIVE_GROUP_KEYS = requested;
export const GROUPS = GROUP_DEFINITIONS;

// -----------------------------------------------------------------------------
// 6) k6 SCENARIOS  (the heart of "preserve the JMeter workload model")
// -----------------------------------------------------------------------------
/**
 * WHY constant-arrival-rate and not ramping-vus?
 *
 * A JMeter Thread Group with  N threads, ramp-up R seconds, loop count 1  does this:
 *   - starts thread #i at  i * (R / N)  seconds   (a new user every R/N seconds)
 *   - every thread executes the whole flow exactly ONCE and then ends
 *   - the Nth thread takes the Nth CSV row
 *
 * k6 `ramping-vus` / `per-vu-iterations` cannot stagger the start of individual VUs, and `ramping-vus`
 * would LOOP the flow again and again (re-login = extra load that JMeter never generates).
 * `constant-arrival-rate` with rate=1 per (R/N) seconds reproduces JMeter exactly:
 *   -> one new iteration every R/N seconds, N iterations in total, each user runs once.
 *
 * Details:
 *  - k6 fires an iteration at t=0 and its end boundary is inclusive, so `duration` is set to
 *    (N-1)*period + period/2 which yields EXACTLY N iterations (not N+1).
 *  - preAllocatedVUs = maxVUs = N : every user needs its own VU because one iteration lasts ~ScenarioTime (30 min).
 *  - gracefulStop must be longer than one iteration, otherwise k6 would kill users after 30 s.
 */
const GRACEFUL_STOP_MARGIN_SECONDS = envNumber('GRACEFUL_STOP_MARGIN_SECONDS', 300);

function buildScenario(g) {
  const periodSeconds = g.rampSeconds / g.users; // JMeter: delay between two thread starts
  const durationMs = Math.round(((g.users - 1) * periodSeconds + periodSeconds / 2) * 1000);

  // k6 rejects arrival-rate durations below 1 s. That only happens with tiny overrides (e.g. SMOKE with 1 user):
  // there is nothing to stagger, so run exactly `users` iterations at once. Each still gets a unique iteration number.
  if (durationMs < 1000) {
    return {
      executor: 'shared-iterations',
      vus: g.users,
      iterations: g.users,
      maxDuration: `${Math.ceil(TEST_VARS.scenarioTimeSeconds + GRACEFUL_STOP_MARGIN_SECONDS + g.rampSeconds)}s`,
      gracefulStop: `${Math.ceil(TEST_VARS.scenarioTimeSeconds + GRACEFUL_STOP_MARGIN_SECONDS)}s`,
      exec: g.scenario,
      tags: { jmx_group: g.key },
    };
  }
  return {
    executor: 'constant-arrival-rate',
    rate: 1,
    timeUnit: `${Math.round(periodSeconds * 1000)}ms`,
    duration: `${durationMs}ms`,
    preAllocatedVUs: g.users,
    maxVUs: g.users,
    gracefulStop: `${Math.ceil(TEST_VARS.scenarioTimeSeconds + GRACEFUL_STOP_MARGIN_SECONDS)}s`,
    exec: g.scenario, // exported function in main.js (scenarios/groupN_*.js)
    tags: { jmx_group: g.key },
  };
}

const scenarios = {};
for (const key of ACTIVE_GROUP_KEYS) {
  scenarios[GROUPS[key].scenario] = buildScenario(GROUPS[key]);
}

// -----------------------------------------------------------------------------
// 7) THRESHOLDS  (not present in the JMX - PLACEHOLDERS, tune them to your SLA)
// -----------------------------------------------------------------------------
/**
 * Names of every HTTP request, used to build one "sub-metric" per request so the end-of-test summary shows a
 * JMeter-style "Aggregate Report" (avg / med / p90 / p95 / max per request label).
 * The trick: a threshold that can never fail ('max>=0') makes k6 keep a sub-metric for that tag.
 * Keep in sync with the `name:` tag values used in requests/*.js (they are the JMeter sampler names).
 */
export const REQUEST_LABELS = [
  'Login', 'mfa-login-verify', 'get_user_byToken', 'HomePage_add-page-view-user-activity',
  'getJurisdctionList', 'get_EntityToken', 'getAllLanguagesForJurisdiction', 'get-event-list',
  'get-report-event-entity-list', 'Download - client Bids Audit Report', 'getLiveEvent',
  'BiddingScreen_add-page-view-user-activity', 'Reports_add-page-view-user-activity',
  'Download - Financial statement Report', 'Download - Client bids Report',
  'get-all-event-detailsToken', 'Upload Bids',
  'get-All-bidding-list', 'get-all-event-details', 'get-all-auctions-other-details', 'Add Bid-1',
  'Add Bid-2', 'Add Bid-3', 'all-events', 'sale-event-monitoring', 'Monitoring_add-page-view-user-activity',
  'get-submitted-bids', 'get-auction-monitoring-event-details', 'get-auction-monitoring-event-bid-details',
];

const thresholds = {
  // PLACEHOLDER SLAs (override with env vars). abortOnFail=false so a bad run is never silently cut short.
  http_req_failed: [{ threshold: `rate<${envNumber('THRESHOLD_FAILED_RATE', 0.05)}`, abortOnFail: false }],
  http_req_duration: [`p(95)<${envNumber('THRESHOLD_P95_MS', 10000)}`],
  checks: [`rate>${envNumber('THRESHOLD_CHECKS_RATE', 0.95)}`],
  // Arrival-rate executors drop iterations when no VU is free -> the workload would be smaller than JMeter's.
  dropped_iterations: ['count==0'],
};
for (const label of REQUEST_LABELS) thresholds[`http_req_duration{name:${label}}`] = ['max>=0']; // reporting only
for (const key of ACTIVE_GROUP_KEYS) thresholds[`http_req_duration{jmx_group:${key}}`] = ['max>=0']; // per Thread Group
for (const key of ACTIVE_GROUP_KEYS) {
  for (const label of REQUEST_LABELS) {
    thresholds[`request_response_time{name:${label},jmx_group:${key}}`] = ['max>=0']; // per-request/per-group report data
  }
}
for (const status of [
  0, 200, 201, 202, 204, 206, 301, 302, 304, 307, 308, 400, 401, 402, 403, 404, 405, 408, 409, 410, 413, 415, 422, 429,
  500, 501, 502, 503, 504, 505, 507, 508, 520, 521, 522, 523, 524, 525, 526,
]) {
  thresholds[`response_status_codes{status:${status}}`] = ['count>=0']; // status-code chart data
  for (const key of ACTIVE_GROUP_KEYS) {
    thresholds[`response_status_codes{status:${status},jmx_group:${key}}`] = ['count>=0']; // group-filtered status chart data
  }
}

// -----------------------------------------------------------------------------
// 8) k6 `options`   (exported through main.js)
// -----------------------------------------------------------------------------
export const options = {
  scenarios,
  thresholds,
  // statistics requested by the task: avg, median, p90, p95, max (+min, p99)
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  // JMeter keeps cookies per thread, k6 does it per VU automatically (no setting needed).
  // JMeter "HTTP Cache Manager" / "DNS Cache Manager": no k6 equivalent (k6 has no HTTP cache).
  // JMeter "use KeepAlive" = true on every sampler -> k6 reuses connections by default (nothing to set).
  // The User-Agent is sent explicitly through utils/headers.js (it comes from the JMX Header Managers).
  discardResponseBodies: false, // extractors need the body; individual requests opt out (downloads)
};
