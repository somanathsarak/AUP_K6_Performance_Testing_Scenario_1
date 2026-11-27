/**
 * scenarios/group2_ca.js  —  JMeter Thread Group 2: "CA ARs Downlaod Report Add_bidding_Page 100 users"
 * =============================================================================
 * Workload (config.js -> GROUPS.CA): 100 users, ramp-up 300 s, loop count 1, CSV "CA 100 Users MFA Secrete Keys.csv".
 *
 * CA-specific details (from the JMX):
 *   - jurisdiction "California", event name = eventName1, upload template "CA ... A115 ..."
 *   - get_user_byToken has Jurisdiction-Code "CA" and extracts Language_ID
 *   - get_EntityToken: Jurisdiction-Code "CA", no Accept/Entity-Id; get-event-list "CA"; get-report-event-entity-list "WA"
 *   - parallel samplers: get-all-auctions-other-details uses Language_ID; Add Bid-1 entity-id header = AR_entityID
 */
import { TEST_VARS } from '../config.js'; // <- config.js
import { createContext } from '../utils/context.js'; // <- utils/context.js
import { runParallelBranches } from '../utils/parallel.js'; // <- utils/parallel.js
import { loginIntoContext } from '../requests/auth.js'; // <- requests/auth.js
import { getUserByToken, addPageViewUserActivity } from '../requests/common.js'; // <- requests/common.js
import * as ar from '../requests/arReports.js'; // <- requests/arReports.js
import { uploadFile } from '../requests/upload.js'; // <- requests/upload.js

export async function runCA() {
  const ctx = createContext('CA'); // CSV Data Set Config -> this user's row
  if (!ctx) return;

  // 1-2. Login + mfa-login-verify
  if (!(await loginIntoContext(ctx))) return;

  // 3. get_user_byToken -> userId, arEntityId, userLanguageId
  getUserByToken(ctx, { jurisdictionCode: 'CA' });

  // 4. HomePage_add-page-view-user-activity
  addPageViewUserActivity(ctx, { label: 'HomePage_add-page-view-user-activity', keyInfo: 'home', jurisdictionCode: 'QC' });

  // 5. getJurisdctionList -> jurisdictionId
  ar.getJurisdictionList(ctx, { legalName: 'California' });

  // 6. get_EntityToken -> entityId
  ar.getUserEntities(ctx, { jurisdictionCode: 'CA' });

  // 7. getAllLanguagesForJurisdiction -> languageId
  ar.getAllLanguagesForJurisdiction(ctx);

  // 8. get-event-list -> reportEventId (CA looks for eventName1)
  ar.getEventList(ctx, { jurisdictionCode: 'CA', eventName: TEST_VARS.eventName1 });

  // 9. get-report-event-entity-list (10 s timer first)
  ar.getReportEventEntityList(ctx, { jurisdictionCode: 'WA' });

  // 10. Download - client Bids Audit Report
  ar.downloadClientBidsAuditReport(ctx, { jurisdictionCode: 'CA', operatingName: 'CA', legalName: 'California' });

  // 11. getLiveEvent -> liveEventId
  ar.getLiveEvent(ctx, { eventName: TEST_VARS.eventName1 });

  // 12. BiddingScreen_add-page-view-user-activity
  addPageViewUserActivity(ctx, {
    label: 'BiddingScreen_add-page-view-user-activity',
    keyInfo: 'biddingScreen',
    saleEventId: ctx.vars.liveEventId,
    jurisdictionCode: 'CA',
  });

  // 13. get-all-event-detailsToken -> tierId, vintageId
  ar.getAllEventDetailsToken(ctx);

  // 14. Upload Bids (template CA A115)
  uploadFile(ctx, { fileKey: 'CA', jurisdictionCode: 'CA' });

  // 15. Parallel Controller
  runParallelBranches(ar.buildArParallelBranches(ctx, { addBidEntityIdSource: 'AR_entityID', otherDetailsLanguage: 'Language_ID' }));
}
