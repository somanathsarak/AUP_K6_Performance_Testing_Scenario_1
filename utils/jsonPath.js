/**
 * utils/jsonPath.js  —  minimal JSONPath engine (no external library)
 * =============================================================================
 * Replaces the JMeter "JSON Extractor" (JSONPostProcessor) path evaluation.
 * Only the syntax that is really used by the JMX is implemented:
 *
 *   $.data.EntityRole[0].entityid                      child access + array index
 *   $.data.saleEventTiers[*].saleAllowanceTierID       wildcard
 *   $.data[?(@.Entity_Legal_Name=='Washington')].Entity_ID     filter  ==  (also !=)
 *   $..data[?(@.Entity_General_Account_Number == "WA6588-9944")].Entity_ID   recursive descent  ..
 *
 * Returns an array with every match (like Jayway JsonPath used by JMeter).
 * Used by: utils/extractors.js  (extractJson)
 */

/** Split a JSONPath string into steps: {t:'child',name} | {t:'deep',name} | {t:'index',i} | {t:'all'} | {t:'filter',field,op,value} */
function tokenize(path) {
  const p = String(path).trim();
  if (p[0] !== '$') throw new Error(`JSONPath must start with "$": ${p}`);
  const steps = [];
  let i = 1;
  while (i < p.length) {
    if (p.startsWith('..', i)) {
      i += 2;
      let j = i;
      while (j < p.length && p[j] !== '.' && p[j] !== '[') j++;
      steps.push({ t: 'deep', name: p.slice(i, j) });
      i = j;
    } else if (p[i] === '.') {
      i += 1;
      let j = i;
      while (j < p.length && p[j] !== '.' && p[j] !== '[') j++;
      const name = p.slice(i, j);
      steps.push(name === '*' ? { t: 'all' } : { t: 'child', name });
      i = j;
    } else if (p[i] === '[') {
      // find the matching ']' ignoring brackets that are inside quotes
      let j = i + 1;
      let quote = null;
      while (j < p.length && (quote || p[j] !== ']')) {
        if (quote) {
          if (p[j] === quote) quote = null;
        } else if (p[j] === "'" || p[j] === '"') {
          quote = p[j];
        }
        j++;
      }
      const inner = p.slice(i + 1, j).trim();
      i = j + 1;
      if (inner === '*') steps.push({ t: 'all' });
      else if (/^-?\d+$/.test(inner)) steps.push({ t: 'index', i: parseInt(inner, 10) });
      else if (/^\?\(.*\)$/.test(inner)) steps.push(parseFilter(inner.slice(2, -1).trim()));
      else if (/^(['"]).*\1$/.test(inner)) steps.push({ t: 'child', name: inner.slice(1, -1) });
      else throw new Error(`Unsupported JSONPath segment: [${inner}]`);
    } else {
      throw new Error(`Unexpected character "${p[i]}" in JSONPath: ${p}`);
    }
  }
  return steps;
}

/** Parse  @.field == 'value'  /  @.field != "value"  /  @.field == 12 */
function parseFilter(expr) {
  const m = expr.match(/^@\.([\w$-]+)\s*(==|!=)\s*(.+)$/);
  if (!m) throw new Error(`Unsupported JSONPath filter: ${expr}`);
  let raw = m[3].trim();
  if (/^(['"]).*\1$/.test(raw)) raw = raw.slice(1, -1);
  return { t: 'filter', field: m[1], op: m[2], value: raw };
}

const isObject = (v) => v !== null && typeof v === 'object';

/** Collect `name` keys found at ANY depth below (and including) `node`  — JSONPath "..name" */
function deepCollect(node, name, out) {
  if (!isObject(node)) return;
  if (!Array.isArray(node) && Object.prototype.hasOwnProperty.call(node, name)) out.push(node[name]);
  const children = Array.isArray(node) ? node : Object.values(node);
  for (const c of children) deepCollect(c, name, out);
}

/**
 * Evaluate `path` on `data` (already parsed JSON). Returns an array of matches ([] when nothing matches).
 */
export function jsonPathQuery(data, path) {
  let nodes = [data];
  for (const step of tokenize(path)) {
    const next = [];
    for (const n of nodes) {
      switch (step.t) {
        case 'child':
          if (isObject(n) && !Array.isArray(n) && Object.prototype.hasOwnProperty.call(n, step.name)) next.push(n[step.name]);
          break;
        case 'deep':
          deepCollect(n, step.name, next);
          break;
        case 'index':
          if (Array.isArray(n)) {
            const idx = step.i < 0 ? n.length + step.i : step.i;
            if (idx >= 0 && idx < n.length) next.push(n[idx]);
          }
          break;
        case 'all':
          if (Array.isArray(n)) next.push(...n);
          else if (isObject(n)) next.push(...Object.values(n));
          break;
        case 'filter':
          if (Array.isArray(n)) {
            for (const item of n) {
              if (!isObject(item)) continue;
              const eq = item[step.field] !== undefined && item[step.field] !== null && String(item[step.field]) === step.value;
              if ((step.op === '==' && eq) || (step.op === '!=' && !eq)) next.push(item);
            }
          }
          break;
        default:
          break;
      }
    }
    nodes = next;
    if (nodes.length === 0) break;
  }
  return nodes;
}
