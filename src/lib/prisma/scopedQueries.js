/**
 * Scoped Prisma Query Helpers
 *
 * Provides organization-scoped query functions that automatically
 * filter by sub_organizationId to prevent cross-org data leaks.
 *
 * Key Features:
 * - Auto-filters queries by accessible sub-organization IDs
 * - Works only on models listed in TENANCY_FIELDS. A model that is not listed
 *   has no field to check, so every helper refuses it instead of letting the
 *   query through unchecked.
 * - Returns null instead of throwing for unauthorized access (404 semantics)
 * - Validates ownership before mutations (create/update/delete)
 * - Type-safe wrappers around Prisma client
 *
 * Usage:
 * const projects = await scopedFindMany(req.orgContext, 'projects', { ... });
 * const project = await scopedFindUnique(req.orgContext, 'projects', { where: { id: 1 } });
 */

import prisma from '../prisma.js';
import {
  NotFoundError,
  ResourceNotInOrganizationError,
  InvalidSubOrganizationError,
  ValidationError
} from '../errors/index.js';
import {
  TENANCY_FIELDS,
  isScopedModel,
  tenancyFieldOf,
  readSubOrganizationIds,
  scopeWhere,
  subOrganizationForNew,
  ownsRecord,
  fieldWritingElsewhere
} from './tenancy.js';

// The list of models these helpers can scope, for callers that need it (req.db).
export { TENANCY_FIELDS, isScopedModel };

/**
 * The field that holds a model's sub-organization (see lib/prisma/tenancy.js).
 * @param {string} model - Prisma model name
 * @returns {string}
 */
export function ownerFieldOf(model) {
  return tenancyFieldOf(model);
}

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
 * Validate that a sub-organization ID belongs to the current organization
 * @param {Object} orgContext - Organization context from middleware
 * @param {number} subOrganizationId - Sub-organization ID to validate
 * @throws {InvalidSubOrganizationError} If sub-org doesn't belong to org
 */
function validateSubOrganization(orgContext, subOrganizationId) {
  const ids = accessibleSubOrganizationIds(orgContext);

  if (!subOrganizationId) {
    throw new ValidationError('Sub-organization is required');
  }

  if (!ids.includes(subOrganizationId)) {
    throw new InvalidSubOrganizationError(
      'Sub-organization does not belong to current organization'
    );
  }
}

/**
 * A write through these helpers changes the record itself and nothing else: its data may
 * not reach other records, or its own organization, through a relation.
 * @param {string} model - Prisma model name
 * @param {Object} data - The data of the write
 */
function validateWriteData(model, data) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new ValidationError('Data to write is required');
  }
  const field = fieldWritingElsewhere(model, data);
  if (field) {
    throw new ValidationError(`The field "${field}" cannot be written this way`);
  }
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

/**
 * Find first record filtered by organization
 * @param {Object} orgContext - Organization context
 * @param {string} model - Prisma model name
 * @param {Object} options - Prisma query options
 * @returns {Promise<Object|null>} First matching record or null
 */
export async function scopedFindFirst(orgContext, model, options = {}) {
  if (!orgContext) {
    throw new ValidationError('Organization context is required');
  }

  const { where, ...rest } = options;

  const scopedWhere = addSubOrgFilter(orgContext, model, where);

  return await prisma[model].findFirst({
    where: scopedWhere,
    ...rest
  });
}

/**
 * Count records filtered by organization
 * @param {Object} orgContext - Organization context
 * @param {string} model - Prisma model name
 * @param {Object} options - Prisma query options
 * @returns {Promise<number>} Count of matching records
 */
export async function scopedCount(orgContext, model, options = {}) {
  if (!orgContext) {
    throw new ValidationError('Organization context is required');
  }

  const { where } = options;

  const scopedWhere = addSubOrgFilter(orgContext, model, where);

  return await prisma[model].count({
    where: scopedWhere
  });
}

/**
 * Create record with sub-organization validation
 * Validates that sub_organizationId belongs to current org
 *
 * @param {Object} orgContext - Organization context
 * @param {string} model - Prisma model name
 * @param {Object} data - Data to create
 * @param {{ select?: Object, include?: Object, madeTogether?: Object }} [options] - What to give back of it (without it, all its
 *   own fields), and the records to make together with it, as `madeTogether`: { relation: { create: [...] } }. The route puts those together
 *   itself, from what it read as the caller's own. In `data` they are refused, because that can come from a request.
 * @returns {Promise<Object>} Created record
 */
export async function scopedCreate(orgContext, model, data, { select, include, madeTogether } = {}) {
  if (!orgContext) {
    throw new ValidationError('Organization context is required');
  }

  const field = tenancyFieldOf(model);
  const ids = accessibleSubOrganizationIds(orgContext);

  validateWriteData(model, data);

  // Validate the sub-organization if provided
  if (data[field]) {
    validateSubOrganization(orgContext, data[field]);
  } else {
    if (ids.length === 0) {
      throw new ValidationError('No sub-organizations available');
    }
    data[field] = subOrganizationForNew(orgContext);
  }

  return await prisma[model].create({
    data: { ...madeTogether, ...data },
    ...(select && { select }),
    ...(include && { include })
  });
}

/**
 * Update record with ownership verification
 * Verifies record belongs to org before updating
 *
 * Supports two call signatures:
 * 1. scopedUpdate(orgContext, model, { where, data, include, select })  - Prisma-style options
 * 2. scopedUpdate(orgContext, model, where, data)  - Legacy separate args
 *
 * @param {Object} orgContext - Organization context
 * @param {string} model - Prisma model name
 * @param {Object} whereOrOptions - Where clause OR full options object { where, data, include, select }
 * @param {Object} [data] - Data to update (only if using legacy signature)
 * @returns {Promise<Object>} Updated record
 * @throws {NotFoundError} If record doesn't exist or doesn't belong to org
 */
export async function scopedUpdate(orgContext, model, whereOrOptions, data) {
  if (!orgContext) {
    throw new ValidationError('Organization context is required');
  }

  // Detect call signature - if whereOrOptions has 'where' and 'data' keys, it's Prisma-style
  let where, updateData, include, select;

  if (whereOrOptions.where && whereOrOptions.data) {
    // Prisma-style: scopedUpdate(ctx, model, { where, data, include?, select? })
    where = whereOrOptions.where;
    updateData = whereOrOptions.data;
    include = whereOrOptions.include;
    select = whereOrOptions.select;
  } else {
    // Legacy style: scopedUpdate(ctx, model, where, data)
    where = whereOrOptions;
    updateData = data;
  }

  // First verify record exists and belongs to org
  const existing = await scopedFindUnique(orgContext, model, { where });

  if (!existing) {
    throw new NotFoundError(`${model} not found`);
  }

  validateWriteData(model, updateData);

  // If the update names a sub-organization, it must be one of the caller's:
  // a record cannot be moved out of the organization.
  const field = tenancyFieldOf(model);
  if (updateData[field] !== undefined) {
    validateSubOrganization(orgContext, updateData[field]);
  }

  // Build update options
  const updateOptions = { where, data: updateData };
  if (include) updateOptions.include = include;
  if (select) updateOptions.select = select;

  // Perform update
  return await prisma[model].update(updateOptions);
}

/**
 * Update many records filtered by organization
 * @param {Object} orgContext - Organization context
 * @param {string} model - Prisma model name
 * @param {Object} where - Where clause
 * @param {Object} data - Data to update
 * @returns {Promise<{count: number}>} Update result
 */
export async function scopedUpdateMany(orgContext, model, where, data) {
  if (!orgContext) {
    throw new ValidationError('Organization context is required');
  }

  const scopedWhere = addSubOrgFilter(orgContext, model, where);

  validateWriteData(model, data);

  // Records cannot be moved out of the organization in bulk either.
  const field = tenancyFieldOf(model);
  if (data[field] !== undefined) {
    validateSubOrganization(orgContext, data[field]);
  }

  return await prisma[model].updateMany({
    where: scopedWhere,
    data
  });
}

/**
 * Delete record with ownership verification
 * Verifies record belongs to org before deleting
 *
 * @param {Object} orgContext - Organization context
 * @param {string} model - Prisma model name
 * @param {Object} where - Where clause to find record
 * @returns {Promise<Object>} Deleted record
 * @throws {NotFoundError} If record doesn't exist or doesn't belong to org
 */
export async function scopedDelete(orgContext, model, where) {
  if (!orgContext) {
    throw new ValidationError('Organization context is required');
  }

  // First verify record exists and belongs to org
  const existing = await scopedFindUnique(orgContext, model, { where });

  if (!existing) {
    throw new NotFoundError(`${model} not found`);
  }

  // Perform delete
  return await prisma[model].delete({
    where
  });
}

/**
 * Delete many records filtered by organization
 * @param {Object} orgContext - Organization context
 * @param {string} model - Prisma model name
 * @param {Object} where - Where clause
 * @returns {Promise<{count: number}>} Delete result
 */
export async function scopedDeleteMany(orgContext, model, where) {
  if (!orgContext) {
    throw new ValidationError('Organization context is required');
  }

  const scopedWhere = addSubOrgFilter(orgContext, model, where);

  return await prisma[model].deleteMany({
    where: scopedWhere
  });
}

/**
 * Aggregate records filtered by organization
 * @param {Object} orgContext - Organization context
 * @param {string} model - Prisma model name
 * @param {Object} options - Aggregate options
 * @returns {Promise<Object>} Aggregation result
 */
export async function scopedAggregate(orgContext, model, options = {}) {
  if (!orgContext) {
    throw new ValidationError('Organization context is required');
  }

  const { where, ...rest } = options;

  const scopedWhere = addSubOrgFilter(orgContext, model, where);

  return await prisma[model].aggregate({
    where: scopedWhere,
    ...rest
  });
}

/**
 * Group by records filtered by organization
 * @param {Object} orgContext - Organization context
 * @param {string} model - Prisma model name
 * @param {Object} options - Group by options
 * @returns {Promise<Array>} Grouped results
 */
export async function scopedGroupBy(orgContext, model, options = {}) {
  if (!orgContext) {
    throw new ValidationError('Organization context is required');
  }

  const { where, ...rest } = options;

  const scopedWhere = addSubOrgFilter(orgContext, model, where);

  return await prisma[model].groupBy({
    where: scopedWhere,
    ...rest
  });
}

/**
 * Export all scoped query helpers
 */
export default {
  scopedFindMany,
  scopedFindUnique,
  scopedFindFirst,
  scopedCount,
  scopedCreate,
  scopedUpdate,
  scopedUpdateMany,
  scopedDelete,
  scopedDeleteMany,
  scopedAggregate,
  scopedGroupBy,
  validateSubOrganization,
  addSubOrgFilter
};
