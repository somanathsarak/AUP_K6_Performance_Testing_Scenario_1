/**
 * scenarios/group4_sponsor.js  —  JMeter Thread Group 4: "Monitoring_Page Sponsor 10 users"
 * =============================================================================
 * Workload (config.js -> GROUPS.SPONSOR): 10 users, ramp-up 90 s, loop count 1, CSV "Sponsor 10 Users MFA Secrete Keys.csv".
 * Flow: login -> user info -> home page view -> all-events (finds the sale event) -> monitoring page view -> 3 parallel pollers.
 */
import { createContext } from '../utils/context.js'; // <- utils/context.js
import { runParallelBranches } from '../utils/parallel.js'; // <- utils/parallel.js
import { loginIntoContext } from '../requests/auth.js'; // <- requests/auth.js
import { getUserByToken, addPageViewUserActivity } from '../requests/common.js'; // <- requests/common.js
import { getAllEvents, buildMonitoringParallelBranches } from '../requests/monitoring.js'; // <- requests/monitoring.js

export async function runSponsor() {
  const ctx = createContext('SPONSOR'); // CSV Data Set Config -> this user's row
  if (!ctx) return;

  // 1-2. Login + mfa-login-verify
  if (!(await loginIntoContext(ctx))) return;

  // 3. get_user_byToken (Jurisdiction-Code "QC")
  getUserByToken(ctx, { jurisdictionCode: 'QC' });

  // 4. HomePage_add-page-view-user-activity
  addPageViewUserActivity(ctx, { label: 'HomePage_add-page-view-user-activity', keyInfo: 'home', jurisdictionCode: 'QC' });

  // 5. all-events -> ctx.vars.saleEventId   (looks for eventName1)
  getAllEvents(ctx);

  // 6. Monitoring_add-page-view-user-activity (Jurisdiction-Code "QC")
  addPageViewUserActivity(ctx, {
    label: 'Monitoring_add-page-view-user-activity',
    keyInfo: 'monitoring',
    saleEventId: ctx.vars.saleEventId,
    jurisdictionCode: 'QC',
  });

  // 7. Parallel Controller: get-submitted-bids, get-auction-monitoring-event-details, get-auction-monitoring-event-bid-details
  runParallelBranches(buildMonitoringParallelBranches(ctx));
}
