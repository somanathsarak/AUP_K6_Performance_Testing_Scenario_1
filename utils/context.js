/**
 * utils/context.js  —  per-iteration state ("JMeter variables")
 * =============================================================================
 * In JMeter, values extracted by Regex/JSON extractors live in thread-local variables (${idToken}) and are also
 * copied by the BeanShell PostProcessors into GLOBAL properties keyed by user ( props.put("idToken_"+Users, ...) ),
 * which the next samplers read back with ${__P(idToken_${Users})}.
 *
 * In k6 each VU executes exactly one user flow at a time, so a plain JavaScript object created at the start of the
 * iteration is enough. The BeanShell "props.put" scripts therefore need NO translation: we simply keep the values on
 * `ctx` and pass `ctx` to every request function.
 *
 *   ctx = {
 *     groupKey, group, iteration,
 *     user : { username, password, genAcNo, users, secretKey }   <- one CSV row
 *     auth : { sessionId, cognitoSession, idToken, refreshToken, accessToken }   <- filled by requests/auth.js
 *     vars : { ... }   <- values extracted by later samplers (names documented in each request function)
 *   }
 */
import exec from 'k6/execution'; // k6 built-in: scenario/iteration numbers
import { GROUPS } from '../config.js'; // <- config.js : Thread Group definitions
import { getUserRecord } from './dataLoader.js'; // <- utils/dataLoader.js : CSV row for this iteration

/**
 * Create the context for the current iteration. Returns null (and logs why) when there is no CSV row for it.
 * @param {string} groupKey WA | WA_REPORTS | CA | QC | SPONSOR | MM
 */
export function createContext(groupKey) {
  const iteration = exec.scenario.iterationInTest; // 0-based, unique across all VUs of the scenario
  const row = getUserRecord(groupKey, iteration); // CSV Data Set Config behaviour

  if (!row) {
    console.error(`[${groupKey}] iteration ${iteration}: no CSV row available (recycle disabled) - user skipped`);
    return null;
  }

  return {
    groupKey,
    group: GROUPS[groupKey],
    iteration,
    user: {
      username: row.username, // JMeter ${username}
      password: row.password, // JMeter ${password}
      genAcNo: row.genAcNo, // JMeter ${genAcNo}  (undefined for Sponsor / Market Monitor)
      users: row.Users, // JMeter ${Users}   (label of the user, e.g. "WA_User1")
      secretKey: row.SecreteKey, // JMeter ${SecreteKey}  (Base32 TOTP secret)
    },
    auth: {},
    vars: {},
  };
}
