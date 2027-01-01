/**
 * Reads the caller's own records, for the routes that are not on req.db yet (lib/api/scopedDb.js). New code uses req.db.
 *
 * - The filter on the sub-organization comes from lib/prisma/tenancy.js.
 * - Only for models listed in TENANCY_FIELDS: any other has no field to check, so it is refused.
 * - Another organization's record is not found, and nothing says that it is there.
 */

import prisma from '../prisma.js';
import { ValidationError } from '../errors/index.js';
import { tenancyFieldOf, readSubOrganizationIds, scopeWhere, ownsRecord } from './tenancy.js';

/**
 * The sub-organization ids the caller may reach. Throws when the context does not carry them.
 */
function accessibleSubOrganizationIds(orgContext) {
  const ids = readSubOrganizationIds(orgContext);
  if (!ids) {
    throw new ValidationError('Organization context is required');
  }
  return ids;
}

/**
 * Add sub-organization filter to where clause
 * @param {Object} orgContext - Organization context
 * @param {string} model - Prisma model name
 * @param {Object} where - Original where clause
 * @returns {Object} Where clause with sub-org filter
 */
function addSubOrgFilter(orgContext, model, where = {}) {
  return scopeWhere(model, accessibleSubOrganizationIds(orgContext), where);
}

/**
 * Find many records filtered by organization
 * @param {Object} orgContext - Organization context from req.orgContext
 * @param {string} model - Prisma model name (e.g., 'projects', 'participants')
 * @param {Object} options - Prisma query options (where, include, orderBy, etc.)
 * @returns {Promise<Array>} Filtered records
 */
export async function scopedFindMany(orgContext, model, options = {}) {
  if (!orgContext) {
    throw new ValidationError('Organization context is required');
  }

  const { where, ...rest } = options;

  const scopedWhere = addSubOrgFilter(orgContext, model, where);

  return await prisma[model].findMany({
    where: scopedWhere,
    ...rest
  });
}

/**
 * Find unique record and verify it belongs to organization
 * Returns null if record doesn't exist OR doesn't belong to org (404 semantics)
 *
 * @param {Object} orgContext - Organization context from req.orgContext
 * @param {string} model - Prisma model name
 * @param {Object} options - Prisma query options
 * @returns {Promise<Object|null>} Record or null
 */
export async function scopedFindUnique(orgContext, model, options = {}) {
  if (!orgContext) {
    throw new ValidationError('Organization context is required');
  }

  const field = tenancyFieldOf(model);
  const ids = accessibleSubOrganizationIds(orgContext);

  const record = await prisma[model].findUnique(options);

  // Record doesn't exist
  if (!record) {
    return null;
  }

  // Which sub-organization the record belongs to. A `select` may have left the field
  // out of the result, so it is looked up on its own rather than assumed.
  let owner = record[field];
  if (owner === undefined) {
    const row = await prisma[model].findUnique({ where: options.where, select: { [field]: true } });
    owner = row ? row[field] : undefined;
  }

  // A record with no sub-organization, or with another organization's, is not the caller's.
  if (!ownsRecord(owner, ids)) {
    // Return null to hide existence (404 semantics)
    return null;
  }

  return record;
}
