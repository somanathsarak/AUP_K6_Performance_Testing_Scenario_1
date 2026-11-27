/**
 * scenarios/group1_wa.js  —  JMeter Thread Group 1: "WA ARs Downlaod Report Add_bidding_Page WA 100 users"
 * =============================================================================
 * Workload (config.js -> GROUPS.WA): 100 users, ramp-up 300 s, loop count 1, CSV "WA 100 Users MFA Secrete Keys.csv".
 * One call of runWA() == one JMeter thread executing the Thread Group once.
 *
 * WA-specific details (differences from CA / QC are on purpose, they come from the JMX):
 *   - jurisdiction "Washington", event name = eventName2, upload template "...A194..."
 *   - get_user_byToken sends Accept and has NO Language_ID extractor
 *   - get_EntityToken sends Accept + Entity-Id and scans "$..data"
 *   - parallel samplers: get-all-auctions-other-details uses languageId; Add Bid-1 entity-id header = entityID
 */
import { TEST_VARS } from '../config.js'; // <- config.js : event names, scenario time
import { createContext } from '../utils/context.js'; // <- utils/context.js : CSV row + per-iteration state
import { runParallelBranches } from '../utils/parallel.js'; // <- utils/parallel.js : bzm Parallel Controller emulation
import { loginIntoContext } from '../requests/auth.js'; // <- requests/auth.js : Login + TOTP + mfa-login-verify
import { getUserByToken, addPageViewUserActivity } from '../requests/common.js'; // <- requests/common.js : shared requests
import * as ar from '../requests/arReports.js'; // <- requests/arReports.js : report / auction requests of the AR groups
import { uploadFile } from '../requests/upload.js'; // <- requests/upload.js : multipart bid upload

export async function runWA() {
  const ctx = createContext('WA'); // CSV Data Set Config -> this user's row
  if (!ctx) return;

  // 1-2. "Login" + "mfa-login-verify" (TOTP generated and AES-encrypted at this moment)
  if (!(await loginIntoContext(ctx))) return;

  // 3. "get_user_byToken"  -> ctx.vars.userId, ctx.vars.arEntityId
  getUserByToken(ctx, { jurisdictionCode: 'WA', accept: true, extractUserLanguageId: false });

  // 4. "HomePage_add-page-view-user-activity"
  addPageViewUserActivity(ctx, { label: 'HomePage_add-page-view-user-activity', keyInfo: 'home', jurisdictionCode: 'QC' });

  // 5. "getJurisdctionList"  -> ctx.vars.jurisdictionId
  ar.getJurisdictionList(ctx, { legalName: 'Washington' });

  // 6. "get_EntityToken"  -> ctx.vars.entityId
  ar.getUserEntities(ctx, { jurisdictionCode: 'WA', waStyle: true });

  // 7. "getAllLanguagesForJurisdiction"  -> ctx.vars.languageId
  ar.getAllLanguagesForJurisdiction(ctx);

  // 8. "get-event-list"  -> ctx.vars.reportEventId   (WA looks for eventName2)
  ar.getEventList(ctx, { jurisdictionCode: 'WA', eventName: TEST_VARS.eventName2 });

  // 9. "get-report-event-entity-list" (10 s timer first)  -> report ids
  ar.getReportEventEntityList(ctx, { jurisdictionCode: 'WA' });

  // 10. "Download - client Bids Audit Report"
  ar.downloadClientBidsAuditReport(ctx, { jurisdictionCode: 'WA', operatingName: 'WA', legalName: 'Washington' });

  // 11. "getLiveEvent"  -> ctx.vars.liveEventId
  ar.getLiveEvent(ctx, { eventName: TEST_VARS.eventName2 });

  // 12. "BiddingScreen_add-page-view-user-activity"
  addPageViewUserActivity(ctx, {
    label: 'BiddingScreen_add-page-view-user-activity',
    keyInfo: 'biddingScreen',
    saleEventId: ctx.vars.liveEventId,
    jurisdictionCode: 'CA',
  });

  // 13. "get-all-event-detailsToken"  -> ctx.vars.tierId, ctx.vars.vintageId
  ar.getAllEventDetailsToken(ctx);

  // 14. "Upload Bids"  (multipart, template A194)
  uploadFile(ctx, { fileKey: 'WA', jurisdictionCode: 'WA' });

  // 15. "bzm - Parallel Controller": 4 branches for ScenarioTime_Second (1800 s)
  runParallelBranches(ar.buildArParallelBranches(ctx, { addBidEntityIdSource: 'entityID', otherDetailsLanguage: 'languageId' }));
}
