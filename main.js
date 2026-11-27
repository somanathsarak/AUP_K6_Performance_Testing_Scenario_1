/**
 * main.js  —  k6 ENTRY POINT   (run with:  k6 run main.js)
 * =============================================================================
 * k6 needs three things from the entry file:
 *   1. `options`            -> selected workload model, built in config.js (scenarios + thresholds ...)
 *   2. one exported function per scenario; the name must equal the `exec` value set in config.js (GROUPS[..].scenario)
 *   3. optionally `handleSummary` -> writes the reports (utils/summary.js)
 *
 *   config.js scenario / exec name   function (file)                             JMeter Thread Group
 *   ------------------------------   ----------------------------------------   ------------------------------------------
 *   group1_WA                        runWA            (scenarios/group1_wa.js)    WA ARs Downlaod Report Add_bidding_Page WA 100 users
 *   group2_CA                        runCA            (scenarios/group2_ca.js)    CA ARs Downlaod Report Add_bidding_Page 100 users
 *   group3_QC                        runQC            (scenarios/group3_qc.js)    QC ARs Downlaod Report Add_bidding_Page 100 users
 *   group4_Sponsor                   runSponsor       (scenarios/group4_sponsor.js)  Monitoring_Page Sponsor 10 users
 *   group5_MarketMonitor             runMarketMonitor (scenarios/group5_marketMonitor.js)  Monitoring_Page Market Monitor 10 users
 *   group6_WAReports                 runWAReports     (scenarios/group6_wa_reports.js) Download All AR Reports 100 users
 *
 * Only the selected groups get a scenario in `options`, so the other exports are simply unused.
 */
import { options } from './config.js'; // <- config.js : scenarios + thresholds
import { runWA } from './scenarios/group1_wa.js';
import { runCA } from './scenarios/group2_ca.js';
import { runQC } from './scenarios/group3_qc.js';
import { runSponsor } from './scenarios/group4_sponsor.js';
import { runMarketMonitor } from './scenarios/group5_marketMonitor.js';
import { runWAReports } from './scenarios/group6_wa_reports.js';
import { handleSummary } from './utils/summary.js'; // <- utils/summary.js : reports/ output

export { options, handleSummary };

// Scenario entry points: exported names MUST match the `exec` values in config.js
export { runWA as group1_WA };
export { runCA as group2_CA };
export { runQC as group3_QC };
export { runSponsor as group4_Sponsor };
export { runMarketMonitor as group5_MarketMonitor };
export { runWAReports as group6_WAReports };
