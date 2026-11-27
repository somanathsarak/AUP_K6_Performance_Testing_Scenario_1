/**
 * requests/monitoring.js  —  requests of the two "Monitoring page" Thread Groups (Sponsor, Market Monitor)
 * =============================================================================
 *  JMeter sampler                                   k6 function
 *  -----------------------------------------------  --------------------------------
 *  all-events            (Sponsor)               -> getAllEvents()
 *  sale-event-monitoring (Market Monitor)        -> getSaleEventMonitoring()
 *  get-submitted-bids / get-auction-monitoring-event-details /
 *  get-auction-monitoring-event-bid-details (parallel branches, both groups) -> buildMonitoringParallelBranches()
 * Both extractors store the event id in ctx.vars.saleEventId  [JMeter saleEventId].
 */
import { SERVICE, TEST_VARS } from '../config.js'; // <- config.js
import { sendRequest, prepareRequest, checkCorrelation } from '../utils/httpClient.js'; // <- utils/httpClient.js
import { extractJson } from '../utils/extractors.js'; // <- utils/extractors.js
import { buildAuthedHeaders } from './common.js'; // <- requests/common.js

/**
 * JMeter "all-events" (Sponsor) — GET {ENV}-auction/api/event/all-events?page=1&pageSize=10&sortBy=&sortOrder=&jurisdictionIds=<AR_entityID>
 * JSON extractor "saleEventId": $.data.eventResp[?(@.eventName=='<eventName1>')].saleEventId
 */
export function getAllEvents(ctx) {
  return sendRequest({
    label: 'all-events',
    method: 'GET',
    path: `${SERVICE.auction}/event/all-events`,
    query: [
      ['page', '1'],
      ['pageSize', '10'],
      ['sortBy', ''],
      ['sortOrder', ''],
      ['jurisdictionIds', ctx.vars.arEntityId],
    ],
    headers: buildAuthedHeaders(ctx, { jurisdictionCode: 'QC', entityId: ctx.vars.arEntityId }),
    onResponse: (res) => {
      ctx.vars.saleEventId = extractJson(res, `$.data.eventResp[?(@.eventName=='${TEST_VARS.eventName1}')].saleEventId`, 0, 'NotFound');
      checkCorrelation('all-events', 'saleEventId', ctx.vars.saleEventId);
    },
  });
}

/**
 * JMeter "sale-event-monitoring" (Market Monitor) — GET {ENV}-auction/api/sale-event-monitoring/<AR_entityID>
 * JSON extractor "saleEventId": $.data[?(@.saleName=='<eventName1>')].saleEventId
 */
export function getSaleEventMonitoring(ctx) {
  return sendRequest({
    label: 'sale-event-monitoring',
    method: 'GET',
    path: `${SERVICE.auction}/sale-event-monitoring/${ctx.vars.arEntityId}`,
    headers: buildAuthedHeaders(ctx, { jurisdictionCode: 'QC', entityId: ctx.vars.arEntityId }),
    onResponse: (res) => {
      ctx.vars.saleEventId = extractJson(res, `$.data[?(@.saleName=='${TEST_VARS.eventName1}')].saleEventId`, 0, 'NotFound');
      checkCorrelation('sale-event-monitoring', 'saleEventId', ctx.vars.saleEventId);
    },
  });
}

/** Headers of all three monitoring parallel samplers: Jurisdiction-Code "QC", entity-id = AR_entityID, no browser set. */
const monitoringHeaders = (ctx) => buildAuthedHeaders(ctx, { jurisdictionCode: 'QC', entityId: ctx.vars.arEntityId });

/** JMeter "get-submitted-bids" — GET {ENV}-auction/api/get-submitted-bids (14 parameters, 9 of them empty) */
function prepareGetSubmittedBids(ctx) {
  return prepareRequest({
    label: 'get-submitted-bids',
    method: 'GET',
    path: `${SERVICE.auction}/get-submitted-bids`,
    query: [
      ['eventId', ctx.vars.saleEventId],
      ['pageSize', '10'],
      ['pageNumber', '1'],
      ['sortBy', 'Bid_Time'],
      ['sortOrder', 'desc'],
      ['searchByEntityLegalName', ''],
      ['searchByARName', ''],
      ['searchByAccountNo', ''],
      ['searchByBidId', ''],
      ['searchByTransactionId', ''],
      ['filterByJurisdiction', ''],
      ['filterByBidStatus', ''],
      ['filterByTier', ''],
      ['filterByCommentId', ''],
    ],
    headers: monitoringHeaders(ctx),
  });
}

/** JMeter "get-auction-monitoring-event-details" — languageId = Language_ID from get_user_byToken */
function prepareGetAuctionMonitoringEventDetails(ctx) {
  return prepareRequest({
    label: 'get-auction-monitoring-event-details',
    method: 'GET',
    path: `${SERVICE.auction}/get-auction-monitoring-event-details`,
    query: [
      ['eventId', ctx.vars.saleEventId],
      ['jurisdictionId', ctx.vars.arEntityId],
      ['languageId', ctx.vars.userLanguageId],
    ],
    headers: monitoringHeaders(ctx),
  });
}

/** JMeter "get-auction-monitoring-event-bid-details" */
function prepareGetAuctionMonitoringEventBidDetails(ctx) {
  return prepareRequest({
    label: 'get-auction-monitoring-event-bid-details',
    method: 'GET',
    path: `${SERVICE.auction}/get-auction-monitoring-event-bid-details`,
    query: [
      ['eventId', ctx.vars.saleEventId],
      ['jurisdictionId', ctx.vars.arEntityId],
    ],
    headers: monitoringHeaders(ctx),
  });
}

/** Parallel Controller of the monitoring groups: three GET branches, Constant Timer 10 s, Runtime = ScenarioTime_Second. */
export function buildMonitoringParallelBranches(ctx) {
  const run = TEST_VARS.scenarioTimeSeconds;
  return [
    { label: 'get-submitted-bids', delaySeconds: 10, runSeconds: run, prepare: () => prepareGetSubmittedBids(ctx) },
    { label: 'get-auction-monitoring-event-details', delaySeconds: 10, runSeconds: run, prepare: () => prepareGetAuctionMonitoringEventDetails(ctx) },
    { label: 'get-auction-monitoring-event-bid-details', delaySeconds: 10, runSeconds: run, prepare: () => prepareGetAuctionMonitoringEventBidDetails(ctx) },
  ];
}
