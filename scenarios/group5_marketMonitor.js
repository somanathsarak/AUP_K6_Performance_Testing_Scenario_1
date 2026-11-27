/**
 * scenarios/group5_marketMonitor.js  —  JMeter Thread Group 5: "Monitoring_Page Market Monitor 10 users"
 * =============================================================================
 * Workload (config.js -> GROUPS.MM): 10 users, ramp-up 90 s, loop count 1, CSV "Market Monitor 10 Users MFA Secrete Keys.csv".
 * Same as the Sponsor group except:
 *   - the sale event is found with "sale-event-monitoring" instead of "all-events"
 *   - the "Monitoring_add-page-view-user-activity" call sends NO Jurisdiction-Code header
 */
import { createContext } from '../utils/context.js'; // <- utils/context.js
import { runParallelBranches } from '../utils/parallel.js'; // <- utils/parallel.js
import { loginIntoContext } from '../requests/auth.js'; // <- requests/auth.js
import { getUserByToken, addPageViewUserActivity } from '../requests/common.js'; // <- requests/common.js
import { getSaleEventMonitoring, buildMonitoringParallelBranches } from '../requests/monitoring.js'; // <- requests/monitoring.js

export async function runMarketMonitor() {
  const ctx = createContext('MM'); // CSV Data Set Config -> this user's row
  if (!ctx) return;

  // 1-2. Login + mfa-login-verify
  if (!(await loginIntoContext(ctx))) return;

  // 3. get_user_byToken (Jurisdiction-Code "QC")
  getUserByToken(ctx, { jurisdictionCode: 'QC' });

  // 4. HomePage_add-page-view-user-activity
  addPageViewUserActivity(ctx, { label: 'HomePage_add-page-view-user-activity', keyInfo: 'home', jurisdictionCode: 'QC' });

  // 5. sale-event-monitoring -> ctx.vars.saleEventId   (looks for eventName1)
  getSaleEventMonitoring(ctx);

  // 6. Monitoring_add-page-view-user-activity (no Jurisdiction-Code header in the JMX for this group)
  addPageViewUserActivity(ctx, {
    label: 'Monitoring_add-page-view-user-activity',
    keyInfo: 'monitoring',
    saleEventId: ctx.vars.saleEventId,
    jurisdictionCode: null,
  });

  // 7. Parallel Controller (same three pollers as Sponsor)
  runParallelBranches(buildMonitoringParallelBranches(ctx));
}
