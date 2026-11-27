/**
 * utils/extractors.js  —  replacements for the JMeter post-processors
 * =============================================================================
 *   JMeter "Regular Expression Extractor"  ->  extractRegex()
 *   JMeter "JSON Extractor"                ->  extractJson()
 *
 * Both mimic JMeter's rules:
 *   - "Match No." = 0  -> pick a RANDOM match,  N > 0 -> pick the Nth match (1-based)
 *   - when nothing matches, the configured "Default Value" is returned
 *     (JMX uses 'NOT_FOUND' for regex and 'NotFound' for JSON extractors)
 *
 * Used by: requests/auth.js, requests/common.js, requests/arReports.js, requests/monitoring.js
 */
import { jsonPathQuery } from './jsonPath.js'; // <- utils/jsonPath.js : evaluates "$.data[?(@.x=='y')].id"

/** Sentinels used as JMeter "Default Value". A correlation check fails when a variable still holds one of them. */
export const NOT_FOUND_VALUES = ['NOT_FOUND', 'NotFound', 'NotFound2'];

/** Is this extracted value a "nothing found" sentinel (or empty)? */
export function isMissing(value) {
  return value === undefined || value === null || value === '' || NOT_FOUND_VALUES.indexOf(value) !== -1;
}

/** Choose a match like JMeter does (0 = random, N = Nth). */
function pick(matches, matchNumber) {
  if (matches.length === 0) return undefined;
  if (matchNumber > 0) return matches[matchNumber - 1];
  return matches[Math.floor(Math.random() * matches.length)];
}

/**
 * JMeter Regular Expression Extractor (template "$1$", field to check = response body).
 * @param {string} body          response body
 * @param {string} pattern       regex source copied from the JMX (one capture group)
 * @param {number} matchNumber   JMeter "Match No."
 * @param {string} defaultValue  JMeter "Default Value"
 */
export function extractRegex(body, pattern, matchNumber, defaultValue = 'NOT_FOUND') {
  if (!body) return defaultValue;
  const re = new RegExp(pattern, 'g');
  const matches = [];
  let m;
  while ((m = re.exec(body)) !== null) {
    matches.push(m[1]); // template $1$
    if (m.index === re.lastIndex) re.lastIndex++; // avoid infinite loop on empty matches
  }
  const chosen = pick(matches, matchNumber);
  return chosen === undefined ? defaultValue : chosen;
}

/**
 * JMeter JSON Extractor.
 * @param {object} res           k6 http response
 * @param {string} path          JSONPath copied from the JMX (variables like ${eventName1} already substituted)
 * @param {number} matchNumber   JMeter "Match No." (0 = random)
 * @param {string} defaultValue  JMeter "Default Value"
 */
export function extractJson(res, path, matchNumber = 0, defaultValue = 'NotFound') {
  let data;
  try {
    data = res.json();
  } catch (e) {
    return defaultValue; // body is not JSON (e.g. 401 HTML page) -> JMeter also stores the default value
  }
  let matches;
  try {
    matches = jsonPathQuery(data, path);
  } catch (e) {
    throw new Error(`Invalid JSONPath "${path}": ${e.message}`); // programming error, surface it
  }
  const chosen = pick(matches, matchNumber);
  if (chosen === undefined || chosen === null) return defaultValue;
  return typeof chosen === 'object' ? JSON.stringify(chosen) : String(chosen); // JMeter stores everything as text
}
