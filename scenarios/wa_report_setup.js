/**
 * Shared setup for WA report flows. The page-view sampler position differs between the
 * existing WA bidding group and the standalone report-download group.
 */
import { TEST_VARS } from '../config.js';
import { loginIntoContext } from '../requests/auth.js';
import { addPageViewUserActivity, getUserByToken } from '../requests/common.js';
import * as ar from '../requests/arReports.js';

export async function prepareWaReportContext(ctx, pageViewPosition) {
  if (!(await loginIntoContext(ctx))) return false;

  getUserByToken(ctx, { jurisdictionCode: 'WA', accept: true, extractUserLanguageId: false });

  if (pageViewPosition === 'after-user') {
    addPageViewUserActivity(ctx, {
      label: 'HomePage_add-page-view-user-activity',
      keyInfo: 'home',
      jurisdictionCode: 'QC',
    });
  }

  ar.getJurisdictionList(ctx, { legalName: 'Washington' });
  ar.getUserEntities(ctx, { jurisdictionCode: 'WA', waStyle: true });

  if (pageViewPosition === 'after-entity') {
    addPageViewUserActivity(ctx, {
      label: 'HomePage_add-page-view-user-activity',
      keyInfo: 'home',
      jurisdictionCode: 'QC',
    });
  }

  ar.getAllLanguagesForJurisdiction(ctx);
  ar.getEventList(ctx, { jurisdictionCode: 'WA', eventName: TEST_VARS.eventName2 });
  ar.getReportEventEntityList(ctx, { jurisdictionCode: 'WA' });
  return true;
}
