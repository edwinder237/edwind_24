import axios from 'utils/axios';
import { MAX_RECORDS } from '../../../../../lib/training/reportRules.js';

const FAILED = 'The report could not be read. Please try again.';
const CHANGED = 'Records were changed while the report was read. Please try again.';

/** The filters that are set, as the server reads them */
export const paramsOf = (filters) =>
  Object.fromEntries(Object.entries(filters).filter(([, value]) => (Array.isArray(value) ? value.length > 0 : Boolean(value))));

async function ask(path, params) {
  const { data } = await axios.get(path, { params });
  if (!data.success) throw data;
  return data;
}

export const askRecords = (params) => ask('/api/training-records', params);
export const askSummary = (params) => ask('/api/training-records/summary', params);
export const reasonOf = (error) => (typeof error?.error === 'string' ? error.error : error?.message || FAILED);

/** All records of a report, page by page, the newest first; no more than `max` of them. Null when they changed on the way */
async function readOnce(params, max) {
  const byId = new Map();
  let total;
  for (let page = 1; total === undefined || byId.size < Math.min(total, max); page += 1) {
    const { data, pagination } = await askRecords({ ...params, page, limit: MAX_RECORDS });
    // One more or one less moves all others: some would be there twice, or not at all
    if (total !== undefined && pagination.total !== total) return null;
    total = pagination.total;
    const known = byId.size;
    for (const record of data) byId.set(record.id, record);
    if (byId.size !== known + data.length || (data.length === 0 && total > 0)) return null;
  }
  return { records: [...byId.values()].slice(0, max), total };
}

export async function readAllRecords(params, max) {
  const all = await readOnce(params, max) ?? await readOnce(params, max);
  if (!all) throw new Error(CHANGED);
  return all;
}
