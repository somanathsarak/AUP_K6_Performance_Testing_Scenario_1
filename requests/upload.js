/**
 * requests/upload.js  —  FILE UPLOAD   (JMeter sampler "Upload Bids", WA / CA / QC groups)
 * =============================================================================
 * JMeter: POST {ENV}-auction/api/upload-bid, multipart/form-data
 *   text parts : eventId, entityId, jurisdictionId
 *   file part  : parameter "bidTemplate", MIME application/vnd.openxmlformats-officedocument.spreadsheetml.sheet
 *                (WA -> "Bid Upload Template - R3.4 A194 ...xlsx", CA/QC -> "<CA|QC> Bid Upload Template - R3.4 A115 ...xlsx")
 *
 * k6 limitation: open() is init-context only, so the xlsx files were pre-loaded by utils/dataLoader.js
 * (listed in data/files.csv). getBidFile() hands back the bytes; http.file() builds the multipart part.
 */
import http from 'k6/http'; // k6 built-in: http.file() builds a multipart file part
import { SERVICE } from '../config.js'; // <- config.js
import { sendRequest, checkCorrelation } from '../utils/httpClient.js'; // <- utils/httpClient.js
import { getBidFile } from '../utils/dataLoader.js'; // <- utils/dataLoader.js : pre-loaded xlsx (data/files.csv)
import { buildAuthedHeaders } from './common.js'; // <- requests/common.js : auth header set

/**
 * @param {object} ctx  iteration context (uses ctx.auth tokens + ctx.vars.liveEventId / entityId / jurisdictionId)
 * @param {object} opts
 * @param {string} opts.fileKey          row of data/files.csv (WA | CA | QC)
 * @param {string} opts.jurisdictionCode "Jurisdiction-Code" header (WA / CA / QC)
 */
export function uploadFile(ctx, opts) {
  const file = getBidFile(opts.fileKey);

  // Same parameters, same order as the JMX: eventId, entityId, jurisdictionId, then the file
  const body = {
    eventId: ctx.vars.liveEventId, // ${__P(eventid_${Users})}  (from getLiveEvent)
    entityId: ctx.vars.entityId, // ${__P(entityID_${Users})}  (from get_EntityToken)
    jurisdictionId: ctx.vars.jurisdictionId, // ${__P(jurisdictionid_${Users})} (from getJurisdctionList)
    [file.paramName]: http.file(file.bytes, file.uploadFileName, file.contentType),
  };

  return sendRequest({
    label: 'Upload Bids',
    method: 'POST',
    path: `${SERVICE.auction}/upload-bid`,
    body, // k6 sets "Content-Type: multipart/form-data; boundary=..." itself - do not set it manually
    headers: buildAuthedHeaders(ctx, { jurisdictionCode: opts.jurisdictionCode, entityId: ctx.vars.arEntityId }),
    onResponse: () => checkCorrelation('Upload Bids', 'eventId', ctx.vars.liveEventId),
  });
}
