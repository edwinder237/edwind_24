/**
 * Calendar Sync Service
 *
 * Orchestrates one-way push sync from EDBAHN events to external calendars
 * (Google Calendar, Microsoft Outlook). This is the main entry point
 * called by event CRUD operations.
 */

import prisma from '../prisma.js';
import { encrypt, decrypt } from './encryption.js';
import { mapToGoogleEvent, mapToMicrosoftEvent } from './eventMapper.js';
import * as googleService from './googleCalendarService.js';
import * as microsoftService from './microsoftCalendarService.js';
import { buildFullSyncWhere } from './syncScope.js';
import { hasAuthError, recordSyncFailure, getValidAccessToken as getValidAccessTokenWith } from './tokenRefresh.js';
import { EVENT_NAMES, withOwnNames } from '../projects/projectAnswer.js';
import { PROJECT_STATUS } from '../../constants/index.js';
import { logFailure } from '../errors/errorLog.js';

/**
 * Sync a single event to all of a user's connected external calendars.
 * This is fire-and-forget — errors are logged but never thrown.
 *
 * @param {number} eventId - EDBAHN event ID
 * @param {'create'|'update'|'delete'} action - The CRUD action that triggered sync
 * @param {string} userId - User ID who performed the action
 * @param {Object} options
 * @param {number[]} [options.subOrganizationIds] - The caller's sub-organisations; needed to create and update
 * @param {Object} [options.preDeleteMappings] - Pre-captured mappings for delete actions (since event is gone)
 */
export async function syncEventToCalendars(eventId, action, userId, { subOrganizationIds, preDeleteMappings = null } = {}) {
  try {
    // Get user's active calendar integrations
    const integrations = await prisma.calendar_integrations.findMany({
      where: { userId, isActive: true },
    });

    if (integrations.length === 0) return;

    // Fetch event data (not needed for delete if we have pre-captured mappings)
    const SYNCABLE_STATUSES = [PROJECT_STATUS.PLANNING, PROJECT_STATUS.SCHEDULED, PROJECT_STATUS.IN_PROGRESS];
    let event = null;
    if (action !== 'delete') {
      event = withOwnNames(await prisma.events.findFirst({
        where: { id: eventId, project: { sub_organizationId: { in: subOrganizationIds ?? [] } } },
        include: {
          project: { select: { title: true, projectStatus: true } },
          ...EVENT_NAMES,
        },
      }), subOrganizationIds);

      if (!event) {
        console.error(`[CALENDAR_SYNC] Event ${eventId} not found`);
        return;
      }

      // Skip sync for projects not in an active status
      if (event.project && !SYNCABLE_STATUSES.includes(event.project.projectStatus)) {
        return;
      }
    }

    // Process each integration
    for (const integration of integrations) {
      // Skip integrations with known auth errors — requires user to reconnect
      if (hasAuthError(integration)) {
        console.log(`[CALENDAR_SYNC] Skipping ${integration.provider} — requires reconnection (${integration.lastSyncError})`);
        continue;
      }
      try {
        await syncToProvider(integration, event, eventId, action, preDeleteMappings);
      } catch (error) {
        logFailure(`[CALENDAR_SYNC] Failed to sync event ${eventId} to ${integration.provider}:`, error);
        // Record it on the integration (users see this text)
        await recordSyncFailure(integration, error, {
          storeError: (id, lastSyncError) =>
            prisma.calendar_integrations
              .update({ where: { id }, data: { lastSyncError } })
              .catch(() => {}), // Don't fail if we can't even log the error
          markAuthError: tokenDeps.markAuthError,
        });
      }
    }
  } catch (error) {
    logFailure('[CALENDAR_SYNC] syncEventToCalendars failed:', error);
  }
}

/**
 * Sync a single event to a specific provider
 */
async function syncToProvider(integration, event, eventId, action, preDeleteMappings) {
  // Get valid access token (refresh if expired)
  const accessToken = await getValidAccessToken(integration);

  const provider = integration.provider;
  const calendarId = integration.calendarId || 'primary';

  if (action === 'create') {
    await handleCreate(integration, event, eventId, accessToken, provider, calendarId);
  } else if (action === 'update') {
    await handleUpdate(integration, event, eventId, accessToken, provider, calendarId);
  } else if (action === 'delete') {
    await handleDelete(integration, eventId, accessToken, provider, calendarId, preDeleteMappings);
  }

  // Update last sync timestamp
  await prisma.calendar_integrations.update({
    where: { id: integration.id },
    data: { lastSyncAt: new Date(), lastSyncError: null },
  });
}

/**
 * Handle creating an event on external calendar
 */
async function handleCreate(integration, event, eventId, accessToken, provider, calendarId) {
  const eventData = provider === 'google' ? mapToGoogleEvent(event) : mapToMicrosoftEvent(event);

  let result;
  if (provider === 'google') {
    result = await googleService.createEvent(accessToken, eventData, calendarId);
  } else {
    result = await microsoftService.createEvent(accessToken, eventData);
  }

  // Store the mapping
  await prisma.calendar_event_mappings.create({
    data: {
      eventId,
      integrationId: integration.id,
      externalEventId: result.id,
      syncStatus: 'synced',
    },
  });
}

/**
 * Handle updating an event on external calendar
 */
async function handleUpdate(integration, event, eventId, accessToken, provider, calendarId) {
  // Find existing mapping
  const mapping = await prisma.calendar_event_mappings.findUnique({
    where: {
      eventId_integrationId: {
        eventId,
        integrationId: integration.id,
      },
    },
  });

  const eventData = provider === 'google' ? mapToGoogleEvent(event) : mapToMicrosoftEvent(event);

  if (mapping) {
    // Update existing external event
    try {
      if (provider === 'google') {
        await googleService.updateEvent(accessToken, mapping.externalEventId, eventData, calendarId);
      } else {
        await microsoftService.updateEvent(accessToken, mapping.externalEventId, eventData);
      }

      await prisma.calendar_event_mappings.update({
        where: { id: mapping.id },
        data: { lastSyncedAt: new Date(), syncStatus: 'synced', lastError: null },
      });
    } catch (error) {
      // If the external event was deleted, create a new one
      if (error.code === 404 || error.code === 410 || error.statusCode === 404) {
        await prisma.calendar_event_mappings.delete({ where: { id: mapping.id } });
        await handleCreate(integration, event, eventId, accessToken, provider, calendarId);
      } else {
        throw error;
      }
    }
  } else {
    // No mapping exists, create a new event (happens if sync was added after event creation)
    await handleCreate(integration, event, eventId, accessToken, provider, calendarId);
  }
}

/**
 * Handle deleting an event from external calendar
 */
async function handleDelete(integration, eventId, accessToken, provider, calendarId, preDeleteMappings) {
  // Use pre-captured mappings if available, otherwise try to find in DB
  let mapping;
  if (preDeleteMappings) {
    mapping = preDeleteMappings.find(m => m.integrationId === integration.id);
  } else {
    mapping = await prisma.calendar_event_mappings.findUnique({
      where: {
        eventId_integrationId: {
          eventId,
          integrationId: integration.id,
        },
      },
    });
  }

  if (!mapping) return;

  // Delete from external calendar
  if (provider === 'google') {
    await googleService.deleteEvent(accessToken, mapping.externalEventId, calendarId);
  } else {
    await microsoftService.deleteEvent(accessToken, mapping.externalEventId);
  }

  // Delete the mapping (cascade should handle this if event is already deleted, but be safe)
  await prisma.calendar_event_mappings.delete({
    where: { id: mapping.id },
  }).catch(() => {}); // May already be deleted via cascade
}

/** Token refresh with the real database and providers (logic in tokenRefresh.js) */
const tokenDeps = {
  encrypt,
  decrypt,
  refresh: (provider, refreshToken) =>
    provider === 'google'
      ? googleService.refreshAccessToken(refreshToken)
      : microsoftService.refreshAccessToken(refreshToken),
  // Save only if no other sync has stored a newer refresh token meanwhile
  saveIfUnchanged: async (id, previousEncryptedRefreshToken, data) => {
    const { count } = await prisma.calendar_integrations.updateMany({
      where: { id, refreshToken: previousEncryptedRefreshToken },
      data,
    });
    return count === 1;
  },
  // Only if no other sync has stored a working refresh token meanwhile
  markAuthError: (id, previousEncryptedRefreshToken, message) =>
    prisma.calendar_integrations
      .updateMany({ where: { id, refreshToken: previousEncryptedRefreshToken }, data: { lastSyncError: message } })
      .catch(() => {}),
};

/**
 * Get a valid access token for an integration, refreshing if expired
 * @param {Object} integration - calendar_integrations record
 * @returns {Promise<string>} Valid access token
 */
function getValidAccessToken(integration) {
  return getValidAccessTokenWith(integration, tokenDeps);
}

/**
 * Sync all events for a project to a user's external calendars.
 * Used for the "Sync Now" button.
 *
 * @param {string} userId - User ID
 * @param {number} [projectId] - Optional project ID to limit sync
 * @param {Object} [options]
 * @param {boolean} [options.futureOnly=true] - Only sync events ending in the future
 */
export async function syncAllProjectEvents(userId, projectId, { futureOnly = true, subOrganizationIds, viewAllProjects = false } = {}) {
  // Only events of projects the caller may see (throws without an organisation)
  const SYNCABLE_STATUSES = [PROJECT_STATUS.PLANNING, PROJECT_STATUS.SCHEDULED, PROJECT_STATUS.IN_PROGRESS];
  const whereClause = buildFullSyncWhere({
    subOrganizationIds,
    viewAllProjects,
    createdBy: userId,
    projectId,
    futureOnly,
    syncableStatuses: SYNCABLE_STATUSES,
  });

  const integrations = await prisma.calendar_integrations.findMany({
    where: { userId, isActive: true },
  });

  if (integrations.length === 0) {
    return { synced: 0, errors: 0 };
  }

  // Events to sync: the caller's organisation, active project statuses
  const found = await prisma.events.findMany({
    where: whereClause,
    include: {
      project: { select: { title: true } },
      ...EVENT_NAMES,
      calendar_event_mappings: true,
    },
  });
  const events = found.map((event) => withOwnNames(event, subOrganizationIds));

  // Check for integrations with auth errors — skip them entirely
  const validIntegrations = integrations.filter(i => !hasAuthError(i));
  const skippedIntegrations = integrations.filter(i => hasAuthError(i));

  if (validIntegrations.length === 0 && skippedIntegrations.length > 0) {
    const providers = skippedIntegrations.map(i => i.provider).join(', ');
    return {
      synced: 0,
      errors: 0,
      total: 0,
      skipped: skippedIntegrations.length,
      message: `Sync was not completed. Your ${providers} calendar connection has expired — please reconnect.`,
    };
  }

  let synced = 0;
  let errors = 0;

  for (const event of events) {
    for (const integration of validIntegrations) {
      // Stop at the first refused refresh instead of retrying for every event
      if (hasAuthError(integration)) continue;
      try {
        const existingMapping = event.calendar_event_mappings.find(
          m => m.integrationId === integration.id
        );

        const accessToken = await getValidAccessToken(integration);
        const provider = integration.provider;
        const calendarId = integration.calendarId || 'primary';

        if (existingMapping) {
          // Update existing
          await handleUpdate(integration, event, event.id, accessToken, provider, calendarId);
        } else {
          // Create new
          await handleCreate(integration, event, event.id, accessToken, provider, calendarId);
        }
        synced++;
      } catch (error) {
        logFailure(`[CALENDAR_SYNC] Full sync error for event ${event.id}:`, error);
        errors++;
      }
    }
  }

  // Update last sync time only on valid integrations
  if (validIntegrations.length > 0) {
    await prisma.calendar_integrations.updateMany({
      where: { id: { in: validIntegrations.map(i => i.id) } },
      data: { lastSyncAt: new Date() },
    });
  }

  return {
    synced,
    errors,
    total: events.length,
    ...(skippedIntegrations.length > 0 && {
      skipped: skippedIntegrations.length,
      skippedProviders: skippedIntegrations.map(i => i.provider),
    }),
  };
}

/**
 * Store encrypted tokens for a new integration
 *
 * @param {string} userId - User ID
 * @param {string} provider - "google" or "microsoft"
 * @param {Object} tokens - Token data from OAuth exchange
 * @returns {Promise<Object>} Created calendar_integrations record
 */
export async function storeIntegration(userId, provider, tokens) {
  return await prisma.calendar_integrations.upsert({
    where: {
      userId_provider: { userId, provider },
    },
    update: {
      accessToken: encrypt(tokens.access_token),
      refreshToken: tokens.refresh_token ? encrypt(tokens.refresh_token) : null,
      tokenExpiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
      providerEmail: tokens.email || null,
      isActive: true,
      lastSyncError: null,
    },
    create: {
      userId,
      provider,
      accessToken: encrypt(tokens.access_token),
      refreshToken: tokens.refresh_token ? encrypt(tokens.refresh_token) : null,
      tokenExpiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
      providerEmail: tokens.email || null,
      calendarId: provider === 'google' ? 'primary' : null,
    },
  });
}

/**
 * Disconnect a calendar integration
 *
 * @param {string} userId - User ID
 * @param {number} integrationId - Integration record ID
 */
export async function disconnectIntegration(userId, integrationId) {
  // Verify ownership
  const integration = await prisma.calendar_integrations.findFirst({
    where: { id: integrationId, userId },
  });

  if (!integration) {
    throw new Error('Integration not found');
  }

  // Delete all event mappings for this integration
  await prisma.calendar_event_mappings.deleteMany({
    where: { integrationId },
  });

  // Deactivate the integration
  await prisma.calendar_integrations.update({
    where: { id: integrationId },
    data: { isActive: false },
  });

}
