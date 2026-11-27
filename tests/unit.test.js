/**
 * tests/unit.test.js  —  offline unit tests for the helper modules (no network, no CSV needed)
 * Run:  k6 run tests/unit.test.js
 *   - TOTP against the official RFC 6238 SHA-1 test vectors (secret "12345678901234567890")
 *   - AES-256-CBC against a value produced independently with Node.js crypto
 *   - JSONPath / regex extractors using the exact expressions found in the JMX
 */
import { check } from 'k6';
import { generateTOTP, base32Decode, encryptAesCbcHex, encryptTOTP } from '../utils/crypto.js';
import { jsonPathQuery } from '../utils/jsonPath.js';
import { extractRegex } from '../utils/extractors.js';
import { buildHtmlReport, buildKeyMetrics } from '../utils/summary.js';

export const options = { vus: 1, iterations: 1, thresholds: { checks: ['rate==1'] } };

const RFC_SECRET_B32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // ASCII "12345678901234567890"

export default async function () {
  // ---- TOTP: RFC 6238 Appendix B (SHA-1); the RFC lists 8 digits, we use the last 6 ----
  check(null, {
    'TOTP t=59          -> 287082': () => generateTOTP(RFC_SECRET_B32, 59 * 1000) === '287082',
    'TOTP t=1111111109  -> 081804': () => generateTOTP(RFC_SECRET_B32, 1111111109 * 1000) === '081804',
    'TOTP t=1234567890  -> 005924': () => generateTOTP(RFC_SECRET_B32, 1234567890 * 1000) === '005924',
    'TOTP is always 6 digits': () => /^\d{6}$/.test(generateTOTP('JBSWY3DPEHPK3PXP')),
    'Base32 decode "MFRGG===" = abc': () => String.fromCharCode(...base32Decode('MFRGG===')) === 'abc',
  });

  // ---- AES-256-CBC (key f1b82fa3..., IV 00112233..eeff, plaintext "Test@1234") — expected value from Node.js crypto ----
  const ct = await encryptAesCbcHex('Test@1234', '00112233445566778899aabbccddeeff');
  check(ct, { 'AES-CBC matches Node.js output': (v) => v === '7907e64eb08a4e71525e94210501528c' });
  const enc = await encryptTOTP('123456', '00112233445566778899aabbccddeeff');
  check(enc, { 'encrypted TOTP is 32 hex chars (1 AES block)': (v) => /^[0-9a-f]{32}$/.test(v) });

  // ---- JSONPath expressions copied from the JMX ----
  const j = {
    data: [
      { Entity_Legal_Name: 'Washington', Entity_ID: 'W1', Entity_General_Account_Number: 'WA1' },
      { Entity_Legal_Name: 'California', Entity_ID: 'C1', Entity_General_Account_Number: 'CA1' },
    ],
  };
  check(null, {
    "filter ==  $.data[?(@.Entity_Legal_Name=='California')].Entity_ID": () => jsonPathQuery(j, "$.data[?(@.Entity_Legal_Name=='California')].Entity_ID")[0] === 'C1',
    'deep scan   $..data[?(@.Entity_General_Account_Number == "WA1")].Entity_ID': () =>
      jsonPathQuery({ x: j }, '$..data[?(@.Entity_General_Account_Number == "WA1")].Entity_ID')[0] === 'W1',
    'index       $.data[0].Entity_ID': () => jsonPathQuery(j, '$.data[0].Entity_ID')[0] === 'W1',
    'wildcard    $.data.t[*].id': () => jsonPathQuery({ data: { t: [{ id: 1 }, { id: 2 }] } }, '$.data.t[*].id').length === 2,
    'nested      $.data.EntityRole[0].entityid': () => jsonPathQuery({ data: { EntityRole: [{ entityid: 'E' }] } }, '$.data.EntityRole[0].entityid')[0] === 'E',
    'no match returns []': () => jsonPathQuery(j, "$.data[?(@.Entity_Legal_Name=='Nope')].Entity_ID").length === 0,
  });

  // ---- Regex extractors from the JMX ----
  const body = '{"idToken": {"jwtToken": "AAA.BBB"}, "refreshToken": {"token": "R1"}, "User_ID":"u-1","x":{"User_ID":"u-2"}}';
  check(null, {
    'regex idToken': () => extractRegex(body, '"idToken":\\s*\\{\\s*"jwtToken":\\s*"(.*?)"', 0, 'NOT_FOUND') === 'AAA.BBB',
    'regex refreshToken': () => extractRegex(body, '"refreshToken":\\s*\\{\\s*"token":\\s*"(.*?)"', 0, 'NOT_FOUND') === 'R1',
    'regex match No.1 picks the first': () => extractRegex(body, '"User_ID":"([^"]+)"', 1, 'NOT_FOUND') === 'u-1',
    'regex default when missing': () => extractRegex(body, '"nope":"(.*?)"', 0, 'NOT_FOUND') === 'NOT_FOUND',
  });

  const reportData = {
    state: { testRunDurationMs: 1200 },
    metrics: {
      http_reqs: { values: { count: 2, rate: 1.67 } },
      http_req_duration: { values: { avg: 10, med: 9, 'p(90)': 15, 'p(95)': 18, max: 20 } },
      http_req_failed: { values: { rate: 0 } },
      checks: { values: { passes: 1, fails: 1 } },
      iterations: { values: { count: 1 } },
      dropped_iterations: { values: { count: 0 } },
      vus: { values: { value: 1, min: 1, max: 2 } },
      vus_max: { values: { max: 1 } },
      data_received: { values: { count: 2048 } },
      data_sent: { values: { count: 1024 } },
      'request_response_time{name:unsafe <request>,jmx_group:WA}': {
        values: { avg: 10, min: 5, 'p(95)': 18, max: 20 },
      },
      'response_status_codes{status:200,name:unsafe <request>,jmx_group:WA}': { values: { count: 2 } },
      'response_status_codes{status:500,name:unsafe <request>,jmx_group:WA}': { values: { count: 1 } },
      'http_req_duration{name:unsafe <request>}': {
        values: { avg: 10, 'p(95)': 18, max: 20 },
        thresholds: { 'max>=0': { ok: true } },
      },
      'http_req_duration{jmx_group:WA}': { values: { avg: 10, 'p(95)': 18, max: 20 } },
      http_req_failed_threshold: { thresholds: { 'rate<0.05': { ok: false } } },
    },
    root_group: { checks: [{ name: 'unsafe <check>', passes: 0, fails: 1 }], groups: [] },
  };
  const htmlReport = buildHtmlReport(reportData, buildKeyMetrics(reportData), {
    environment: 'qa',
    baseUrl: 'https://user:secret@example.test?token=private',
    application: 'AUP',
    bucket: 'jmeter',
    scenarioTimeSeconds: 30,
    eventName1: 'event-1',
    eventName2: 'event-2',
    auctionEventDate: '11-24-2026',
    thresholds: { p95Ms: 10000, failedRate: 0.05, checksRate: 0.95 },
    groups: [{ key: 'WA', name: 'Washington group', users: 1, rampSeconds: 1, iterationsPerUser: 1 }],
  });
  check(htmlReport, {
    'HTML report includes dashboard filters, charts, and test config': (value) =>
      value.includes('<!doctype html>') &&
      value.includes('Errors by HTTP status code') &&
      value.includes('id="group-filter"') &&
      value.includes('data-sort="p95"') &&
      value.includes('Test configuration') &&
      value.includes('Minimum Users') &&
      value.includes('500') &&
      value.includes('credentials-redacted'),
    'HTML report escapes labels and shows failures': (value) =>
      value.includes('unsafe &lt;request&gt;') &&
      value.includes('unsafe &lt;check&gt;') &&
      value.includes('FAIL'),
  });
}
