/**
 * requests/common.js  —  requests (and helpers) SHARED BY ALL 5 THREAD GROUPS
 * =============================================================================
 *   JMeter sampler                              k6 function
 *   ------------------------------------------  ------------------------------
 *   get_user_byToken                         -> getUserByToken()
 *   HomePage_/BiddingScreen_/Monitoring_
 *     add-page-view-user-activity            -> addPageViewUserActivity()
 *
 * It also holds buildAuthedHeaders(), the header builder reused by requests/arReports.js, requests/monitoring.js
 * and requests/upload.js. Variables extracted here are stored on ctx.vars (JMeter variable name in brackets):
 *   ctx.vars.userId          [UserId / userId]      ctx.vars.arEntityId     [AR_entityID]
 *   ctx.vars.userLanguageId  [Language_ID]
 */
import { SERVICE, DEFAULT_POST_CONTENT_TYPE } from '../config.js'; // <- config.js : service paths, default POST content type
import { sendRequest, checkCorrelation } from '../utils/httpClient.js'; // <- utils/httpClient.js : build/send/check
import { extractRegex, extractJson } from '../utils/extractors.js'; // <- utils/extractors.js : JMeter extractors
import { authHeaders, mergeHeaders } from '../utils/headers.js'; // <- utils/headers.js : auth header set + merge

export const ACCEPT_JSON = 'application/json, text/plain, */*';

/**
 * Header Manager shared by every post-login sampler.
 * @param {object}  ctx
 * @param {object}  [o]
 * @param {string}  [o.jurisdictionCode] "Jurisdiction-Code" (omitted when falsy; its value differs per request in the JMX)
 * @param {string}  [o.entityId]         "Entity-Id" (omitted when falsy)
 * @param {boolean} [o.accept]           add the standard JSON "Accept" header (ACCEPT_JSON below)
 * @param {string}  [o.origin]           "Origin"
 * @param {string}  [o.contentType]      "Content-Type"
 * @param {object}  [o.browser]          browser header set (utils/headers.js BROWSER_*)
 */
export function buildAuthedHeaders(ctx, o = {}) {
  return mergeHeaders(o.browser, authHeaders(ctx), {
    'Jurisdiction-Code': o.jurisdictionCode || undefined,
    'Entity-Id': o.entityId || undefined,
    Accept: o.accept ? ACCEPT_JSON : undefined,
    Origin: o.origin,
    'Content-Type': o.contentType,
  });
}

/**
 * JMeter sampler "get_user_byToken"  — GET {ENV}-user/api/get-user-by-token
 * Extracts (identical expressions in all groups):
 *   Regex  "User_ID":"([^"]+)"            match 1  -> ctx.vars.userId
 *   JSON   $.data.EntityRole[0].entityid           -> ctx.vars.arEntityId   (JMeter AR_entityID)
 *   Regex  "Language_ID":"([^"]+)"        match 1  -> ctx.vars.userLanguageId  (only CA, QC, Sponsor, MM groups)
 * @param {object} opts
 * @param {string}  opts.jurisdictionCode        value of "Jurisdiction-Code" (WA / CA / CA / QC / QC per group)
 * @param {boolean} [opts.accept]                WA group only sends an Accept header
 * @param {boolean} [opts.extractUserLanguageId] false for the WA group (it has no Language_ID extractor)
 */
export function getUserByToken(ctx, opts) {
  return sendRequest({
    label: 'get_user_byToken',
    method: 'GET',
    path: `${SERVICE.user}/get-user-by-token`,
    headers: buildAuthedHeaders(ctx, { jurisdictionCode: opts.jurisdictionCode, accept: opts.accept }),
    onResponse: (res) => {
      ctx.vars.userId = extractRegex(res.body, '"User_ID":"([^"]+)"', 1, 'NOT_FOUND');
      ctx.vars.arEntityId = extractJson(res, '$.data.EntityRole[0].entityid', 0, 'NotFound');
      if (opts.extractUserLanguageId !== false) {
        ctx.vars.userLanguageId = extractRegex(res.body, '"Language_ID":"([^"]+)"', 1, 'NOT_FOUND');
      }
      checkCorrelation('get_user_byToken', 'User_ID', ctx.vars.userId);
      checkCorrelation('get_user_byToken', 'AR_entityID', ctx.vars.arEntityId);
    },
  });
}

/**
 * JMeter samplers "HomePage_add-page-view-user-activity", "BiddingScreen_add-page-view-user-activity" and
 * "Monitoring_add-page-view-user-activity"  — POST {ENV}-user/api/add-page-view-user-activity
 * The JMX posts the JSON as an unnamed parameter WITHOUT a Content-Type header, so JMeter's default content type is used
 * (config.js DEFAULT_POST_CONTENT_TYPE).
 * @param {object} opts
 * @param {string}  opts.label            JMeter sampler name
 * @param {string}  opts.keyInfo          "home" | "biddingScreen" | "monitoring"
 * @param {string}  [opts.saleEventId]    adds "saleEventId" to the body (bidding / monitoring pages)
 * @param {string}  [opts.jurisdictionCode] header value; null => header not sent (Market Monitor, Monitoring page)
 */
export function addPageViewUserActivity(ctx, opts) {
  const body = JSON.stringify(opts.saleEventId === undefined ? { keyInfo: opts.keyInfo } : { keyInfo: opts.keyInfo, saleEventId: opts.saleEventId });
  return sendRequest({
    label: opts.label,
    method: 'POST',
    path: `${SERVICE.user}/add-page-view-user-activity`,
    body,
    headers: buildAuthedHeaders(ctx, {
      jurisdictionCode: opts.jurisdictionCode,
      entityId: ctx.vars.arEntityId, // entity-id = ${__P(AR_entityID_${Users})}
      contentType: DEFAULT_POST_CONTENT_TYPE,
    }),
  });
}
