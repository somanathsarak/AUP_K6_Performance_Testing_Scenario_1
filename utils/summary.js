/**
 * utils/summary.js  —  end-of-test reports  (replaces JMeter Summary / Aggregate Report listeners)
 * =============================================================================
 * k6 calls handleSummary(data) once at the end (it is exported from main.js). Files are written relative to the folder
 * where `k6 run` is executed, so run it from the project root. Generated files:
 *
 *   reports/summary.json       full k6 summary (every metric / threshold)
 *   reports/summary.txt        the usual k6 text summary (no colours)
 *   reports/key-metrics.json   the figures requested for the report (see buildKeyMetrics)
 *   reports/key-metrics.md     same figures as a small table, easy to paste in a test report
 *   reports/report.html        standalone HTML dashboard
 * For a per-request raw data file (JMeter .jtl equivalent) also run:  k6 run --out json=reports/results.json main.js
 */
import { textSummary } from 'https://jslib.k6.io/k6-summary/0.1.0/index.js'; // official k6 text summary helper
import { ACTIVE_GROUP_KEYS, BASE_URL, GROUPS, TEST_VARS } from '../config.js';

const v = (metric, key) => (metric && metric.values && metric.values[key] !== undefined ? metric.values[key] : null);
const round = (n, d = 2) => (n === null ? null : Math.round(n * Math.pow(10, d)) / Math.pow(10, d));

/** Collect: total requests, request rate, avg/median/p90/p95/max response time, failed %, checks, iterations, VUs. */
export function buildKeyMetrics(data) {
  const m = data.metrics;
  const dur = m.http_req_duration;
  const checksPassed = v(m.checks, 'passes') || 0;
  const checksFailed = v(m.checks, 'fails') || 0;
  return {
    testDurationSeconds: round((data.state && data.state.testRunDurationMs ? data.state.testRunDurationMs : 0) / 1000, 1),
    totalRequests: v(m.http_reqs, 'count'),
    requestRatePerSecond: round(v(m.http_reqs, 'rate')),
    responseTimeMs: {
      average: round(v(dur, 'avg')),
      median: round(v(dur, 'med')),
      p90: round(v(dur, 'p(90)')),
      p95: round(v(dur, 'p(95)')),
      max: round(v(dur, 'max')),
    },
    failedRequestsPercent: round((v(m.http_req_failed, 'rate') || 0) * 100, 3),
    checks: { passed: checksPassed, failed: checksFailed },
    iterations: v(m.iterations, 'count'),
    droppedIterations: v(m.dropped_iterations, 'count') || 0,
    vus: { current: v(m.vus, 'value'), max: v(m.vus_max, 'max') },
  };
}

function toMarkdown(k) {
  return [
    '# k6 key metrics',
    '',
    '| Metric | Value |',
    '|---|---|',
    `| Test duration (s) | ${k.testDurationSeconds} |`,
    `| Total requests | ${k.totalRequests} |`,
    `| Request rate (req/s) | ${k.requestRatePerSecond} |`,
    `| Avg response time (ms) | ${k.responseTimeMs.average} |`,
    `| Median response time (ms) | ${k.responseTimeMs.median} |`,
    `| 90th percentile (ms) | ${k.responseTimeMs.p90} |`,
    `| 95th percentile (ms) | ${k.responseTimeMs.p95} |`,
    `| Max response time (ms) | ${k.responseTimeMs.max} |`,
    `| Failed requests (%) | ${k.failedRequestsPercent} |`,
    `| Checks passed / failed | ${k.checks.passed} / ${k.checks.failed} |`,
    `| Iterations (users completed) | ${k.iterations} |`,
    `| Dropped iterations | ${k.droppedIterations} |`,
    `| Max VUs | ${k.vus.max} |`,
    '',
  ].join('\n');
}

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (char) => {
    const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return entities[char];
  });

const formatNumber = (value, digits = 2) =>
  typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—';

function collectChecks(group, checks) {
  if (!group) return;
  for (const check of group.checks || []) checks.push(check);
  for (const child of group.groups || []) collectChecks(child, checks);
}

function parseMetricTags(seriesName, metricName) {
  const prefix = `${metricName}{`;
  if (!seriesName.startsWith(prefix) || !seriesName.endsWith('}')) return {};
  return seriesName
    .slice(prefix.length, -1)
    .split(',')
    .reduce((tags, part) => {
      const separator = part.indexOf(':');
      if (separator > 0) tags[part.slice(0, separator)] = part.slice(separator + 1);
      return tags;
    }, {});
}

function taggedSeries(metrics, metricName) {
  const prefix = `${metricName}{`;
  return Object.entries(metrics)
    .filter(([name]) => name.startsWith(prefix))
    .map(([name, metric]) => ({ tags: parseMetricTags(name, metricName), values: metric.values || {} }));
}

function redactUrl(url) {
  return String(url)
    .replace(/\/\/[^/?#]*@/, '//[credentials-redacted]@')
    .replace(/([?&](?:token|key|password|secret|authorization)=)[^&]*/gi, '$1[redacted]');
}

function getReportConfiguration() {
  const envNumber = (name, fallback) => {
    const rawValue = __ENV[name];
    const value = Number(rawValue);
    return rawValue !== undefined && rawValue !== '' && Number.isFinite(value) ? value : fallback;
  };
  return {
    environment: TEST_VARS.ENV,
    baseUrl: redactUrl(BASE_URL),
    application: __ENV.APPLICATION || 'AUP',
    bucket: __ENV.K6_INFLUXDB_BUCKET || 'not configured for this run',
    scenarioTimeSeconds: TEST_VARS.scenarioTimeSeconds,
    eventName1: TEST_VARS.eventName1,
    eventName2: TEST_VARS.eventName2,
    auctionEventDate: TEST_VARS.auctionEventDate,
    thresholds: {
      p95Ms: envNumber('THRESHOLD_P95_MS', 10000),
      failedRate: envNumber('THRESHOLD_FAILED_RATE', 0.05),
      checksRate: envNumber('THRESHOLD_CHECKS_RATE', 0.95),
    },
    groups: ACTIVE_GROUP_KEYS.map((key) => ({
      key,
      name: GROUPS[key].jmxName,
      users: GROUPS[key].users,
      rampSeconds: GROUPS[key].rampSeconds,
      iterationsPerUser: GROUPS[key].loops,
    })),
  };
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex++;
  }
  return `${value.toFixed(unitIndex === 0 ? 0 : 2)} ${units[unitIndex]}`;
}

function formatCount(value) {
  return typeof value === 'number' && Number.isFinite(value) ? String(Math.round(value)) : '—';
}

function makeRequestRows(series) {
  const maxAverage = Math.max(0, ...series.map((row) => row.values.avg || 0));
  return series
    .map((row) => {
      const request = row.tags.name || 'Unknown';
      const group = row.tags.jmx_group || 'All';
      const average = row.values.avg || 0;
      const p95 = row.values['p(95)'];
      const max = row.values.max;
      const barWidth = maxAverage > 0 ? Math.max(2, (average / maxAverage) * 100) : 0;
      return `<tr data-row data-group="${escapeHtml(group)}" data-request="${escapeHtml(request)}" data-avg="${average}" data-p95="${p95 || 0}" data-max="${max || 0}">
        <td>${escapeHtml(request)}</td><td>${escapeHtml(group)}</td><td>${formatNumber(average)}</td>
        <td><div class="latency-bar"><span style="width:${barWidth.toFixed(1)}%"></span></div></td>
        <td>${formatNumber(p95)}</td><td>${formatNumber(max)}</td></tr>`;
    })
    .join('');
}

function makeStatusRows(series) {
  return series
    .map((row) => {
      const status = row.tags.status || 'unknown';
      const request = row.tags.name || 'All requests';
      const group = row.tags.jmx_group || 'All';
      const count = row.values.count || 0;
      return `<tr data-row data-status="${escapeHtml(status)}" data-group="${escapeHtml(group)}" data-request="${escapeHtml(request)}" data-count="${count}">
        <td><span class="status-code ${Number(status) >= 400 || status === '0' ? 'error-code' : 'ok-code'}">${escapeHtml(status)}</span></td>
        <td>${escapeHtml(group)}</td><td>${escapeHtml(request)}</td><td>${formatCount(count)}</td></tr>`;
    })
    .join('');
}

function makeThresholdRows(metrics) {
  const thresholds = Object.entries(metrics).flatMap(([name, metric]) =>
    Object.entries(metric.thresholds || {})
      .filter(([threshold]) => threshold !== 'max>=0' && threshold !== 'count>=0')
      .map(([threshold, result]) => ({ name, threshold, ok: result.ok }))
  );
  const rows = thresholds
    .map(
      (item) =>
        `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.threshold)}</td><td><span class="badge ${item.ok ? 'pass' : 'fail'}">${item.ok ? 'PASS' : 'FAIL'}</span></td></tr>`
    )
    .join('');
  return { rows: rows || '<tr><td colspan="3">No threshold results</td></tr>', failed: thresholds.filter((item) => !item.ok).length, total: thresholds.length };
}

function makeConfigurationRows(config) {
  const rows = [
    ['Environment', config.environment],
    ['API base URL', redactUrl(config.baseUrl)],
    ['Application tag', config.application],
    ['InfluxDB bucket', config.bucket],
    ['Scenario polling time', `${config.scenarioTimeSeconds} s`],
    ['Event name 1', config.eventName1],
    ['Event name 2', config.eventName2],
    ['Auction event date', config.auctionEventDate],
    ['P95 latency target', `<${config.thresholds.p95Ms} ms`],
    ['Failed request rate target', `<${formatNumber(config.thresholds.failedRate * 100)}%`],
    ['Check pass rate target', `>${formatNumber(config.thresholds.checksRate * 100)}%`],
  ];
  const details = rows
    .map(([label, value]) => `<div class="config-item"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`)
    .join('');
  const groups = config.groups
    .map(
      (group) =>
        `<tr><td>${escapeHtml(group.key)}</td><td>${escapeHtml(group.name)}</td><td>${group.users}</td><td>${group.rampSeconds} s</td><td>${group.iterationsPerUser}</td></tr>`
    )
    .join('');
  return { details, groups: groups || '<tr><td colspan="5">No active groups</td></tr>' };
}

/** Create a self-contained HTML report from the k6 summary object. */
export function buildHtmlReport(data, key = buildKeyMetrics(data), config = getReportConfiguration()) {
  const metrics = data.metrics || {};
  const thresholds = makeThresholdRows(metrics);
  const checks = [];
  collectChecks(data.root_group, checks);
  const failedChecks = checks.filter((check) => check.fails > 0);
  const failedCheckRows = failedChecks.length
    ? failedChecks.map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>${item.passes || 0}</td><td>${item.fails || 0}</td></tr>`).join('')
    : '<tr><td colspan="3">No failed checks</td></tr>';

  let requestSeries = taggedSeries(metrics, 'request_response_time');
  if (!requestSeries.length) {
    requestSeries = taggedSeries(metrics, 'http_req_duration').filter((row) => row.tags.name);
  }
  requestSeries = requestSeries.filter((row) => row.values.max > 0 || row.values.avg > 0);
  const allStatusSeries = taggedSeries(metrics, 'response_status_codes').filter((row) => row.values.count > 0);
  const groupStatusSeries = allStatusSeries.filter((row) => row.tags.jmx_group);
  const statusSeries = groupStatusSeries.length ? groupStatusSeries : allStatusSeries;
  const requestRows = makeRequestRows(requestSeries);
  const statusRows = makeStatusRows(statusSeries);
  const statusOptions = Array.from(new Set(statusSeries.map((row) => row.tags.status).filter(Boolean)))
    .sort()
    .map((status) => `<option value="${escapeHtml(status)}">${escapeHtml(status)}</option>`)
    .join('');
  const availableGroups = config.groups.map((group) => group.key)
    .concat(requestSeries.map((row) => row.tags.jmx_group).filter(Boolean), statusSeries.map((row) => row.tags.jmx_group).filter(Boolean));
  const groupOptions = Array.from(new Set(availableGroups))
    .map((group) => `<option value="${escapeHtml(group)}">${escapeHtml(group)}</option>`)
    .join('');
  const configuration = makeConfigurationRows(config);
  const failureRate = metrics.http_req_failed && metrics.http_req_failed.values ? metrics.http_req_failed.values.rate || 0 : 0;
  const statusFailedCount = statusSeries.reduce((count, row) => {
    const status = Number(row.tags.status);
    return status === 0 || status >= 400 ? count + (row.values.count || 0) : count;
  }, 0);
  const failedRequestCount =
    statusSeries.length > 0 ? statusFailedCount : Math.round((key.totalRequests || 0) * failureRate);
  const overallPassed = thresholds.failed === 0 && key.checks.failed === 0;
  const userValues = metrics.vus && metrics.vus.values ? metrics.vus.values : {};
  const maxUsers = userValues.max || (metrics.vus_max && metrics.vus_max.values && metrics.vus_max.values.max);
  const cards = [
    ['Minimum Users', formatCount(userValues.min)],
    ['Maximum Users', formatCount(maxUsers)],
    ['Active Users', formatCount(userValues.value)],
    ['Total Requests', formatCount(key.totalRequests)],
    ['Failed Requests', formatCount(failedRequestCount)],
    ['Success Rate', `${formatNumber((1 - failureRate) * 100)}%`],
    ['Failure Rate', `${formatNumber(failureRate * 100)}%`],
    ['Minimum Response Time', `${formatNumber(metrics.http_req_duration && metrics.http_req_duration.values && metrics.http_req_duration.values.min)} ms`],
    ['Maximum Response Time', `${formatNumber(key.responseTimeMs.max)} ms`],
    ['P95 Response Time', `${formatNumber(key.responseTimeMs.p95)} ms`],
    ['Total Received Bytes', formatBytes(metrics.data_received && metrics.data_received.values && metrics.data_received.values.count)],
    ['Total Sent Bytes', formatBytes(metrics.data_sent && metrics.data_sent.values && metrics.data_sent.values.count)],
  ];
  const cardsHtml = cards
    .map(([label, value]) => `<article class="card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></article>`)
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>k6 Performance Dashboard</title>
  <style>
    :root{color-scheme:dark;--bg:#111317;--panel:#191b20;--panel2:#202329;--ink:#d8d9da;--muted:#a3a8b2;--line:#343840;--green:#73bf69;--red:#f2495c;--blue:#5794f2}
    *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
    main{max-width:1600px;margin:0 auto;padding:20px}h1{font-size:24px;margin:0}h2{font-size:17px;margin:0 0 16px}
    .topline{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:6px 0 18px}.subtitle{color:var(--muted);font-size:12px}
    .filterbar{display:flex;flex-wrap:wrap;gap:8px;padding:10px;background:var(--panel);border:1px solid var(--line);border-radius:5px}
    .filter{display:flex;align-items:center;gap:8px;padding:4px 9px;border:1px solid var(--line);border-radius:4px;background:var(--bg);color:var(--muted);font-size:12px}
    select,input{font:inherit;color:var(--ink);background:var(--panel2);border:1px solid var(--line);border-radius:4px;padding:7px 9px}input{width:180px}
    .status{display:inline-block;padding:6px 12px;border-radius:16px;font-weight:750}.pass{color:var(--green);background:#173326}.fail{color:var(--red);background:#3a2027}
    .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:9px;margin:12px 0}
    .card,section{background:var(--panel);border:1px solid var(--line);border-radius:4px}.card{min-height:110px;padding:13px}
    .card span{display:block;color:#b9c0cc;font-size:13px}.card strong{display:block;margin-top:19px;color:var(--green);font-size:25px;font-weight:550;white-space:nowrap}
    .card:nth-child(5) strong,.card:nth-child(7) strong,.card:nth-child(9) strong{color:var(--red)}
    section{margin:10px 0;padding:16px;overflow-x:auto}.section-title{display:flex;align-items:center;justify-content:space-between;gap:10px}
    table{width:100%;border-collapse:collapse;text-align:left}th,td{padding:9px 10px;border-bottom:1px solid var(--line);vertical-align:middle}
    th{color:#b9c0cc;font-size:12px;font-weight:650;white-space:nowrap}td{font-size:13px}tr:last-child td{border-bottom:0}
    th button{color:inherit;background:none;border:0;font:inherit;cursor:pointer;padding:0}th button:hover{color:#fff}
    .badge,.status-code{display:inline-block;padding:3px 9px;border-radius:12px;font-size:11px;font-weight:750}
    .status-code.ok-code{background:#173326;color:var(--green)}.status-code.error-code{background:#3a2027;color:var(--red)}
    .latency-bar{height:6px;min-width:100px;border-radius:5px;background:#30343b;overflow:hidden}.latency-bar span{display:block;height:100%;background:var(--blue)}
    .status-chart{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin:8px 0 15px}
    .status-bar-row{display:grid;grid-template-columns:42px 1fr 48px;align-items:center;gap:9px;font-size:12px}
    .status-bar{height:10px;background:#30343b;border-radius:4px;overflow:hidden}.status-bar span{display:block;height:100%;background:var(--green)}
    .status-bar span.error{background:var(--red)}.config-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:1px;background:var(--line);border:1px solid var(--line)}
    .config-item{padding:10px;background:var(--panel)}.config-item span{display:block;color:var(--muted);font-size:11px}.config-item strong{display:block;margin-top:4px;font-size:13px;overflow-wrap:anywhere}
    .config-table{margin-top:16px}.filter-note{margin:8px 2px;color:var(--muted);font-size:11px}.empty{color:var(--muted);padding:18px;text-align:center}footer{margin:20px 2px;color:var(--muted);font-size:11px}
    @media(max-width:700px){main{padding:12px}.topline{align-items:flex-start;flex-direction:column}.card{min-height:94px}.card strong{font-size:20px;margin-top:12px}.filter{width:100%;justify-content:space-between}input{width:58vw}}
  </style>
</head>
<body>
  <main>
    <div class="topline"><div><h1>Performance Test Dashboard</h1><div class="subtitle">Generated ${escapeHtml(new Date().toISOString())}</div></div><div class="status ${overallPassed ? 'pass' : 'fail'}">${overallPassed ? 'PASS' : 'FAIL'} · ${thresholds.total - thresholds.failed}/${thresholds.total} thresholds passed</div></div>
    <div class="filterbar">
      <label class="filter">Data source <select disabled><option>k6 summary</option></select></label>
      <label class="filter">Bucket <select disabled><option>${escapeHtml(config.bucket)}</option></select></label>
      <label class="filter">Application <select disabled><option>${escapeHtml(config.application)}</option></select></label>
      <label class="filter">Group <select id="group-filter"><option value="">All</option>${groupOptions}</select></label>
      <label class="filter">Status <select id="status-filter"><option value="">All</option>${statusOptions}</select></label>
      <label class="filter">Request <input id="request-filter" type="search" placeholder="Search request"></label>
    </div>
    <p class="filter-note">Group and status filters affect the charts and tables. KPI cards show totals for the full run.</p>
    <div class="cards">${cardsHtml}</div>
    <section><div class="section-title"><h2>Errors by HTTP status code</h2><span class="subtitle">Response counts captured during this run</span></div>
      <div id="status-chart" class="status-chart"></div>
      <table id="status-table"><thead><tr><th><button data-sort="status" data-kind="text">Status</button></th><th><button data-sort="group" data-kind="text">Group</button></th><th><button data-sort="request" data-kind="text">Request</button></th><th><button data-sort="count" data-kind="number">Count</button></th></tr></thead>
      <tbody id="status-rows">${statusRows || '<tr><td class="empty" colspan="4">Status-code metrics are not available in this summary.</td></tr>'}</tbody></table></section>
    <section><div class="section-title"><h2>Response time by request (ms)</h2><span class="subtitle">Click column headings to sort</span></div>
      <table id="latency-table"><thead><tr><th><button data-sort="request" data-kind="text">Request</button></th><th><button data-sort="group" data-kind="text">Group</button></th><th><button data-sort="avg" data-kind="number">Average</button></th><th>Average latency chart</th><th><button data-sort="p95" data-kind="number">P95</button></th><th><button data-sort="max" data-kind="number">Max</button></th></tr></thead>
      <tbody id="latency-rows">${requestRows || '<tr><td class="empty" colspan="6">No request latency data</td></tr>'}</tbody></table></section>
    <section><h2>Threshold results</h2><table><thead><tr><th>Metric</th><th>Threshold</th><th>Result</th></tr></thead><tbody>${thresholds.rows}</tbody></table></section>
    <section><h2>Failed checks</h2><table><thead><tr><th>Check</th><th>Passed</th><th>Failed</th></tr></thead><tbody>${failedCheckRows}</tbody></table></section>
    <section><h2>Test configuration</h2><div class="config-grid">${configuration.details}</div>
      <div class="config-table"><table><thead><tr><th>Group</th><th>JMeter thread group</th><th>Users</th><th>Ramp-up</th><th>Iterations/user</th></tr></thead><tbody>${configuration.groups}</tbody></table></div></section>
    <footer>Generated by k6. This is a standalone end-of-test report; it does not query InfluxDB or refresh live. Detailed metrics are in summary.json.</footer>
  </main>
  <script>
    (function(){
      var groupFilter=document.getElementById('group-filter');
      var statusFilter=document.getElementById('status-filter');
      var requestFilter=document.getElementById('request-filter');
      var statusBody=document.getElementById('status-rows');
      var latencyBody=document.getElementById('latency-rows');
      var chart=document.getElementById('status-chart');
      function update(){
        var group=groupFilter.value;
        var status=statusFilter.value;
        var query=requestFilter.value.toLowerCase();
        Array.prototype.forEach.call(statusBody.querySelectorAll('tr[data-row]'),function(row){
          row.hidden=(group&&row.dataset.group!==group)||(status&&row.dataset.status!==status);
        });
        Array.prototype.forEach.call(latencyBody.querySelectorAll('tr[data-row]'),function(row){
          row.hidden=(group&&row.dataset.group!==group)||(query&&row.dataset.request.toLowerCase().indexOf(query)===-1);
        });
        drawStatusChart();
      }
      function drawStatusChart(){
        var counts={};
        Array.prototype.forEach.call(statusBody.querySelectorAll('tr[data-row]'),function(row){
          if(!row.hidden){counts[row.dataset.status]=(counts[row.dataset.status]||0)+Number(row.dataset.count);}
        });
        chart.textContent='';
        var entries=Object.keys(counts).sort();
        var max=entries.reduce(function(value,key){return Math.max(value,counts[key]);},0);
        entries.forEach(function(status){
          var row=document.createElement('div');row.className='status-bar-row';
          var label=document.createElement('span');label.textContent=status;
          var track=document.createElement('div');track.className='status-bar';
          var bar=document.createElement('span');bar.style.width=(max?Math.max(2,counts[status]/max*100):0)+'%';
          if(Number(status)>=400||status==='0')bar.className='error';
          track.appendChild(bar);
          var count=document.createElement('strong');count.textContent=String(counts[status]);
          row.appendChild(label);row.appendChild(track);row.appendChild(count);chart.appendChild(row);
        });
        if(!entries.length){var empty=document.createElement('div');empty.className='empty';empty.textContent='No status-code data';chart.appendChild(empty);}
      }
      document.querySelectorAll('th button[data-sort]').forEach(function(button){
        button.addEventListener('click',function(){
          var table=button.closest('table');
          var body=table.tBodies[0];
          var rows=Array.prototype.slice.call(body.querySelectorAll('tr[data-row]'));
          var key=button.dataset.sort;
          var numeric=button.dataset.kind==='number';
          var direction=button.dataset.direction==='asc'?-1:1;
          button.dataset.direction=direction===1?'asc':'desc';
          rows.sort(function(a,b){
            var av=a.dataset[key]||'';var bv=b.dataset[key]||'';
            return (numeric?Number(av)-Number(bv):av.localeCompare(bv))*direction;
          });
          rows.forEach(function(row){body.appendChild(row);});
        });
      });
      groupFilter.addEventListener('change',update);
      statusFilter.addEventListener('change',update);
      requestFilter.addEventListener('input',update);
      update();
    })();
  </script>
</body>
</html>`;
}

/** Exported from main.js as `handleSummary`. */
export function handleSummary(data) {
  const key = buildKeyMetrics(data);
  const prefix = __ENV.REPORT_PREFIX ? `${__ENV.REPORT_PREFIX}-` : ''; // e.g. -e REPORT_PREFIX=run42
  return {
    stdout: textSummary(data, { indent: ' ', enableColors: true }),
    [`reports/${prefix}summary.json`]: JSON.stringify(data, null, 2),
    [`reports/${prefix}summary.txt`]: textSummary(data, { indent: ' ', enableColors: false }),
    [`reports/${prefix}key-metrics.json`]: JSON.stringify(key, null, 2),
    [`reports/${prefix}key-metrics.md`]: toMarkdown(key),
    [`reports/${prefix}report.html`]: buildHtmlReport(data, key),
  };
}
