/**
 * requests/arReports.js  —  requests of the three "AR" Thread Groups (WA, CA, QC)
 * =============================================================================
 * These groups share the same flow; only a few values differ (jurisdiction code, event name, which header carries
 * which entity id ...). Those differences are passed in by the scenario files as `opts` so that every JMX quirk is kept.
 *
 * Variables stored on ctx.vars  (JMeter variable in brackets):
 *   jurisdictionId [jurisdictionid]   entityId [entityID]        languageId [languageId]
 *   reportEventId  [eventId]          clientAuditReportId [clientAuditReportId]
 *   financialReportId [financialReportId]   clientBidsReportId [ClientBidsReportId]
 *   liveEventId    [eventid]          tierId [tierid]            vintageId [vintageID]
 *
 *  Sequential samplers                        k6 function
 *  -----------------------------------------  ------------------------------------
 *  getJurisdctionList                      -> getJurisdictionList()
 *  get_EntityToken                         -> getUserEntities()
 *  getAllLanguagesForJurisdiction          -> getAllLanguagesForJurisdiction()
 *  get-event-list                          -> getEventList()
 *  get-report-event-entity-list            -> getReportEventEntityList()   (includes its 10 s Constant Timer)
 *  Download - client Bids Audit Report     -> downloadClientBidsAuditReport()
 *  getLiveEvent                            -> getLiveEvent()
 *  get-all-event-detailsToken              -> getAllEventDetailsToken()
 *  (Upload Bids                            -> requests/upload.js)
 *
 *  Parallel Controller branches               builder
 *  -----------------------------------------  ------------------------------------
 *  get-All-bidding-list, get-all-event-details, get-all-auctions-other-details, Add Bid-1 (+ disabled Add Bid-2/3)
 *                                          -> buildArParallelBranches()
 */
import { sleep } from 'k6'; // k6 built-in: Constant Timer replacement
import { SERVICE, ORIGIN_WEB, ORIGIN_MOCK, TEST_VARS, REPORT_FILE_EVENT_NAME, INCLUDE_DISABLED_JMX_BRANCHES } from '../config.js'; // <- config.js
import { sendRequest, prepareRequest, checkCorrelation } from '../utils/httpClient.js'; // <- utils/httpClient.js
import { extractJson } from '../utils/extractors.js'; // <- utils/extractors.js
import { BROWSER_EDGE_126_FR, BROWSER_CHROME_137, BROWSER_EDGE_133 } from '../utils/headers.js'; // <- utils/headers.js
import { buildAuthedHeaders } from './common.js'; // <- requests/common.js : post-login header builder

/** JMeter Constant Timer on "get-report-event-entity-list" (10 000 ms) */
const REPORT_LIST_TIMER_SECONDS = 10;

// =============================================================================================================
// SEQUENTIAL FLOW
// =============================================================================================================

/**
 * JMeter "getJurisdctionList" — GET {ENV}-user/api/jurisdiction-list-filter
 * JSON extractor "jurisdictionid": $.data[?(@.Entity_Legal_Name=='<legalName>')].Entity_ID  (random match, default NotFound)
 * @param {string} opts.legalName  "Washington" | "California" | "Quebec" (differs per group in the JMX)
 */
export function getJurisdictionList(ctx, opts) {
  return sendRequest({
    label: 'getJurisdctionList',
    method: 'GET',
    path: `${SERVICE.user}/jurisdiction-list-filter`,
    headers: buildAuthedHeaders(ctx, { jurisdictionCode: 'WA', accept: true, browser: BROWSER_EDGE_126_FR }),
    onResponse: (res) => {
      ctx.vars.jurisdictionId = extractJson(res, `$.data[?(@.Entity_Legal_Name=='${opts.legalName}')].Entity_ID`, 0, 'NotFound');
      checkCorrelation('getJurisdctionList', 'jurisdictionid', ctx.vars.jurisdictionId);
    },
  });
}

/**
 * JMeter "get_EntityToken" — GET {ENV}-user/api/user/{userId}/entities
 * JSON extractor "entityID": the Entity_ID whose Entity_General_Account_Number equals the CSV column genAcNo.
 * (The CA/QC regex extractor "EntityId" is DISABLED in the JMX and therefore not implemented.)
 * @param {string}  opts.jurisdictionCode  WA group: "WA"; CA/QC groups: "CA"
 * @param {boolean} [opts.waStyle]         WA group only: sends Accept + Entity-Id headers and uses "$..data" (deep scan)
 */
export function getUserEntities(ctx, opts) {
  const root = opts.waStyle ? '$..data' : '$.data';
  const quote = opts.waStyle ? '"' : "'"; // JMX uses double quotes in the WA group, single quotes in CA/QC (same meaning)
  return sendRequest({
    label: 'get_EntityToken',
    method: 'GET',
    path: `${SERVICE.user}/user/${ctx.vars.userId}/entities`, // ${__P(UserId_${Users})}
    headers: buildAuthedHeaders(ctx, {
      jurisdictionCode: opts.jurisdictionCode,
      accept: opts.waStyle,
      entityId: opts.waStyle ? ctx.vars.arEntityId : undefined,
    }),
    onResponse: (res) => {
      ctx.vars.entityId = extractJson(
        res,
        `${root}[?(@.Entity_General_Account_Number == ${quote}${ctx.user.genAcNo}${quote})].Entity_ID`,
        0,
        'NotFound'
      );
      checkCorrelation('get_EntityToken', 'entityID', ctx.vars.entityId);
    },
  });
}

/**
 * JMeter "getAllLanguagesForJurisdiction" — GET {ENV}-user/api/getAllLanguagesForJurisdiction/{jurisdictionid}
 * JSON extractor "languageId": $.data[0].Language_ID
 */
export function getAllLanguagesForJurisdiction(ctx) {
  return sendRequest({
    label: 'getAllLanguagesForJurisdiction',
    method: 'GET',
    path: `${SERVICE.user}/getAllLanguagesForJurisdiction/${ctx.vars.jurisdictionId}`,
    headers: buildAuthedHeaders(ctx, { jurisdictionCode: 'CA', accept: true }),
    onResponse: (res) => {
      ctx.vars.languageId = extractJson(res, '$.data[0].Language_ID', 0, 'NotFound');
      checkCorrelation('getAllLanguagesForJurisdiction', 'languageId', ctx.vars.languageId);
    },
  });
}

/**
 * JMeter "get-event-list" — GET {ENV}-report/api/get-event-list?jurisdictionId=..&entityId=..&year=-1
 * JSON extractor "eventId": $.data[?(@.eventName == '<eventName>')].eventId
 * @param {string} opts.jurisdictionCode  WA / CA / CA
 * @param {string} opts.eventName         WA group: eventName2, CA/QC groups: eventName1
 */
export function getEventList(ctx, opts) {
  return sendRequest({
    label: 'get-event-list',
    method: 'GET',
    path: `${SERVICE.report}/get-event-list`,
    query: [
      ['jurisdictionId', ctx.vars.jurisdictionId],
      ['entityId', ctx.vars.entityId],
      ['year', '-1'],
    ],
    headers: buildAuthedHeaders(ctx, {
      jurisdictionCode: opts.jurisdictionCode,
      accept: true,
      entityId: ctx.vars.arEntityId,
      origin: ORIGIN_WEB,
      browser: BROWSER_CHROME_137,
    }),
    onResponse: (res) => {
      ctx.vars.reportEventId = extractJson(res, `$.data[?(@.eventName == '${opts.eventName}')].eventId`, 0, 'NotFound');
      checkCorrelation('get-event-list', 'eventId', ctx.vars.reportEventId);
    },
  });
}

/**
 * JMeter "get-report-event-entity-list" — GET {ENV}-report/api/get-report-event-entity-list?entityId=<AR_entityID>
 * Constant Timer 10 000 ms is attached to this sampler -> wait BEFORE sending.
 * Three JSON extractors (random match, default NotFound):
 *   clientAuditReportId  $.data.reportList[?(@.reportName == 'Client Bids Audit Report')].reportId
 *   financialReportId    $.data.reportList[?(@.reportName == 'Financial Statement')].reportId
 *   clientBidsReportId   $.data.reportList[?(@.reportName == 'Client Bids Report')].reportId
 * (The sampler also holds an HTTP Cookie Manager; k6 handles cookies automatically per VU.)
 * @param {string} opts.jurisdictionCode  WA / WA / QC
 */
export function getReportEventEntityList(ctx, opts) {
  sleep(REPORT_LIST_TIMER_SECONDS); // Constant Timer
  return sendRequest({
    label: 'get-report-event-entity-list',
    method: 'GET',
    path: `${SERVICE.report}/get-report-event-entity-list`,
    query: [['entityId', ctx.vars.arEntityId]],
    headers: buildAuthedHeaders(ctx, {
      jurisdictionCode: opts.jurisdictionCode,
      accept: true,
      entityId: ctx.vars.arEntityId,
      origin: ORIGIN_WEB,
      browser: BROWSER_CHROME_137,
    }),
    onResponse: (res) => {
      const reportId = (name) => extractJson(res, `$.data.reportList[?(@.reportName == '${name}')].reportId`, 0, 'NotFound');
      ctx.vars.clientAuditReportId = reportId('Client Bids Audit Report');
      ctx.vars.financialReportId = reportId('Financial Statement');
      ctx.vars.clientBidsReportId = reportId('Client Bids Report');
      checkCorrelation('get-report-event-entity-list', 'clientAuditReportId', ctx.vars.clientAuditReportId);
    },
  });
}

/**
 * JMeter "Download - client Bids Audit Report" — GET {ENV}-report/api/download-report?...
 * Parameters keep the JMX order; "Encode?" is ticked only for fileName and reportName (third tuple value = true).
 * Note: Authorization here is ${idToken} (thread variable) and Entity-Id is the JURISDICTION id, as in the JMX.
 * @param {string} opts.jurisdictionCode  WA / CA / QC
 * @param {string} opts.operatingName     entityOperatingname parameter ("WA" | "CA" | "QC")
 * @param {string} opts.legalName         entityLegalName parameter ("Washington" | "California" | "Quebec")
 */
export function downloadClientBidsAuditReport(ctx, opts) {
  return downloadReport(ctx, {
    label: 'Download - client Bids Audit Report',
    reportId: ctx.vars.clientAuditReportId,
    reportName: 'Client Bids Audit Report',
    eventName: REPORT_FILE_EVENT_NAME,
    isStatic: '1',
    jurisdictionCode: opts.jurisdictionCode,
    operatingName: opts.operatingName,
    legalName: opts.legalName,
  });
}

/**
 * Download one report using the shared WA/CA/QC API contract.
 * The report-only WA group uses this for all three report IDs returned by the report list.
 */
export function downloadReport(ctx, opts) {
  const fileName = `${opts.reportName} - ${opts.eventName} ${TEST_VARS.auctionEventDate} ${ctx.user.genAcNo}`;
  return sendRequest({
    label: opts.label,
    method: 'GET',
    path: `${SERVICE.report}/download-report`,
    query: [
      ['eventId', ctx.vars.reportEventId],
      ['isStatic', opts.isStatic],
      ['fileName', fileName, true],
      ['reportId', opts.reportId],
      ['reportName', opts.reportName, true],
      ['endDate', ''],
      ['languageId', ctx.vars.languageId],
      ['entityId', ctx.vars.entityId],
      ['entityOperatingname', opts.operatingName],
      ['rptEventAssId', 'null'],
      ['entityLegalName', opts.legalName],
      ['jurisdictionId', ctx.vars.jurisdictionId],
      ['startDate', ''],
      ['eventDate', TEST_VARS.auctionEventDate],
    ],
    headers: buildAuthedHeaders(ctx, {
      jurisdictionCode: opts.jurisdictionCode,
      accept: true,
      entityId: ctx.vars.jurisdictionId,
      browser: opts.browser,
    }),
    responseType: 'none', // the file content is not needed; the transfer is still measured
  });
}

/**
 * JMeter "getLiveEvent" — GET {ENV}-auction/api/getLiveEvents?entityId=<entityID>
 * JSON extractor "eventid": $.data[?(@.EventName == '<eventName>')].Sale_Event_ID   (default NotFound2)
 * @param {string} opts.eventName  WA group: eventName2, CA/QC groups: eventName1
 */
export function getLiveEvent(ctx, opts) {
  return sendRequest({
    label: 'getLiveEvent',
    method: 'GET',
    path: `${SERVICE.auction}/getLiveEvents`,
    query: [['entityId', ctx.vars.entityId]],
    headers: buildAuthedHeaders(ctx, { jurisdictionCode: 'CA', entityId: ctx.vars.arEntityId }),
    onResponse: (res) => {
      ctx.vars.liveEventId = extractJson(res, `$.data[?(@.EventName == '${opts.eventName}')].Sale_Event_ID`, 0, 'NotFound2');
      checkCorrelation('getLiveEvent', 'eventid', ctx.vars.liveEventId);
    },
  });
}

/**
 * JMeter "get-all-event-detailsToken" — GET {ENV}-auction/api/get-all-event-details?entityId=..&eventId=..
 * JSON extractors: "tierid"    $.data.saleEventTiers[*].saleAllowanceTierID   (random match; extracted but not reused)
 *                  "vintageID" $.data.saleEventVintage[0].saleEventVintageID  (used by Add Bid-1)
 * The JMX gives vintageID no default; 'NotFound' is used here so a missing value is visible.
 */
export function getAllEventDetailsToken(ctx) {
  return sendRequest({
    label: 'get-all-event-detailsToken',
    method: 'GET',
    path: `${SERVICE.auction}/get-all-event-details`,
    query: [
      ['entityId', ctx.vars.entityId],
      ['eventId', ctx.vars.liveEventId],
    ],
    headers: buildAuthedHeaders(ctx, { jurisdictionCode: 'CA', entityId: ctx.vars.arEntityId }),
    onResponse: (res) => {
      ctx.vars.tierId = extractJson(res, '$.data.saleEventTiers[*].saleAllowanceTierID', 0, 'NotFound');
      ctx.vars.vintageId = extractJson(res, '$.data.saleEventVintage[0].saleEventVintageID', 0, 'NotFound');
      checkCorrelation('get-all-event-detailsToken', 'vintageID', ctx.vars.vintageId);
    },
  });
}

// =============================================================================================================
// PARALLEL CONTROLLER BRANCHES  (bzm - Parallel Controller -> Runtime Controller -> Loop -> Timer -> sampler)
// Each builder returns a "prepared" request; utils/parallel.js calls it again on every loop.
// =============================================================================================================

/** Common header block of the parallel samplers (lower-case names, Chrome 137 browser set, Jurisdiction "CA"). */
function parallelHeaders(ctx, entityIdHeader) {
  return buildAuthedHeaders(ctx, { jurisdictionCode: 'CA', accept: true, entityId: entityIdHeader, browser: BROWSER_CHROME_137 });
}

/** JMeter "get-All-bidding-list" — GET {ENV}-auction/api/get-All-bidding-list  (timer 10 s) */
function prepareGetAllBiddingList(ctx) {
  return prepareRequest({
    label: 'get-All-bidding-list',
    method: 'GET',
    path: `${SERVICE.auction}/get-All-bidding-list`,
    query: [
      ['pageSize', '10'],
      ['pageNumber', '1'],
      ['eventId', ctx.vars.liveEventId],
      ['searchString', ''],
      ['sortBy', 'Bid_Time'],
      ['sortOrder', 'desc'],
      ['entityId', ctx.vars.entityId],
    ],
    headers: parallelHeaders(ctx, ctx.vars.arEntityId),
  });
}

/** JMeter "get-all-event-details" (parallel) — GET {ENV}-auction/api/get-all-event-details  (timer 10 s) */
function prepareGetAllEventDetails(ctx) {
  return prepareRequest({
    label: 'get-all-event-details',
    method: 'GET',
    path: `${SERVICE.auction}/get-all-event-details`,
    query: [
      ['eventId', ctx.vars.liveEventId],
      ['entityId', ctx.vars.entityId],
    ],
    headers: parallelHeaders(ctx, ctx.vars.arEntityId),
  });
}

/**
 * JMeter "get-all-auctions-other-details" — GET {ENV}-auction/api/get-all-auctions-other-details  (timer 10 s)
 * languageId: WA group uses the id from getAllLanguagesForJurisdiction, CA/QC groups use Language_ID from get_user_byToken.
 */
function prepareGetAllAuctionsOtherDetails(ctx, languageId) {
  return prepareRequest({
    label: 'get-all-auctions-other-details',
    method: 'GET',
    path: `${SERVICE.auction}/get-all-auctions-other-details`,
    query: [
      ['eventId', ctx.vars.liveEventId],
      ['entityId', ctx.vars.entityId],
      ['languageId', languageId],
    ],
    headers: parallelHeaders(ctx, ctx.vars.arEntityId),
  });
}

/**
 * JMeter "Add Bid-N" — POST {ENV}-auction/api/add-bid, raw JSON body, Jurisdiction-Code "QC", Origin mock site.
 * @param {string} entityIdHeader  WA group: ${entityID}; CA/QC groups: ${AR_entityID}  (differs in the JMX)
 */
function prepareAddBid(ctx, label, entityIdHeader) {
  const body = JSON.stringify({
    entityId: ctx.vars.entityId,
    bidPrice: '33',
    bidLot: '1',
    vintageId: ctx.vars.vintageId,
    tierId: null,
    eventId: ctx.vars.liveEventId,
  });
  return prepareRequest({
    label,
    method: 'POST',
    path: `${SERVICE.auction}/add-bid`,
    body,
    headers: buildAuthedHeaders(ctx, {
      jurisdictionCode: 'QC',
      accept: true,
      entityId: entityIdHeader,
      origin: ORIGIN_MOCK,
      contentType: 'application/json',
      browser: BROWSER_EDGE_133,
    }),
  });
}

/**
 * The Parallel Controller of the AR groups.  Delay = Constant Timer, runSeconds = Runtime Controller (ScenarioTime_Second).
 * @param {string} opts.addBidEntityIdSource  "entityID" (WA group) | "AR_entityID" (CA, QC groups)
 * @param {string} opts.otherDetailsLanguage  "languageId" (WA group) | "Language_ID" (CA, QC groups)
 */
export function buildArParallelBranches(ctx, opts) {
  const run = TEST_VARS.scenarioTimeSeconds;
  const addBidEntity = () => (opts.addBidEntityIdSource === 'entityID' ? ctx.vars.entityId : ctx.vars.arEntityId);
  const languageId = () => (opts.otherDetailsLanguage === 'languageId' ? ctx.vars.languageId : ctx.vars.userLanguageId);

  const branches = [
    { label: 'get-All-bidding-list', delaySeconds: 10, runSeconds: run, prepare: () => prepareGetAllBiddingList(ctx) },
    { label: 'get-all-event-details', delaySeconds: 10, runSeconds: run, prepare: () => prepareGetAllEventDetails(ctx) },
    { label: 'get-all-auctions-other-details', delaySeconds: 10, runSeconds: run, prepare: () => prepareGetAllAuctionsOtherDetails(ctx, languageId()) },
    { label: 'Add Bid-1', delaySeconds: 30, runSeconds: run, prepare: () => prepareAddBid(ctx, 'Add Bid-1', addBidEntity()) },
  ];

  // DISABLED in the JMX (they sit under a disabled "Simple Controller"); only added with -e INCLUDE_DISABLED_JMX_BRANCHES=true
  if (INCLUDE_DISABLED_JMX_BRANCHES) {
    branches.push({ label: 'Add Bid-2', delaySeconds: 120, runSeconds: 5100, prepare: () => prepareAddBid(ctx, 'Add Bid-2', addBidEntity()) });
    branches.push({ label: 'Add Bid-3', delaySeconds: 60, runSeconds: 1500, prepare: () => prepareAddBid(ctx, 'Add Bid-3', addBidEntity()) });
  }
  return branches;
}
