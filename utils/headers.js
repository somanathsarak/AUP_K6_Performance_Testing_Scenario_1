/**
 * utils/headers.js  —  HTTP Header Manager replacements
 * =============================================================================
 * In JMeter, headers of a request = Test-Plan level "HTTP Header manager"  +  the sampler's own Header Manager
 * (sampler values win when the same header name appears in both; names are case-insensitive).
 * This file reproduces that merge.
 *
 * Used by: requests/*.js   (via utils/httpClient.js)
 */

// ---------------------------------------------------------------------------------------------------------
// TEST-PLAN level "HTTP Header manager"  (applies to EVERY request in the JMX)
// ---------------------------------------------------------------------------------------------------------
export const TEST_PLAN_HEADERS = {
  'sec-ch-ua': '"Not/A)Brand";v="8", "Chromium";v="126", "Microsoft Edge";v="126"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0',
  'fingerprint-hash': '3019b10beebba92a651d2918472b25eb92816f2ea8c49d19309a301a5035eb00',
};

// ---------------------------------------------------------------------------------------------------------
// Browser-like header sets that some samplers carry in their OWN Header Manager (copied from cURL).
// The JMX uses four different variants; each request picks the one it had in the JMX.
// ---------------------------------------------------------------------------------------------------------
/** Used by: mfa-login-verify (all groups) */
export const BROWSER_EDGE_153 = {
  'accept-language': 'en-US,en;q=0.9,en-IN;q=0.8',
  priority: 'u=1, i',
  'sec-ch-ua': '"Microsoft Edge";v="153", "Not_A Brand";v="8", "Chromium";v="153"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-site',
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36 Edg/153.0.0.0',
};

/** Used by: getJurisdctionList (WA, CA, QC) */
export const BROWSER_EDGE_126_FR = {
  'accept-language': 'en-US,en;q=0.9,en-IN;q=0.8,fr-CA;q=0.7,fr;q=0.6',
  priority: 'u=1, i',
  'sec-ch-ua': '"Not/A)Brand";v="8", "Chromium";v="126", "Microsoft Edge";v="126"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-site',
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0',
};

/** Used by: get-event-list, get-report-event-entity-list, get-All-bidding-list, get-all-event-details, get-all-auctions-other-details */
export const BROWSER_CHROME_137 = {
  'accept-language': 'en-US,en;q=0.9',
  priority: 'u=1, i',
  'sec-ch-ua': '"Google Chrome";v="137", "Chromium";v="137", "Not/A)Brand";v="24"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-site',
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
};

/** Used by: Add Bid-1 (and the disabled Add Bid-2 / Add Bid-3) */
export const BROWSER_EDGE_133 = {
  'accept-language': 'en-US,en;q=0.9,en-IN;q=0.8',
  priority: 'u=1, i',
  'sec-ch-ua': '"Not(A:Brand";v="99", "Microsoft Edge";v="133", "Chromium";v="133"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-site',
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.0.0',
};

// ---------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------
/**
 * Merge several header objects. Later objects win; the comparison is case-insensitive
 * (so 'User-Agent' from the Test Plan is replaced by 'user-agent' from a sampler).
 * `null`/`undefined` values are skipped, which lets callers conditionally omit a header.
 */
export function mergeHeaders(...sources) {
  const byLower = {}; // lower-case name -> [original name, value]
  for (const src of sources) {
    if (!src) continue;
    for (const name of Object.keys(src)) {
      const value = src[name];
      if (value === undefined || value === null) continue;
      byLower[name.toLowerCase()] = [name, String(value)];
    }
  }
  const out = {};
  for (const k of Object.keys(byLower)) out[byLower[k][0]] = byLower[k][1];
  return out;
}

/**
 * The five headers every authenticated request carries in the JMX
 * (values come from the correlated login variables stored in ctx.auth — see utils/context.js):
 *
 *   Session-Id    <- ${__P(sessionId_${Users})}
 *   Authorization <- ${__P(idToken_${Users})}        (raw idToken, no "Bearer")
 *   Access-Token  <- ${__P(accessToken_${Users})}
 *   Refresh-Token <- ${__P(refreshToken_${Users})}
 *   Language-Code <- 'en'
 */
export function authHeaders(ctx) {
  return {
    'Session-Id': ctx.auth.sessionId,
    Authorization: ctx.auth.idToken,
    'Access-Token': ctx.auth.accessToken,
    'Refresh-Token': ctx.auth.refreshToken,
    'Language-Code': 'en',
  };
}
