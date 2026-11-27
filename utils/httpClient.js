/**
 * utils/httpClient.js  —  the single place where HTTP requests are built and sent
 * =============================================================================
 * Replaces, for every sampler:
 *   - JMeter "HTTP Request Defaults"  (host, 90 s response timeout)
 *   - Test-Plan "HTTP Header manager" merged with the sampler's own Header Manager
 *   - JMeter's definition of success (HTTP 2xx/3xx)
 *   - the (missing) Response Assertions -> a basic status check() is added for every request
 *
 * Every request function in requests/*.js calls   prepareRequest()  (build)  and  sendRequest() / batch (send).
 * Splitting "build" and "send" is what lets utils/parallel.js fire several requests concurrently with http.batch().
 */
import http from 'k6/http'; // k6 built-in HTTP module
import { check } from 'k6'; // k6 built-in assertion helper (replaces JMeter Response Assertion)
import exec from 'k6/execution';
import { Counter, Trend } from 'k6/metrics';
import { BASE_URL, GROUPS, HTTP_TIMEOUT, VERBOSE } from '../config.js'; // <- config.js : base URL, timeout, logging flag
import { mergeHeaders, TEST_PLAN_HEADERS } from './headers.js'; // <- utils/headers.js : Header Manager merge
import { isMissing } from './extractors.js'; // <- utils/extractors.js : "was a value extracted?" test

// JMeter treats HTTP 2xx and 3xx as success; k6's default is 200-399 as well, but we set it explicitly so
// `http_req_failed` (error %) is comparable with the JMeter "Error %" column.
http.setResponseCallback(http.expectedStatuses({ min: 200, max: 399 }));

/**
 * Java-style URL encoding (JMeter uses java.net.URLEncoder for arguments with "Encode?" ticked):
 * spaces become '+', and  ! ' ( ) ~  are percent-encoded.
 */
export function javaUrlEncode(value) {
  return encodeURIComponent(String(value))
    .replace(/%20/g, '+')
    .replace(/[!'()~]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

/**
 * Build a query string from JMeter "Parameters" rows, keeping the JMX order.
 * @param {Array<[string, any, boolean?]>} pairs  [name, value, encode]   encode=true == JMeter "Encode?" ticked
 *        An empty / undefined value produces  `name=`  (exactly what JMeter sends for an empty parameter).
 */
export function buildQuery(pairs) {
  return pairs
    .map(([name, value, encode]) => {
      const v = value === undefined || value === null ? '' : String(value);
      return `${name}=${encode ? javaUrlEncode(v) : v}`;
    })
    .join('&');
}

// First failure per request label is logged once per VU (avoids flooding the console on a bad run)
const alreadyWarned = {};
const responseStatusCodes = new Counter('response_status_codes');
const requestResponseTime = new Trend('request_response_time', true);

function requestMetricTags(label) {
  const scenarioName = exec.scenario && exec.scenario.name;
  const groupKey = Object.keys(GROUPS).find((key) => GROUPS[key].scenario === scenarioName);
  return groupKey ? { name: label, jmx_group: groupKey } : { name: label };
}

function recordResponseMetrics(res, label) {
  const tags = requestMetricTags(label);
  responseStatusCodes.add(1, { ...tags, status: String(res.status) });
  requestResponseTime.add(res.timings.duration, tags);
}

/**
 * Describe a request without sending it.
 * @param {object} spec
 * @param {string}  spec.label        JMeter sampler name  -> becomes the k6 `name` tag (report label)
 * @param {string}  spec.method       GET | POST
 * @param {string}  spec.path         path (starting with "/") appended to BASE_URL
 * @param {Array}   [spec.query]      see buildQuery()
 * @param {string|object} [spec.body] raw string body or multipart object (see requests/upload.js)
 * @param {object}  [spec.headers]    sampler-level Header Manager (merged over the Test-Plan headers)
 * @param {string}  [spec.responseType] 'none' to discard the body (used for the report download)
 * @param {function}[spec.onResponse] extractors / extra checks, called with the k6 response
 * @returns {{label, method, url, body, params, finish: function}}
 */
export function prepareRequest(spec) {
  const url = BASE_URL + spec.path + (spec.query && spec.query.length ? `?${buildQuery(spec.query)}` : '');
  const params = {
    headers: mergeHeaders(TEST_PLAN_HEADERS, spec.headers), // Test-Plan Header Manager + sampler Header Manager
    tags: { name: spec.label }, // JMeter sampler name = report label (also avoids a new time series per dynamic URL)
    timeout: HTTP_TIMEOUT, // JMeter response timeout 90 000 ms
  };
  if (spec.responseType) params.responseType = spec.responseType;

  return {
    label: spec.label,
    method: spec.method,
    url,
    body: spec.body === undefined ? null : spec.body,
    params,
    /** Called with the response once it is received (works for http.request and http.batch alike). */
    finish(res) {
      recordResponseMetrics(res, spec.label);
      const ok = check(
        res,
        { [`${spec.label}: HTTP status is 2xx/3xx`]: (r) => r.status >= 200 && r.status < 400 },
        { name: spec.label }
      );
      if (!ok && (VERBOSE || !alreadyWarned[spec.label])) {
        alreadyWarned[spec.label] = true;
        console.warn(`[${spec.label}] HTTP ${res.status} ${res.error ? `(${res.error})` : ''}`); // never prints headers/body
      }
      if (spec.onResponse) spec.onResponse(res); // JMeter post-processors (extractors)
      return res;
    },
  };
}

/** Build + send one request, then run its checks/extractors. Returns the k6 response. */
export function sendRequest(spec) {
  const p = prepareRequest(spec);
  const res = http.request(p.method, p.url, p.body, p.params);
  return p.finish(res);
}

/**
 * Assert that a correlated value (token, id ...) was really extracted.
 * Adds a k6 check "<label>: <variable> extracted" so correlation problems are visible in the summary.
 */
export function checkCorrelation(label, variableName, value) {
  return check(value, { [`${label}: ${variableName} extracted`]: (v) => !isMissing(v) }, { name: label });
}
