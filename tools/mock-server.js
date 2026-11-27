#!/usr/bin/env node
/**
 * tools/mock-server.js  —  tiny stand-in for the WCI auction API (Node.js >= 18, no dependencies)
 * =============================================================================
 * PURPOSE: smoke-test the k6 scripts WITHOUT touching the real environment.
 *   node tools/mock-server.js            (listens on http://localhost:8080)
 *   k6 run -e BASE_URL=http://localhost:8080 -e SMOKE=true main.js
 *
 * It answers every endpoint used by the JMX with JSON shaped like the extractors expect, and it VERIFIES the login:
 *   - decrypts the AES-256-CBC password with Node's native crypto (IV = Session-Id header) and compares it with the CSV
 *   - decrypts "totpCode" (IV = sessionId) and compares it with an independent TOTP implementation (+/- 1 time step)
 *   - rejects any later request whose tokens do not belong to a logged-in user (HTTP 401)
 * Every request is appended (method, path, query, headers, body size) to the JSONL file set in MOCK_LOG (optional).
 * THE RESPONSE FIELDS ARE ASSUMPTIONS derived from the JMX extractor expressions, not captured from the real API.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 8080);
const ENVN = process.env.ENV || 'qa';
const AES_KEY = process.env.AES_KEY || 'f1b82fa36f5a28c67aded60c86073d20';
const DATA = path.join(__dirname, '..', 'data');
const EVENT_1 = process.env.EVENT_NAME_1 || 'A115_Perfomance_Testing_Jmeter24Nov_1';
const EVENT_2 = process.env.EVENT_NAME_2 || 'A194_Perfomance_Testing_Jmeter24Nov_1';

// ---- users from the CSV files ------------------------------------------------------------------------------
const users = {}; // username -> {password, genAcNo, secret}
for (const f of fs.readdirSync(DATA).filter((n) => n.endsWith('_MFA_Secrete_Keys.csv'))) {
  const lines = fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const head = lines.shift().split(',');
  for (const l of lines) {
    const c = l.split(',');
    const r = Object.fromEntries(head.map((h, i) => [h.trim(), (c[i] || '').trim()]));
    users[r.username] = { password: r.password, genAcNo: r.genAcNo || '', secret: r.SecreteKey };
  }
}

// ---- independent crypto helpers (Node) --------------------------------------------------------------------
function b32(s) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of s.replace(/=+$/, '').toUpperCase()) bits += A.indexOf(ch).toString(2).padStart(5, '0');
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
function totp(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', b32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}
const aesDecrypt = (hex, ivHex) => {
  const d = crypto.createDecipheriv('aes-256-cbc', Buffer.from(AES_KEY, 'utf8'), Buffer.from(ivHex, 'hex'));
  return Buffer.concat([d.update(Buffer.from(hex, 'hex')), d.final()]).toString('utf8');
};

// ---- state -------------------------------------------------------------------------------------------------
const pending = {}; // username -> {sessionId}
const tokens = {}; // idToken -> username
const stats = { requests: 0, byLabel: {}, loginOk: 0, loginBad: 0, mfaOk: 0, mfaBad: 0, unauthorized: 0 };
const logFile = process.env.MOCK_LOG;
if (logFile) fs.writeFileSync(logFile, '');

const json = (res, obj, code = 200) => {
  const b = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(b);
};

http
  .createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const url = new URL(req.url, 'http://x');
      const m = url.pathname.match(new RegExp(`^/${ENVN}-(user|auction|report)/api/(.+)$`));
      stats.requests++;
      if (url.pathname === '/__stats') return json(res, stats);
      if (!m) return json(res, { error: 'unknown path' }, 404);
      const [, svc, ep] = m;
      const label = `${svc}/${ep.replace(/\/[0-9a-zA-Z-]{6,}.*$/, '/:id')}`;
      stats.byLabel[label] = (stats.byLabel[label] || 0) + 1;
      const h = req.headers;
      if (logFile) {
        fs.appendFileSync(
          logFile,
          JSON.stringify({ method: req.method, path: url.pathname, query: url.search.slice(1), headers: h, body: raw.length < 2000 ? raw.toString('utf8') : `<${raw.length} bytes>` }) + '\n'
        );
      }

      // ---- login ----
      if (ep === 'login') {
        try {
          const b = JSON.parse(raw.toString());
          const u = users[b.username];
          const ok = u && aesDecrypt(b.password, h['session-id']) === u.password && aesDecrypt(b.isExistingUser, h['session-id']) === 'false' && b.captchaResponse === null;
          if (!ok) { stats.loginBad++; return json(res, { error: 'bad credentials' }, 401); }
          const sessionId = crypto.randomBytes(16).toString('hex');
          pending[b.username] = { sessionId };
          stats.loginOk++;
          return json(res, { sessionId, cognitoSession: 'cog-' + crypto.randomBytes(8).toString('hex') });
        } catch (e) { stats.loginBad++; return json(res, { error: 'bad request' }, 400); }
      }
      if (ep === 'mfa-login-verify') {
        try {
          const b = JSON.parse(raw.toString());
          const u = users[b.username];
          const p = pending[b.username];
          const step = Math.floor(Date.now() / 30000);
          const code = aesDecrypt(b.totpCode, b.sessionId);
          const ok = u && p && p.sessionId === b.sessionId && h['session-id'] === b.sessionId && [step - 1, step, step + 1].some((s) => totp(u.secret, s) === code);
          if (!ok) { stats.mfaBad++; return json(res, { error: 'bad otp' }, 401); }
          const id = 'id.' + crypto.randomBytes(12).toString('hex');
          tokens[id] = { username: b.username, access: 'ac.' + id, refresh: 'rf.' + id, sessionId: b.sessionId };
          stats.mfaOk++;
          // note the spaces after the colons: the JMX regexes use \s* there
          res.writeHead(200, { 'content-type': 'application/json' });
          return res.end(`{"idToken": {"jwtToken": "${id}"}, "refreshToken": {"token": "rf.${id}"}, "accessToken": {"jwtToken": "ac.${id}"}}`);
        } catch (e) { stats.mfaBad++; return json(res, { error: 'bad request' }, 400); }
      }

      // ---- everything else needs valid tokens ----
      const t = tokens[h['authorization']];
      if (!t || h['access-token'] !== t.access || h['refresh-token'] !== t.refresh || h['session-id'] !== t.sessionId) {
        stats.unauthorized++;
        return json(res, { error: 'unauthorized' }, 401);
      }
      const u = users[t.username];
      const idNum = Buffer.from(t.username).reduce((a, c) => a + c, 0);

      if (ep === 'get-user-by-token') return json(res, { data: { User_ID: 'uid-' + idNum, Language_ID: 'LANG-USER', EntityRole: [{ entityid: 'AR-' + idNum }] } });
      if (ep === 'add-page-view-user-activity') return json(res, { success: true });
      if (ep === 'jurisdiction-list-filter') return json(res, { data: [{ Entity_Legal_Name: 'Washington', Entity_ID: 'J-WA' }, { Entity_Legal_Name: 'California', Entity_ID: 'J-CA' }, { Entity_Legal_Name: 'Quebec', Entity_ID: 'J-QC' }] });
      if (/^user\/[^/]+\/entities$/.test(ep)) return json(res, { data: [{ Entity_General_Account_Number: 'OTHER-0000', Entity_ID: 'ENT-OTHER' }, { Entity_General_Account_Number: u.genAcNo, Entity_ID: 'ENT-' + u.genAcNo }] });
      if (/^getAllLanguagesForJurisdiction\//.test(ep)) return json(res, { data: [{ Language_ID: 'LANG-JURIS' }] });
      if (ep === 'get-event-list') return json(res, { data: [{ eventName: EVENT_1, eventId: 'EV-1' }, { eventName: EVENT_2, eventId: 'EV-2' }] });
      if (ep === 'get-report-event-entity-list') return json(res, { data: { reportList: [{ reportName: 'Client Bids Audit Report', reportId: 'R-1' }, { reportName: 'Financial Statement', reportId: 'R-2' }, { reportName: 'Client Bids Report', reportId: 'R-3' }] } });
      if (ep === 'download-report') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(Buffer.alloc(2048, 1)); }
      if (ep === 'getLiveEvents') return json(res, { data: [{ EventName: EVENT_1, Sale_Event_ID: 'SE-1' }, { EventName: EVENT_2, Sale_Event_ID: 'SE-2' }] });
      if (ep === 'get-all-event-details') return json(res, { data: { saleEventTiers: [{ saleAllowanceTierID: 'T-1' }, { saleAllowanceTierID: 'T-2' }], saleEventVintage: [{ saleEventVintageID: 'V-1' }] } });
      if (ep === 'upload-bid') {
        const ok = /multipart\/form-data/.test(h['content-type'] || '') && raw.toString('latin1').includes('name="bidTemplate"');
        return json(res, { success: ok }, ok ? 200 : 400);
      }
      if (ep === 'event/all-events') return json(res, { data: { eventResp: [{ eventName: EVENT_1, saleEventId: 'SE-1' }] } });
      if (/^sale-event-monitoring\//.test(ep)) return json(res, { data: [{ saleName: EVENT_1, saleEventId: 'SE-1' }] });
      if (['get-All-bidding-list', 'get-all-auctions-other-details', 'add-bid', 'get-submitted-bids', 'get-auction-monitoring-event-details', 'get-auction-monitoring-event-bid-details'].includes(ep)) return json(res, { data: {} });
      return json(res, { error: 'not implemented in mock: ' + ep }, 404);
    });
  })
  .listen(PORT, () => console.log(`mock WCI API listening on http://localhost:${PORT}  (stats: /__stats)`));
