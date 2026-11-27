/**
 * scenarios/group3_qc.js  —  JMeter Thread Group 3: "QC ARs Downlaod Report Add_bidding_Page 100 users"
 * =============================================================================
 * Workload (config.js -> GROUPS.QC): 100 users, ramp-up 300 s, loop count 1, CSV "QC 100 Users MFA Secrete Keys.csv".
 *
 * QC-specific details (from the JMX) — same as CA except:
 *   - jurisdiction "Quebec", upload template "QC ... A115 ..."
 *   - ORDER: getAllLanguagesForJurisdiction runs BEFORE get_EntityToken (swapped compared with WA / CA)
 *   - get-report-event-entity-list Jurisdiction-Code "QC"
 */
import { TEST_VARS } from '../config.js'; // <- config.js
import { createContext } from '../utils/context.js'; // <- utils/context.js
import { runParallelBranches } from '../utils/parallel.js'; // <- utils/parallel.js
import { loginIntoContext } from '../requests/auth.js'; // <- requests/auth.js
import { getUserByToken, addPageViewUserActivity } from '../requests/common.js'; // <- requests/common.js
import * as ar from '../requests/arReports.js'; // <- requests/arReports.js
import { uploadFile } from '../requests/upload.js'; // <- requests/upload.js

export async function runQC() {
  const ctx = createContext('QC'); // CSV Data Set Config -> this user's row
  if (!ctx) return;

  // 1-2. Login + mfa-login-verify
  if (!(await loginIntoContext(ctx))) return;

  // 3. get_user_byToken
  getUserByToken(ctx, { jurisdictionCode: 'CA' });

  // 4. HomePage_add-page-view-user-activity
  addPageViewUserActivity(ctx, { label: 'HomePage_add-page-view-user-activity', keyInfo: 'home', jurisdictionCode: 'QC' });

  // 5. getJurisdctionList -> jurisdictionId
  ar.getJurisdictionList(ctx, { legalName: 'Quebec' });

  // 6. getAllLanguagesForJurisdiction -> languageId   (QC order: languages first ...)
  ar.getAllLanguagesForJurisdiction(ctx);

  // 7. get_EntityToken -> entityId                    (... then entities)
  ar.getUserEntities(ctx, { jurisdictionCode: 'CA' });

  // 8. get-event-list -> reportEventId
  ar.getEventList(ctx, { jurisdictionCode: 'CA', eventName: TEST_VARS.eventName1 });

  // 9. get-report-event-entity-list (10 s timer first), Jurisdiction-Code "QC"
  ar.getReportEventEntityList(ctx, { jurisdictionCode: 'QC' });

  // 10. Download - client Bids Audit Report
  ar.downloadClientBidsAuditReport(ctx, { jurisdictionCode: 'QC', operatingName: 'QC', legalName: 'Quebec' });

  // 11. getLiveEvent
  ar.getLiveEvent(ctx, { eventName: TEST_VARS.eventName1 });

  // 12. BiddingScreen_add-page-view-user-activity
  addPageViewUserActivity(ctx, {
    label: 'BiddingScreen_add-page-view-user-activity',
    keyInfo: 'biddingScreen',
    saleEventId: ctx.vars.liveEventId,
    jurisdictionCode: 'CA',
  });

  // 13. get-all-event-detailsToken
  ar.getAllEventDetailsToken(ctx);

  // 14. Upload Bids (template QC A115)
  uploadFile(ctx, { fileKey: 'QC', jurisdictionCode: 'QC' });

  // 15. Parallel Controller
  runParallelBranches(ar.buildArParallelBranches(ctx, { addBidEntityIdSource: 'AR_entityID', otherDetailsLanguage: 'Language_ID' }));
}
