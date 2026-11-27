/**
 * requests/auth.js  —  LOGIN + MFA (TOTP)   (JMeter samplers "Login" and "mfa-login-verify")
 * =============================================================================
 * The login sequence is IDENTICAL in all 5 Thread Groups of the JMX, so it is implemented once here.
 *
 * Authentication workflow (from the JMX + its two Groovy scripts):
 *
 *   read username, password, secretKey (CSV row)
 *        |
 *   [Groovy #1]  session   = 16 random bytes as hex           -> header "Session-Id" of the Login request
 *                enpassphrase   = AES-256-CBC(password,  IV = session)  (hex)
 *                isExistingUser = AES-256-CBC("false",   IV = session)  (hex)
 *        |
 *   POST /{ENV}-user/api/login                       (JMeter sampler "Login")
 *        |  extract  sessionId, cognitoSession       (Regex extractors)
 *        v
 *   [Groovy #2]  totp          = TOTP(secretKey)  6 digits, HMAC-SHA1, 30 s
 *                encryptedTotp = AES-256-CBC(totp, IV = sessionId)      (hex)
 *        |
 *   POST /{ENV}-user/api/mfa-login-verify            (JMeter sampler "mfa-login-verify")
 *        |  extract  idToken, refreshToken, accessToken (Regex extractors)
 *        v
 *   return the authentication data (stored by the scenario in ctx.auth)
 *
 * The BeanShell post-processors of both samplers only copy values into JMeter properties
 * (props.put("idToken_"+Users, ...)); in k6 the values simply live in ctx.auth (see utils/context.js).
 */
import { check } from 'k6'; // k6 built-in (Response-Assertion replacement)
import { SERVICE, ORIGIN_WEB, VERBOSE, CONTINUE_ON_LOGIN_FAILURE } from '../config.js'; // <- config.js : service paths, origin header
import { sendRequest } from '../utils/httpClient.js'; // <- utils/httpClient.js : builds + sends the request, status check
import { extractRegex, isMissing } from '../utils/extractors.js'; // <- utils/extractors.js : JMeter regex extractor
import { BROWSER_EDGE_153 } from '../utils/headers.js'; // <- utils/headers.js : browser header set of mfa-login-verify
import { randomHex, encryptAesCbcHex, generateTOTP, encryptTOTP } from '../utils/crypto.js'; // <- utils/crypto.js : Groovy ports

// Header value of the "fingerprint-hash" of mfa-login-verify (overrides the Test-Plan level value)
const MFA_FINGERPRINT_HASH = '92e9d5e9dff8277b9d9936641534f6373f3289f202363c62b1b5d50a786db6f0';

/**
 * Perform the complete login: Login  ->  TOTP generation + encryption  ->  mfa-login-verify.
 *
 * @param {string} userName   CSV column "username"
 * @param {string} password   CSV column "password"
 * @param {string} secretKey  CSV column "SecreteKey" (Base32 TOTP secret)
 * @returns {Promise<{ok: boolean, sessionId?: string, cognitoSession?: string, idToken?: string,
 *                    refreshToken?: string, accessToken?: string, failedStep?: string}>}
 *          On success `ok` is true and the tokens are filled. Credentials/OTPs are never logged.
 */
export async function login(userName, password, secretKey) {
  // ---------------------------------------------------------------------------------------------------
  // STEP A — "Login" sampler: build the encrypted payload  (Groovy JSR223 PreProcessor #1)
  // ---------------------------------------------------------------------------------------------------
  const session = randomHex(16); // vars.put("session", sessionId)   16 random bytes -> 32 hex chars
  const encryptedPassword = await encryptAesCbcHex(password, session); // vars "enpassphrase"
  const encryptedIsExistingUser = await encryptAesCbcHex('false', session); // vars "isExistingUser"

  // JMeter raw body:  {"username":"${username}","password":"${enpassphrase}","captchaResponse":null,"isExistingUser":"${isExistingUser}"}
  const loginBody = JSON.stringify({
    username: userName,
    password: encryptedPassword,
    captchaResponse: null,
    isExistingUser: encryptedIsExistingUser,
  });

  let sessionId = 'NOT_FOUND';
  let cognitoSession = 'NOT_FOUND';

  sendRequest({
    label: 'Login',
    method: 'POST',
    path: `${SERVICE.user}/login`, // JMX path: ${ENV}-user/api/login
    body: loginBody,
    headers: {
      // sampler "HTTP Header manager"
      'Jurisdiction-Code': 'WA', // the JMX sends "WA" for every Thread Group at login
      'Session-Id': session, // ${session}  (random value created above)
      'Content-Type': 'application/json',
      'Language-Code': 'en',
    },
    onResponse: (res) => {
      // Regex extractor "SessionId":      "sessionId":"([^"]+)"       match 0, default NOT_FOUND
      sessionId = extractRegex(res.body, '"sessionId":"([^"]+)"', 0, 'NOT_FOUND');
      // Regex extractor "cognitoSession": "cognitoSession":"([^"]+)"  match 0, default NOT_FOUND
      cognitoSession = extractRegex(res.body, '"cognitoSession":"([^"]+)"', 0, 'NOT_FOUND');
    },
  });

  // Validation (added; the JMX has no assertions) — never print the values themselves
  const loginOk = check(
    { sessionId, cognitoSession },
    {
      'Login: sessionId extracted': (v) => !isMissing(v.sessionId),
      'Login: cognitoSession extracted': (v) => !isMissing(v.cognitoSession),
    },
    { name: 'Login' }
  );
  if (!loginOk) return { ok: false, failedStep: 'Login (sessionId/cognitoSession missing in response)' };

  // ---------------------------------------------------------------------------------------------------
  // STEP B — "mfa-login-verify" sampler: TOTP  (Groovy JSR223 PreProcessor #2)
  //          Generated NOW (execution time) so the 30 s window is always current.
  // ---------------------------------------------------------------------------------------------------
  let encryptedTotpCode;
  try {
    const totp = generateTOTP(secretKey); // 6 digit TOTP from the Base32 secret           (utils/crypto.js)
    encryptedTotpCode = await encryptTOTP(totp, sessionId); // AES-256-CBC, IV = sessionId (utils/crypto.js)
  } catch (e) {
    // e.message never contains the secret/OTP (see utils/crypto.js)
    return { ok: false, failedStep: `TOTP generation/encryption failed: ${e.message}` };
  }

  // JMeter raw body: {"username":"${username}","cognitoSession":"${__P(cognitoSession_${Users})}","totpCode":"${encryptedTotpCode}","sessionId":"${__P(sessionId_${Users})}"}
  const mfaBody = JSON.stringify({
    username: userName,
    cognitoSession: cognitoSession,
    totpCode: encryptedTotpCode,
    sessionId: sessionId,
  });

  let idToken = 'NOT_FOUND';
  let refreshToken = 'NOT_FOUND';
  let accessToken = 'NOT_FOUND';

  sendRequest({
    label: 'mfa-login-verify',
    method: 'POST',
    // JMX hard-codes api.qa-wci-auction.org/qa-user/...; it is derived from ENV here (identical while ENV=qa)
    path: `${SERVICE.user}/mfa-login-verify`,
    body: mfaBody,
    headers: {
      // sampler "HTTP HeaderManager" (copied from a browser cURL)
      ...BROWSER_EDGE_153, // accept-language, priority, sec-ch-ua*, sec-fetch-*, user-agent
      accept: 'application/json, text/plain, */*',
      'content-type': 'application/json',
      'fingerprint-hash': MFA_FINGERPRINT_HASH,
      'jurisdiction-code': 'CA', // value copied from the cURL, same in all Thread Groups
      'language-code': 'en',
      origin: ORIGIN_WEB,
      'session-id': sessionId, // ${__P(sessionId_${Users})}  (the one returned by Login, NOT the random one)
    },
    onResponse: (res) => {
      // Regex extractors (match 0, default NOT_FOUND) — tokens are nested objects in the JSON response
      idToken = extractRegex(res.body, '"idToken":\\s*\\{\\s*"jwtToken":\\s*"(.*?)"', 0, 'NOT_FOUND');
      refreshToken = extractRegex(res.body, '"refreshToken":\\s*\\{\\s*"token":\\s*"(.*?)"', 0, 'NOT_FOUND');
      accessToken = extractRegex(res.body, '"accessToken":\\s*\\{\\s*"jwtToken":\\s*"(.*?)"', 0, 'NOT_FOUND');
    },
  });

  const mfaOk = check(
    { idToken, refreshToken, accessToken },
    {
      'mfa-login-verify: idToken extracted': (v) => !isMissing(v.idToken),
      'mfa-login-verify: refreshToken extracted': (v) => !isMissing(v.refreshToken),
      'mfa-login-verify: accessToken extracted': (v) => !isMissing(v.accessToken),
    },
    { name: 'mfa-login-verify' }
  );
  if (!mfaOk) return { ok: false, failedStep: 'mfa-login-verify (tokens missing - wrong TOTP/IV/clock skew?)' };

  if (VERBOSE) console.log(`[auth] login OK for ${userName}`); // username only, no secrets

  return { ok: true, sessionId, cognitoSession, idToken, refreshToken, accessToken };
}

/**
 * Convenience wrapper used by every scenario: runs login() for the CSV user stored in ctx and saves the result in ctx.auth.
 * @returns {Promise<boolean>} true => continue with the flow; false => abort this user's iteration
 *          (JMeter would carry on with 'NOT_FOUND' tokens; set -e CONTINUE_ON_LOGIN_FAILURE=true to mimic that)
 */
export async function loginIntoContext(ctx) {
  const result = await login(ctx.user.username, ctx.user.password, ctx.user.secretKey);
  ctx.auth = {
    sessionId: result.sessionId || 'NOT_FOUND',
    cognitoSession: result.cognitoSession || 'NOT_FOUND',
    idToken: result.idToken || 'NOT_FOUND',
    refreshToken: result.refreshToken || 'NOT_FOUND',
    accessToken: result.accessToken || 'NOT_FOUND',
  };
  if (result.ok) return true;
  // Do NOT log credentials/OTP/tokens: only the user label (CSV column "Users") and the failed step
  console.error(`[${ctx.groupKey}] login failed for ${ctx.user.users}: ${result.failedStep}`);
  return CONTINUE_ON_LOGIN_FAILURE;
}
