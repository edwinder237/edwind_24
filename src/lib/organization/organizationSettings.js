/**
 * Organization settings: what is read, what is changed, and for which organization.
 *
 * Every function here works on the signed-in organization, taken from the
 * verified request context. An organization id sent by the browser is only
 * compared with it, never used to pick a row.
 *
 * The database (and file storage, for the logo) is passed in, so the unit
 * tests run without either.
 */

import { ValidationError } from '../errors/index.js';
import { toRecordId } from '../prisma/tenancy.js';
import { changeOrganization } from './changeOrganization.js';

const SUB_ORGANIZATION_FIELDS = Object.freeze({ id: true, title: true, organizationId: true });

/** Database fields read for the settings screens. */
export const ORGANIZATION_SETTINGS_SELECT = Object.freeze({
  id: true,
  title: true,
  description: true,
  info: true,
  logo_url: true,
  // The settings form shows the first one
  sub_organizations: { select: SUB_ORGANIZATION_FIELDS, orderBy: { id: 'asc' } }
});

/** Contact fields kept in the organization's info. */
const CONTACT_FIELDS = ['address', 'phone', 'email', 'website'];

/** Longest contact value that is stored. */
export const CONTACT_FIELD_MAX_LENGTH = 500;

/** Extensions a stored logo can have. New ones are never svg (see LOGO in safeImages.js); older ones can be. */
const LOGO_EXTENSIONS = ['jpg', 'png', 'webp', 'svg'];

const NOT_FOUND = Object.freeze({ status: 404, body: { error: 'Organization not found' } });
const INVALID_CONTACT = Object.freeze({ status: 400, body: { error: 'Contact details must be text' } });

/**
 * Contact details from a request: text only, trimmed, with a length cap.
 * A field that is missing or empty is stored as empty.
 *
 * @param {Object} body - Request body
 * @returns {Object|null} The four contact fields, or null when one of them is not acceptable
 */
export function contactDetailsFrom(body) {
  const details = {};
  for (const field of CONTACT_FIELDS) {
    const value = body?.[field];
    if (value === undefined || value === null || value === '') {
      details[field] = null;
      continue;
    }
    if (typeof value !== 'string') return null;
    const text = value.trim();
    if (text.length > CONTACT_FIELD_MAX_LENGTH) return null;
    details[field] = text === '' ? null : text;
  }
  return details;
}

/**
 * Whether a stored file key is a logo this organization uploaded:
 * organizations/<its id>_<digits>.<allowed extension>
 *
 * @param {string} key - File key inside storage
 * @param {string} organizationId
 * @returns {boolean}
 */
export function isOwnLogoKey(key, organizationId) {
  if (typeof key !== 'string' || typeof organizationId !== 'string' || !organizationId) return false;
  const prefix = `organizations/${organizationId}_`;
  if (!key.startsWith(prefix)) return false;
  const rest = key.slice(prefix.length);
  const dot = rest.lastIndexOf('.');
  if (dot <= 0) return false;
  return /^\d+$/.test(rest.slice(0, dot)) && LOGO_EXTENSIONS.includes(rest.slice(dot + 1));
}

/**
 * The organization as the settings screens receive it: named fields only.
 *
 * @param {Object|null} row - Organization row read with ORGANIZATION_SETTINGS_SELECT
 * @returns {Object|null}
 */
export function toOrganizationSettings(row) {
  if (!row) return null;
  const storedInfo = row.info && typeof row.info === 'object' && !Array.isArray(row.info) ? row.info : {};
  const info = {};
  for (const field of CONTACT_FIELDS) info[field] = storedInfo[field] ?? null;

  return {
    id: row.id,
    title: row.title,
    description: row.description ?? null,
    logo_url: row.logo_url ?? null,
    info,
    sub_organizations: (row.sub_organizations || []).map(sub => ({
      id: sub.id,
      title: sub.title,
      organizationId: sub.organizationId
    }))
  };
}

/**
 * The organization a settings request acts on.
 *
 * @param {Object} orgContext - Verified request context
 * @param {unknown} requestedId - Organization id sent by the browser, if any
 * @returns {string|null} The signed-in organization's id, or null when the request names another one
 */
export function ownOrganizationId(orgContext, requestedId) {
  const ownId = orgContext?.organizationId;
  if (!ownId) return null;
  if (requestedId !== undefined && requestedId !== null && requestedId !== '' && requestedId !== ownId) {
    return null;
  }
  return ownId;
}

/** Renames the sub-organization the form showed. A page that doesn't say which one renames the only one. */
async function renameSubOrganization(tx, organizationId, requestedId, data) {
  let id = requestedId;
  if (id === undefined || id === null) {
    const own = await tx.sub_organizations.findMany({ where: { organizationId }, select: { id: true }, take: 2 });
    if (own.length !== 1) return;
    id = own[0].id;
  }
  const recordId = toRecordId(id);
  const { count } = recordId === null ? { count: 0 } : await tx.sub_organizations.updateMany({ where: { id: recordId, organizationId }, data });
  if (count === 0) throw new ValidationError('Sub-organization not found');
}

/**
 * Update the signed-in organization's settings.
 *
 * @param {Object} params
 * @param {Object} params.db - Prisma client (or a stand-in with the same calls)
 * @param {Object} params.orgContext - Verified request context
 * @param {Object} params.body - Request body
 * @param {() => Date} [params.now]
 * @returns {Promise<{ status: number, body: Object }>}
 */
export async function updateOwnOrganizationSettings({ db, orgContext, body, now = () => new Date() }) {
  const organizationId = ownOrganizationId(orgContext, body?.organizationId);
  if (!organizationId) return NOT_FOUND;

  const contact = contactDetailsFrom(body);
  if (!contact) return INVALID_CONTACT;

  const { organizationName, subOrganizationId, subOrganizationName, description } = body || {};
  const change = { lastUpdated: now(), updatedby: orgContext.userId };
  const isStored = await changeOrganization(db, { id: organizationId }, ({ info }) => ({
    title: organizationName,
    description,
    // Other keys stored in info are kept
    info: { ...info, ...contact },
    ...change
  }), async (tx) => {
    if (subOrganizationName) await renameSubOrganization(tx, organizationId, subOrganizationId, { title: subOrganizationName, ...change });
  });
  if (!isStored) return NOT_FOUND;

  const organization = await db.organizations.findUnique({
    where: { id: organizationId },
    select: ORGANIZATION_SETTINGS_SELECT
  });

  return {
    status: 200,
    body: {
      success: true,
      message: 'Organization updated successfully',
      organization: toOrganizationSettings(organization)
    }
  };
}

/**
 * Store a new logo for the signed-in organization.
 *
 * @param {Object} params
 * @param {Object} params.db - Prisma client (or a stand-in with the same calls)
 * @param {Object} params.orgContext - Verified request context
 * @param {unknown} params.requestedId - Organization id sent by the browser, if any
 * @param {string} params.fileExtension - Extension of the uploaded image
 * @param {{ publicUrlBase: string, put: (key: string) => Promise<void>, remove: (key: string) => Promise<void> }} params.storage
 * @param {() => Date} [params.now]
 * @returns {Promise<{ status: number, body: Object, organizationId?: string }>}
 */
export async function replaceOwnOrganizationLogo({ db, orgContext, requestedId, fileExtension, storage, now = () => new Date() }) {
  const organizationId = ownOrganizationId(orgContext, requestedId);
  if (!organizationId) return NOT_FOUND;

  const existing = await db.organizations.findUnique({
    where: { id: organizationId },
    select: { logo_url: true }
  });
  if (!existing) return NOT_FOUND;

  // The file is named after the signed-in organization, never after a value from the request
  const key = `organizations/${organizationId}_${now().getTime()}.${fileExtension}`;
  await storage.put(key);
  const logoUrl = `${storage.publicUrlBase}/${key}`;

  const organization = await db.organizations.update({
    where: { id: organizationId },
    data: {
      logo_url: logoUrl,
      lastUpdated: now(),
      updatedby: orgContext.userId
    },
    select: ORGANIZATION_SETTINGS_SELECT
  });

  // The previous file goes only once the row points at the new one, and only
  // if it is a logo this organization uploaded
  const previousPrefix = `${storage.publicUrlBase}/`;
  if (existing.logo_url && existing.logo_url.startsWith(previousPrefix)) {
    const previousKey = existing.logo_url.slice(previousPrefix.length);
    if (previousKey !== key && isOwnLogoKey(previousKey, organizationId)) {
      try {
        await storage.remove(previousKey);
      } catch (error) {
        // The new logo is in place; an old file left behind is not a failure
      }
    }
  }

  return {
    status: 200,
    organizationId,
    body: {
      success: true,
      logoUrl,
      organization: toOrganizationSettings(organization)
    }
  };
}
