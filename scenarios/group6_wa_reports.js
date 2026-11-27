/**
 * JMeter Thread Group: "Download All AR Reports 100 users".
 * Runs the WA login and report lookups once per user, then downloads all three reports.
 */
import { TEST_VARS } from '../config.js';
import { createContext } from '../utils/context.js';
import { BROWSER_EDGE_126_FR } from '../utils/headers.js';
import { addPageViewUserActivity } from '../requests/common.js';
import { downloadReport } from '../requests/arReports.js';
import { prepareWaReportContext } from './wa_report_setup.js';

export async function runWAReports() {
  const ctx = createContext('WA_REPORTS');
  if (!ctx || !(await prepareWaReportContext(ctx, 'after-entity'))) return;

  addPageViewUserActivity(ctx, {
    label: 'Reports_add-page-view-user-activity',
    keyInfo: 'reports',
    jurisdictionCode: 'WA',
  });

  const common = {
    eventName: TEST_VARS.eventName2,
    jurisdictionCode: 'WA',
    operatingName: 'WA',
    legalName: 'Washington',
    browser: BROWSER_EDGE_126_FR,
  };

  downloadReport(ctx, {
    ...common,
    label: 'Download - client Bids Audit Report',
    reportId: ctx.vars.clientAuditReportId,
    reportName: 'Client Bids Audit Report',
    isStatic: '1',
  });
  downloadReport(ctx, {
    ...common,
    label: 'Download - Financial statement Report',
    reportId: ctx.vars.financialReportId,
    reportName: 'Financial Statement',
    isStatic: '1',
  });
  downloadReport(ctx, {
    ...common,
    label: 'Download - Client bids Report',
    reportId: ctx.vars.clientBidsReportId,
    reportName: 'Client Bids Report',
    isStatic: '0',
  });
}
