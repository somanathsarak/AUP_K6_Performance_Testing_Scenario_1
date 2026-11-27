/**
 * utils/dataLoader.js  —  CSV Data Set Config replacement  +  file-upload pre-loading
 * =============================================================================
 * JMeter                                   ->  here
 * ---------------------------------------      ---------------------------------------------------------
 * CSV Data Set Config (x5, "All threads")  ->  SharedArray per Thread Group (loaded ONCE, shared by all VUs)
 * Upload Bids "Files Upload" (xlsx)        ->  bid templates read ONCE in the init context, kept in a SharedArray (base64)
 *
 * HOW VUs GET THEIR ROW  (preserves JMeter's "Sharing mode = All threads"):
 *   JMeter thread #i reads the i-th CSV row (rows are handed out in thread start order, one row per thread).
 *   Here every scenario iteration has a unique, zero-based number (`exec.scenario.iterationInTest`, see utils/context.js);
 *   iteration i uses row i.  Because each Thread Group runs each user exactly once, every user gets a UNIQUE row.
 *   "Recycle on EOF": true  -> wrap around (i % rows.length);  false -> no row left, the iteration is skipped.
 *
 * k6 limitation honoured: open() only works in the INIT context -> all files are read at the top level of this module
 * (which runs once per VU during init), never inside the VU function.
 */
import { SharedArray } from 'k6/data'; // k6 built-in: memory-efficient array shared by all VUs
import encoding from 'k6/encoding'; // k6 built-in: base64 (binary files cannot be stored in a SharedArray as-is)
import Papa from 'https://jslib.k6.io/papaparse/5.1.1/index.js'; // CSV parser (the library required by the task)
import { GROUPS, ACTIVE_GROUP_KEYS } from '../config.js'; // <- config.js : which CSV belongs to which Thread Group

// Columns every CSV must contain (JMX "Variable Names"). Monitoring CSVs have no genAcNo column.
const REQUIRED_COLUMNS = {
  AR: ['username', 'password', 'genAcNo', 'Users', 'SecreteKey'], // WA, WA_REPORTS, CA, QC
  MONITORING: ['username', 'password', 'Users', 'SecreteKey'], // Sponsor, Market Monitor
};

// ---------------------------------------------------------------------------------------------------------
// 1) USER CSV FILES  ->  one SharedArray per Thread Group
// ---------------------------------------------------------------------------------------------------------
function loadUsers(group) {
  // open() path is resolved relative to THIS file (utils/), hence "../data/..."
  let text = open(`../data/${group.csv.file}`);
  text = text.replace(/^\uFEFF/, ''); // the WA csv starts with a UTF-8 BOM that would corrupt the "username" header

  const parsed = Papa.parse(text, { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim() });
  const required = REQUIRED_COLUMNS[group.csv.type];

  // CSV validation: header check
  const missingCols = required.filter((c) => !parsed.meta.fields || parsed.meta.fields.indexOf(c) === -1);
  if (missingCols.length) {
    throw new Error(`[${group.key}] ${group.csv.file}: missing column(s) ${missingCols.join(', ')}`);
  }

  // CSV validation: row check (never print values - they are credentials)
  const rows = [];
  let skipped = 0;
  for (const r of parsed.data) {
    const ok = required.every((c) => r[c] !== undefined && String(r[c]).trim() !== '');
    if (!ok) {
      skipped++;
      continue;
    }
    const clean = {};
    for (const c of required) clean[c] = String(r[c]).trim();
    rows.push(clean);
  }
  if (skipped) console.warn(`[${group.key}] ${group.csv.file}: ${skipped} invalid/empty row(s) ignored`);
  if (rows.length === 0) throw new Error(`[${group.key}] ${group.csv.file}: no valid rows found`);
  if (rows.length < group.users && !group.csv.recycle) {
    console.warn(`[${group.key}] only ${rows.length} CSV rows for ${group.users} users and recycling is off: extra users will be skipped`);
  }
  return rows;
}

const userTables = {}; // groupKey -> SharedArray of {username, password, genAcNo?, Users, SecreteKey}
for (const key of ACTIVE_GROUP_KEYS) {
  // The callback runs once; the resulting array is shared (read-only) by every VU.
  userTables[key] = new SharedArray(`users-${key}`, () => loadUsers(GROUPS[key]));
}

/**
 * Row for a given iteration of a Thread Group (see "HOW VUs GET THEIR ROW" above).
 * @param {string} groupKey   WA | CA | QC | SPONSOR | MM
 * @param {number} iteration  zero-based iteration number inside the scenario
 * @returns {object|null}     null when the CSV is exhausted and recycling is disabled
 */
export function getUserRecord(groupKey, iteration) {
  const rows = userTables[groupKey];
  if (!rows || rows.length === 0) return null;
  if (iteration >= rows.length && !GROUPS[groupKey].csv.recycle) return null; // JMeter: Recycle on EOF = false
  return rows[iteration % rows.length];
}

// ---------------------------------------------------------------------------------------------------------
// 2) BID TEMPLATE FILES (Upload Bids)  ->  data/files.csv
//    JMeter reads the file from disk for every upload. k6 can only read files during init, so all templates
//    are loaded once here, base64-encoded in a SharedArray (one copy in memory instead of one per VU),
//    and decoded to bytes by getBidFile() only when a VU uploads.
// ---------------------------------------------------------------------------------------------------------
const bidFilesShared = new SharedArray('bid-files', () => {
  const parsed = Papa.parse(open('../data/files.csv').replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true });
  const wanted = ACTIVE_GROUP_KEYS.map((k) => GROUPS[k].bidFileKey).filter(Boolean);
  const out = [];
  for (const row of parsed.data) {
    if (wanted.indexOf(row.fileKey) === -1) continue; // only load the templates of groups that will run
    const bytes = open(`../data/${row.filePath}`, 'b'); // throws a clear error if the file does not exist
    if (!bytes || bytes.byteLength === 0) throw new Error(`Bid template is empty or unreadable: ${row.filePath}`);
    out.push({
      fileKey: row.fileKey,
      uploadFileName: row.uploadFileName, // original JMeter file name (multipart "filename")
      paramName: row.paramName, // original JMeter "Parameter name" ("bidTemplate")
      contentType: row.contentType, // original JMeter MIME type
      base64: encoding.b64encode(bytes),
    });
  }
  return out;
});

const decodedCache = {}; // per-VU cache so each file is decoded only once per VU

/**
 * Upload definition for a Thread Group (see data/files.csv).
 * @returns {{bytes: ArrayBuffer, uploadFileName: string, paramName: string, contentType: string}}
 */
export function getBidFile(fileKey) {
  if (!decodedCache[fileKey]) {
    const meta = bidFilesShared.find((f) => f.fileKey === fileKey);
    if (!meta) throw new Error(`No bid template registered for "${fileKey}" in data/files.csv`);
    decodedCache[fileKey] = {
      bytes: encoding.b64decode(meta.base64),
      uploadFileName: meta.uploadFileName,
      paramName: meta.paramName,
      contentType: meta.contentType,
    };
  }
  return decodedCache[fileKey];
}
