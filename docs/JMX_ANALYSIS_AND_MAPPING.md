# JMX analysis and JMeter → k6 mapping

Source: `reference/Scenario-1_200_100_20_users_30_min.jmx` (Test Plan "AUP Scenario 1"). Generated from the parsed XML; every
enabled element that affects execution is listed. **The JMX has 5 Thread Groups (the note assumed 3).**

## 1. Thread Groups

| # | Thread Group name | Threads | Ramp-up | Loops | Duration / scheduler | CSV (Recycle) | k6 scenario (config.js) |
|---|---|---|---|---|---|---|---|
| 1 | WA ARs Downlaod Report Add_bidding_Page WA 100 users | 100 | 300 s | 1 | none (delayedStart = true) | WA 100 Users MFA Secrete Keys.csv (**false**) | `group1_WA` |
| 2 | CA ARs Downlaod Report Add_bidding_Page 100 users | 100 | 300 s | 1 | none | CA 100 Users MFA Secrete Keys.csv (true) | `group2_CA` |
| 3 | QC ARs Downlaod Report Add_bidding_Page 100 users | 100 | 300 s | 1 | none | QC 100 Users MFA Secrete Keys.csv (true) | `group3_QC` |
| 4 | Monitoring_Page Sponsor 10 users | 10 | 90 s | 1 | none | Sponsor 10 Users MFA Secrete Keys.csv (true) | `group4_Sponsor` |
| 5 | Monitoring_Page Market Monitor 10 users | 10 | 90 s | 1 | none | Market Monitor 10 Users MFA Secrete Keys.csv (true) | `group5_MarketMonitor` |

All five start together. "30 minutes" comes from `${ScenarioTime_Second}` = 1800 s used by every *Runtime Controller* inside the
*Parallel Controller*, **not** from a Thread Group scheduler. Total: 320 virtual users, each executing its flow once.
All CSV configs: UTF-8, `,` delimiter, ignoreFirstLine, quotedData=false, stopThread=false, shareMode=All threads.
Variable names — AR groups: `username,password,genAcNo,Users,SecreteKey`; monitoring groups: `username,password,Users,SecreteKey`.

The separately supplied JMX `Download All WA AUP Scenario 3.jmx` adds a WA-only "Download All AR Reports 100 users"
thread group (100 users, 60 s ramp-up, one loop). Select its k6 equivalent with `-e GROUPS=WA`; it reuses WA
authentication/report lookup and downloads the Client Bids Audit Report, Financial Statement, and Client Bids Report.
The existing WA reports-and-bidding group remains available through `-e RUN_GROUPS=WA`.

**Workload model in k6** — `constant-arrival-rate`, rate 1 per (ramp ÷ users) s (3 s / 9 s), `duration = (users−1)·period + period/2`
(exactly *users* iterations), `preAllocatedVUs = maxVUs = users`, `gracefulStop = ScenarioTime + 300 s`. Reason: a JMeter group with
loops = 1 starts one thread every ramp/users seconds and each thread runs once; `ramping-vus` would loop (extra logins) and
`per-vu-iterations` cannot stagger. Iteration *i* uses CSV row *i* (Sharing mode "All threads").

## 2. Test-plan level elements

| JMeter element | Original configuration | k6 implementation |
|---|---|---|
| User Defined Variables (enabled) | ENV=qa, eventName1=A115_Perfomance_Testing_Jmeter23Nov_1, eventName2=A194_Perfomance_Testing_Jmeter23Nov_1, ScenarioTime_Second=1800, AuctionEventDate=11-23-2026 | `TEST_VARS` in config.js (env-overridable) |
| User Defined Variables (disabled) | ENV=wat … | ignored (disabled) |
| HTTP Header manager | sec-ch-ua*, User-Agent (Edge 126), fingerprint-hash | `TEST_PLAN_HEADERS`, merged into every request (utils/headers.js) |
| HTTP Request Defaults | connect timeout 20 000 ms, response timeout 90 000 ms, HttpClient4, concurrentDwn | `HTTP_TIMEOUT='90s'`; connect timeout not configurable per request in k6 |
| HTTP Cookie Manager (per group / on one sampler) | clearEachIteration | automatic per-VU cookie jar (one iteration per VU) |
| HTTP Cache Manager, DNS Cache Manager, HTTP Authorization Manager (empty) | — | no k6 equivalent / nothing configured |
| View Results Tree, Summary Report, Aggregate Report, Results Table | write `results.jtl` | `handleSummary` → `reports/*` (+ optional `--out json`) |
| Backend Listener (InfluxDB v2) | http://localhost:8086 bucket `jmeter` | not supported by core k6; see README "Not translated" |

## 3. Element-type mapping

| JMeter component | Original configuration | k6 implementation |
|---|---|---|
| Thread Group ×5 | see §1 | 5 scenarios in `options.scenarios`, all in parallel |
| CSV Data Set Config ×5 | see §1 | `SharedArray` + Papa Parse (`utils/dataLoader.js`), BOM stripped, rows validated |
| JSR223 PreProcessor "Login" (Groovy) | random 16-byte session; AES-256-CBC of password and "false" | `randomHex()`, `encryptAesCbcHex()` (WebCrypto) |
| JSR223 PreProcessor "mfa-login-verify" (Groovy) | Base32 → TOTP (HMAC-SHA1, 30 s, 6 digits) → AES-256-CBC with IV = sessionId | `generateTOTP()`, `encryptTOTP()` (`utils/crypto.js`) |
| Regex Extractor ×36 (2 disabled) | sessionId, cognitoSession, idToken, refreshToken, accessToken, UserId/userId, Language_ID | `extractRegex()` (native RegExp) |
| JSON Extractor ×(37 elements) | see per-request tables | `extractJson()` + `utils/jsonPath.js` |
| BeanShell PostProcessor ×37 | `props.put("<var>_"+Users, …)` | not needed: values live on the per-iteration `ctx` object |
| Constant Timer ×27 | 10 000 ms (x1 sequential, parallel pollers) / 30 000 ms (Add Bid) | `sleep()` / `delaySeconds` in `utils/parallel.js` |
| bzm - Parallel Controller + Runtime Controller + Loop Controller | 3–4 concurrent loops for `${ScenarioTime_Second}` s | `runParallelBranches()` scheduler + `http.batch()` |
| Response Assertions | **none in the JMX** | `check()` on HTTP status for every request, plus "value extracted" checks (additions) |
| File Upload (Upload Bids) | multipart, param `bidTemplate`, xlsx | `http.file()` with pre-loaded bytes (`utils/dataLoader.js`, `requests/upload.js`) |
| Transaction Controllers | **none** | — |
| Retry Post-Processor (plugin) ×28 | all **disabled** | not translated |
| HTTP Header Managers ×79 | per sampler | `buildAuthedHeaders()` + browser header sets |


## 4.1 WA (Thread Group 1) — `scenarios/group1_wa.js`

Sequential flow (in JMX order), then the Parallel Controller.

| # | JMeter sampler | Method | Path (`{ENV}` = qa) | Timer | Extractors | k6 function (`requests/`) |
|---|---|---|---|---|---|---|
| 1 | Login | POST | `/{ENV}-user/api/login` | — | Regex `sessionId` ← `"sessionId":"([^"]+)"`<br>Regex `cognitoSession` ← `"cognitoSession":"([^"]+)"` | auth.js › login() |
| 2 | mfa-login-verify | POST | `/qa-user/api/mfa-login-verify` | — | Regex `idToken` ← `"idToken":\s*\{\s*"jwtToken":\s*"(.*?)"`<br>Regex `refreshToken` ← `"refreshToken":\s*\{\s*"token":\s*"(.*?)"`<br>Regex `accessToken` ← `"accessToken":\s*\{\s*"jwtToken":\s*"(.*?)"` | auth.js › login() |
| 3 | get_user_byToken | GET | `/{ENV}-user/api/get-user-by-token` | — | Regex `UserId` ← `"User_ID":"([^"]+)"`<br>JSON `AR_entityID` ← `$.data.EntityRole[0].entityid` | common.js › getUserByToken() |
| 4 | HomePage_add-page-view-user-activity | POST | `/{ENV}-user/api/add-page-view-user-activity` | — | — | common.js › addPageViewUserActivity() |
| 5 | getJurisdctionList | GET | `/{ENV}-user/api/jurisdiction-list-filter` | — | JSON `jurisdictionid` ← `$.data[?(@.Entity_Legal_Name=='Washington')].Entity_ID` | arReports.js › getJurisdictionList() |
| 6 | get_EntityToken | GET | `/{ENV}-user/api/user/{userId}/entities` | — | JSON `entityID` ← `$..data[?(@.Entity_General_Account_Number == "${genAcNo}")].Entity_ID` | arReports.js › getUserEntities() |
| 7 | getAllLanguagesForJurisdiction | GET | `/{ENV}-user/api/getAllLanguagesForJurisdiction/{jurisdictionid}` | — | JSON `languageId` ← `$.data[0].Language_ID` | arReports.js › getAllLanguagesForJurisdiction() |
| 8 | get-event-list | GET | `/{ENV}-report/api/get-event-list` | — | JSON `eventId` ← `$.data[?(@.eventName == '${eventName2}')].eventId` | arReports.js › getEventList() |
| 9 | get-report-event-entity-list | GET | `/{ENV}-report/api/get-report-event-entity-list` | 10 s before | JSON `clientAuditReportId` ← `$.data.reportList[?(@.reportName == 'Client Bids Audit Report')].reportId`<br>JSON `financialReportId` ← `$.data.reportList[?(@.reportName == 'Financial Statement')].reportId`<br>JSON `ClientBidsReportId` ← `$.data.reportList[?(@.reportName == 'Client Bids Report')].reportId` | arReports.js › getReportEventEntityList() |
| 10 | Download - client Bids Audit Report | GET | `/{ENV}-report/api/download-report` | — | — | arReports.js › downloadClientBidsAuditReport() |
| 11 | getLiveEvent | GET | `/{ENV}-auction/api/getLiveEvents` | — | JSON `eventid` ← `$.data[?(@.EventName == '${eventName2}')].Sale_Event_ID` | arReports.js › getLiveEvent() |
| 12 | BiddingScreen_add-page-view-user-activity | POST | `/{ENV}-user/api/add-page-view-user-activity` | — | — | common.js › addPageViewUserActivity() |
| 13 | get-all-event-detailsToken | GET | `/{ENV}-auction/api/get-all-event-details` | — | JSON `tierid` ← `$.data.saleEventTiers[*].saleAllowanceTierID`<br>JSON `vintageID` ← `$.data.saleEventVintage[0].saleEventVintageID` | arReports.js › getAllEventDetailsToken() |
| 14 | Upload Bids | POST | `/{ENV}-auction/api/upload-bid` | — | — | upload.js › uploadFile() + multipart `bidTemplate` |

Parallel Controller (each branch: Runtime Controller = ScenarioTime_Second → loop forever → Constant Timer → sampler):

| Branch | Method | Path | Timer | Runtime | Status |
|---|---|---|---|---|---|
| get-All-bidding-list | GET | `/{ENV}-auction/api/get-All-bidding-list` | 10 s | ScenarioTime_Second (1800 s) | enabled |
| get-all-event-details | GET | `/{ENV}-auction/api/get-all-event-details` | 10 s | ScenarioTime_Second (1800 s) | enabled |
| get-all-auctions-other-details | GET | `/{ENV}-auction/api/get-all-auctions-other-details` | 10 s | ScenarioTime_Second (1800 s) | enabled |
| Add Bid-1 | POST | `/{ENV}-auction/api/add-bid` | 30 s | ScenarioTime_Second (1800 s) | enabled |
| Simple Controller (contains Add Bid-2 [120 s timer, 5100 s] and Add Bid-3 [60 s timer, 1500 s]) | POST | /{ENV}-auction/api/add-bid | — | — | **disabled in the JMX** — opt-in with `INCLUDE_DISABLED_JMX_BRANCHES=true` |

## 4.2 CA (Thread Group 2) — `scenarios/group2_ca.js`

Sequential flow (in JMX order), then the Parallel Controller.

| # | JMeter sampler | Method | Path (`{ENV}` = qa) | Timer | Extractors | k6 function (`requests/`) |
|---|---|---|---|---|---|---|
| 1 | Login | POST | `/{ENV}-user/api/login` | — | Regex `sessionId` ← `"sessionId":"([^"]+)"`<br>Regex `cognitoSession` ← `"cognitoSession":"([^"]+)"` | auth.js › login() |
| 2 | mfa-login-verify | POST | `/qa-user/api/mfa-login-verify` | — | Regex `idToken` ← `"idToken":\s*\{\s*"jwtToken":\s*"(.*?)"`<br>Regex `refreshToken` ← `"refreshToken":\s*\{\s*"token":\s*"(.*?)"`<br>Regex `accessToken` ← `"accessToken":\s*\{\s*"jwtToken":\s*"(.*?)"` | auth.js › login() |
| 3 | get_user_byToken | GET | `/{ENV}-user/api/get-user-by-token` | — | Regex `userId` ← `"User_ID":"([^"]+)"`<br>JSON `AR_entityID` ← `$.data.EntityRole[0].entityid`<br>Regex `Language_ID` ← `"Language_ID":"([^"]+)"` | common.js › getUserByToken() |
| 4 | HomePage_add-page-view-user-activity | POST | `/{ENV}-user/api/add-page-view-user-activity` | — | — | common.js › addPageViewUserActivity() |
| 5 | getJurisdctionList | GET | `/{ENV}-user/api/jurisdiction-list-filter` | — | JSON `jurisdictionid` ← `$.data[?(@.Entity_Legal_Name=='California')].Entity_ID` | arReports.js › getJurisdictionList() |
| 6 | get_EntityToken | GET | `/{ENV}-user/api/user/{userId}/entities` | — | JSON `entityID` ← `$.data[?(@.Entity_General_Account_Number == '${genAcNo}')].Entity_ID` | arReports.js › getUserEntities() |
| 7 | getAllLanguagesForJurisdiction | GET | `/{ENV}-user/api/getAllLanguagesForJurisdiction/{jurisdictionid}` | — | JSON `languageId` ← `$.data[0].Language_ID` | arReports.js › getAllLanguagesForJurisdiction() |
| 8 | get-event-list | GET | `/{ENV}-report/api/get-event-list` | — | JSON `eventId` ← `$.data[?(@.eventName == '${eventName1}')].eventId` | arReports.js › getEventList() |
| 9 | get-report-event-entity-list | GET | `/{ENV}-report/api/get-report-event-entity-list` | 10 s before | JSON `clientAuditReportId` ← `$.data.reportList[?(@.reportName == 'Client Bids Audit Report')].reportId`<br>JSON `financialReportId` ← `$.data.reportList[?(@.reportName == 'Financial Statement')].reportId`<br>JSON `ClientBidsReportId` ← `$.data.reportList[?(@.reportName == 'Client Bids Report')].reportId` | arReports.js › getReportEventEntityList() |
| 10 | Download - client Bids Audit Report | GET | `/{ENV}-report/api/download-report` | — | — | arReports.js › downloadClientBidsAuditReport() |
| 11 | getLiveEvent | GET | `/{ENV}-auction/api/getLiveEvents` | — | JSON `eventid` ← `$.data[?(@.EventName == '${eventName1}')].Sale_Event_ID` | arReports.js › getLiveEvent() |
| 12 | BiddingScreen_add-page-view-user-activity | POST | `/{ENV}-user/api/add-page-view-user-activity` | — | — | common.js › addPageViewUserActivity() |
| 13 | get-all-event-detailsToken | GET | `/{ENV}-auction/api/get-all-event-details` | — | JSON `tierid` ← `$.data.saleEventTiers[*].saleAllowanceTierID`<br>JSON `vintageID` ← `$.data.saleEventVintage[0].saleEventVintageID` | arReports.js › getAllEventDetailsToken() |
| 14 | Upload Bids | POST | `/{ENV}-auction/api/upload-bid` | — | — | upload.js › uploadFile() + multipart `bidTemplate` |

Parallel Controller (each branch: Runtime Controller = ScenarioTime_Second → loop forever → Constant Timer → sampler):

| Branch | Method | Path | Timer | Runtime | Status |
|---|---|---|---|---|---|
| get-All-bidding-list | GET | `/{ENV}-auction/api/get-All-bidding-list` | 10 s | ScenarioTime_Second (1800 s) | enabled |
| get-all-event-details | GET | `/{ENV}-auction/api/get-all-event-details` | 10 s | ScenarioTime_Second (1800 s) | enabled |
| get-all-auctions-other-details | GET | `/{ENV}-auction/api/get-all-auctions-other-details` | 10 s | ScenarioTime_Second (1800 s) | enabled |
| Add Bid-1 | POST | `/{ENV}-auction/api/add-bid` | 30 s | ScenarioTime_Second (1800 s) | enabled |
| Simple Controller (contains Add Bid-2 [120 s timer, 5100 s] and Add Bid-3 [60 s timer, 1500 s]) | POST | /{ENV}-auction/api/add-bid | — | — | **disabled in the JMX** — opt-in with `INCLUDE_DISABLED_JMX_BRANCHES=true` |

## 4.3 QC (Thread Group 3) — `scenarios/group3_qc.js`

Sequential flow (in JMX order), then the Parallel Controller.

| # | JMeter sampler | Method | Path (`{ENV}` = qa) | Timer | Extractors | k6 function (`requests/`) |
|---|---|---|---|---|---|---|
| 1 | Login | POST | `/{ENV}-user/api/login` | — | Regex `sessionId` ← `"sessionId":"([^"]+)"`<br>Regex `cognitoSession` ← `"cognitoSession":"([^"]+)"` | auth.js › login() |
| 2 | mfa-login-verify | POST | `/qa-user/api/mfa-login-verify` | — | Regex `idToken` ← `"idToken":\s*\{\s*"jwtToken":\s*"(.*?)"`<br>Regex `refreshToken` ← `"refreshToken":\s*\{\s*"token":\s*"(.*?)"`<br>Regex `accessToken` ← `"accessToken":\s*\{\s*"jwtToken":\s*"(.*?)"` | auth.js › login() |
| 3 | get_user_byToken | GET | `/{ENV}-user/api/get-user-by-token` | — | Regex `userId` ← `"User_ID":"([^"]+)"`<br>JSON `AR_entityID` ← `$.data.EntityRole[0].entityid`<br>Regex `Language_ID` ← `"Language_ID":"([^"]+)"` | common.js › getUserByToken() |
| 4 | HomePage_add-page-view-user-activity | POST | `/{ENV}-user/api/add-page-view-user-activity` | — | — | common.js › addPageViewUserActivity() |
| 5 | getJurisdctionList | GET | `/{ENV}-user/api/jurisdiction-list-filter` | — | JSON `jurisdictionid` ← `$.data[?(@.Entity_Legal_Name=='Quebec')].Entity_ID` | arReports.js › getJurisdictionList() |
| 6 | getAllLanguagesForJurisdiction | GET | `/{ENV}-user/api/getAllLanguagesForJurisdiction/{jurisdictionid}` | — | JSON `languageId` ← `$.data[0].Language_ID` | arReports.js › getAllLanguagesForJurisdiction() |
| 7 | get_EntityToken | GET | `/{ENV}-user/api/user/{userId}/entities` | — | JSON `entityID` ← `$.data[?(@.Entity_General_Account_Number == '${genAcNo}')].Entity_ID` | arReports.js › getUserEntities() |
| 8 | get-event-list | GET | `/{ENV}-report/api/get-event-list` | — | JSON `eventId` ← `$.data[?(@.eventName == '${eventName1}')].eventId` | arReports.js › getEventList() |
| 9 | get-report-event-entity-list | GET | `/{ENV}-report/api/get-report-event-entity-list` | 10 s before | JSON `clientAuditReportId` ← `$.data.reportList[?(@.reportName == 'Client Bids Audit Report')].reportId`<br>JSON `financialReportId` ← `$.data.reportList[?(@.reportName == 'Financial Statement')].reportId`<br>JSON `ClientBidsReportId` ← `$.data.reportList[?(@.reportName == 'Client Bids Report')].reportId` | arReports.js › getReportEventEntityList() |
| 10 | Download - client Bids Audit Report | GET | `/{ENV}-report/api/download-report` | — | — | arReports.js › downloadClientBidsAuditReport() |
| 11 | getLiveEvent | GET | `/{ENV}-auction/api/getLiveEvents` | — | JSON `eventid` ← `$.data[?(@.EventName == '${eventName1}')].Sale_Event_ID` | arReports.js › getLiveEvent() |
| 12 | BiddingScreen_add-page-view-user-activity | POST | `/{ENV}-user/api/add-page-view-user-activity` | — | — | common.js › addPageViewUserActivity() |
| 13 | get-all-event-detailsToken | GET | `/{ENV}-auction/api/get-all-event-details` | — | JSON `tierid` ← `$.data.saleEventTiers[*].saleAllowanceTierID`<br>JSON `vintageID` ← `$.data.saleEventVintage[0].saleEventVintageID` | arReports.js › getAllEventDetailsToken() |
| 14 | Upload Bids | POST | `/{ENV}-auction/api/upload-bid` | — | — | upload.js › uploadFile() + multipart `bidTemplate` |

Parallel Controller (each branch: Runtime Controller = ScenarioTime_Second → loop forever → Constant Timer → sampler):

| Branch | Method | Path | Timer | Runtime | Status |
|---|---|---|---|---|---|
| get-All-bidding-list | GET | `/{ENV}-auction/api/get-All-bidding-list` | 10 s | ScenarioTime_Second (1800 s) | enabled |
| get-all-event-details | GET | `/{ENV}-auction/api/get-all-event-details` | 10 s | ScenarioTime_Second (1800 s) | enabled |
| get-all-auctions-other-details | GET | `/{ENV}-auction/api/get-all-auctions-other-details` | 10 s | ScenarioTime_Second (1800 s) | enabled |
| Add Bid-1 | POST | `/{ENV}-auction/api/add-bid` | 30 s | ScenarioTime_Second (1800 s) | enabled |
| Simple Controller (contains Add Bid-2 [120 s timer, 5100 s] and Add Bid-3 [60 s timer, 1500 s]) | POST | /{ENV}-auction/api/add-bid | — | — | **disabled in the JMX** — opt-in with `INCLUDE_DISABLED_JMX_BRANCHES=true` |

## 4.4 Sponsor (Thread Group 4) — `scenarios/group4_sponsor.js`

Sequential flow (in JMX order), then the Parallel Controller.

| # | JMeter sampler | Method | Path (`{ENV}` = qa) | Timer | Extractors | k6 function (`requests/`) |
|---|---|---|---|---|---|---|
| 1 | Login | POST | `/{ENV}-user/api/login` | — | Regex `sessionId` ← `"sessionId":"([^"]+)"`<br>Regex `cognitoSession` ← `"cognitoSession":"([^"]+)"` | auth.js › login() |
| 2 | mfa-login-verify | POST | `/qa-user/api/mfa-login-verify` | — | Regex `idToken` ← `"idToken":\s*\{\s*"jwtToken":\s*"(.*?)"`<br>Regex `refreshToken` ← `"refreshToken":\s*\{\s*"token":\s*"(.*?)"`<br>Regex `accessToken` ← `"accessToken":\s*\{\s*"jwtToken":\s*"(.*?)"` | auth.js › login() |
| 3 | get_user_byToken | GET | `/{ENV}-user/api/get-user-by-token` | — | Regex `userId` ← `"User_ID":"([^"]+)"`<br>JSON `AR_entityID` ← `$.data.EntityRole[0].entityid`<br>Regex `Language_ID` ← `"Language_ID":"([^"]+)"` | common.js › getUserByToken() |
| 4 | HomePage_add-page-view-user-activity | POST | `/{ENV}-user/api/add-page-view-user-activity` | — | — | common.js › addPageViewUserActivity() |
| 5 | all-events | GET | `/{ENV}-auction/api/event/all-events` | — | JSON `saleEventId` ← `$.data.eventResp[?(@.eventName=='${eventName1}')].saleEventId` | monitoring.js › getAllEvents() |
| 6 | Monitoring_add-page-view-user-activity | POST | `/{ENV}-user/api/add-page-view-user-activity` | — | — | common.js › addPageViewUserActivity() |

Parallel Controller (each branch: Runtime Controller = ScenarioTime_Second → loop forever → Constant Timer → sampler):

| Branch | Method | Path | Timer | Runtime | Status |
|---|---|---|---|---|---|
| get-submitted-bids | GET | `/{ENV}-auction/api/get-submitted-bids` | 10 s | ScenarioTime_Second (1800 s) | enabled |
| get-auction-monitoring-event-details | GET | `/{ENV}-auction/api/get-auction-monitoring-event-details` | 10 s | ScenarioTime_Second (1800 s) | enabled |
| get-auction-monitoring-event-bid-details | GET | `/{ENV}-auction/api/get-auction-monitoring-event-bid-details` | 10 s | ScenarioTime_Second (1800 s) | enabled |

## 4.5 Market Monitor (Thread Group 5) — `scenarios/group5_marketMonitor.js`

Sequential flow (in JMX order), then the Parallel Controller.

| # | JMeter sampler | Method | Path (`{ENV}` = qa) | Timer | Extractors | k6 function (`requests/`) |
|---|---|---|---|---|---|---|
| 1 | Login | POST | `/{ENV}-user/api/login` | — | Regex `sessionId` ← `"sessionId":"([^"]+)"`<br>Regex `cognitoSession` ← `"cognitoSession":"([^"]+)"` | auth.js › login() |
| 2 | mfa-login-verify | POST | `/qa-user/api/mfa-login-verify` | — | Regex `idToken` ← `"idToken":\s*\{\s*"jwtToken":\s*"(.*?)"`<br>Regex `refreshToken` ← `"refreshToken":\s*\{\s*"token":\s*"(.*?)"`<br>Regex `accessToken` ← `"accessToken":\s*\{\s*"jwtToken":\s*"(.*?)"` | auth.js › login() |
| 3 | get_user_byToken | GET | `/{ENV}-user/api/get-user-by-token` | — | Regex `userId` ← `"User_ID":"([^"]+)"`<br>JSON `AR_entityID` ← `$.data.EntityRole[0].entityid`<br>Regex `Language_ID` ← `"Language_ID":"([^"]+)"` | common.js › getUserByToken() |
| 4 | HomePage_add-page-view-user-activity | POST | `/{ENV}-user/api/add-page-view-user-activity` | — | — | common.js › addPageViewUserActivity() |
| 5 | sale-event-monitoring | GET | `/{ENV}-auction/api/sale-event-monitoring/{AR_entityID}` | — | JSON `saleEventId` ← `$.data[?(@.saleName=='${eventName1}')].saleEventId` | monitoring.js › getSaleEventMonitoring() |
| 6 | Monitoring_add-page-view-user-activity | POST | `/{ENV}-user/api/add-page-view-user-activity` | — | — | common.js › addPageViewUserActivity() |

Parallel Controller (each branch: Runtime Controller = ScenarioTime_Second → loop forever → Constant Timer → sampler):

| Branch | Method | Path | Timer | Runtime | Status |
|---|---|---|---|---|---|
| get-submitted-bids | GET | `/{ENV}-auction/api/get-submitted-bids` | 10 s | ScenarioTime_Second (1800 s) | enabled |
| get-auction-monitoring-event-details | GET | `/{ENV}-auction/api/get-auction-monitoring-event-details` | 10 s | ScenarioTime_Second (1800 s) | enabled |
| get-auction-monitoring-event-bid-details | GET | `/{ENV}-auction/api/get-auction-monitoring-event-bid-details` | 10 s | ScenarioTime_Second (1800 s) | enabled |

## 5. Per-group differences preserved on purpose

| Item | WA | CA | QC | Sponsor | Market Monitor |
|---|---|---|---|---|---|
| `get_user_byToken` Jurisdiction-Code | WA (+Accept) | CA | CA | QC | QC |
| Language_ID regex in get_user_byToken | no | yes | yes | yes | yes |
| Step order 6–7 | EntityToken, Languages | EntityToken, Languages | **Languages, EntityToken** | — | — |
| `get_EntityToken` | `$..data`, Accept + Entity-Id, code WA | `$.data`, code CA | `$.data`, code CA | — | — |
| `get-event-list` code / event name | WA / eventName2 | CA / eventName1 | CA / eventName1 | — | — |
| `get-report-event-entity-list` code | WA | WA | QC | — | — |
| `getLiveEvent` event name | eventName2 | eventName1 | eventName1 | — | — |
| `Add Bid-1` entity-id header | entityID | AR_entityID | AR_entityID | — | — |
| `get-all-auctions-other-details` languageId | languageId (languages API) | Language_ID (user API) | Language_ID | — | — |
| Monitoring page-view Jurisdiction-Code | — | — | — | QC | *(header not sent)* |
| Upload template | …A194… | CA …A115… | QC …A115… | — | — |

## 6. JMX defects / quirks that were preserved (not silently "fixed")

* Report download `fileName` contains `${eventName}`, a variable that is **never defined**; JMeter sends the literal text. Kept (override `REPORT_FILE_EVENT_NAME`).
* `mfa-login-verify` hard-codes `api.qa-wci-auction.org/qa-user/…` while all other samplers use `${ENV}`; the k6 code derives it from `ENV` (identical when ENV=qa).
* Every Login sends `Jurisdiction-Code: WA`, every mfa-login-verify `jurisdiction-code: CA` (copied from cURL) regardless of group.
* Several `Jurisdiction-Code` header values look inconsistent (e.g. HomePage = QC for every group, Add Bid = QC). Kept as in the JMX.
* Header values and JSONPath expressions with trailing spaces are trimmed (HTTP and JSONPath ignore them).
* CSV data: WA has 48, CA 39 and QC 56 **unique accounts** among their 100 rows (rows repeat the same username/secret).
