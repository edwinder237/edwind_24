import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import { setAgendaData } from '../reducers/project/agenda';
import { setSettingsData } from '../reducers/project/settings';
import {
  participantsReceived,
  participantsUpserted,
  participantAdded,
  participantRemoved,
  participantsManyRemoved,
  participantUpdated,
  updateMetadata
} from '../entities/participantsSlice';
import {
  groupsReceived,
  groupsUpserted,
  groupAdded,
  groupUpdated,
  groupRemoved
} from '../entities/groupsSlice';
import {
  eventsReceived,
  eventsUpserted,
  eventAdded,
  eventUpdated,
  eventRemoved
} from '../entities/eventsSlice';
import { needsAnalysisReceived } from '../entities/needsAnalysisSlice';
import { isProjectOnScreen } from '../projectOnScreen';
import { PARTICIPANT_STATUS } from 'constants/index';
import { likeTheAppsAxios } from './likeTheAppsAxios';

// ==============================|| WHAT A CHANGE REFRESHES ||============================== //
//
// Every answer about a project carries the project's ID on its tags, and a change names its own project
// and the answers that show what it changed. A change that doesn't know its project names the answers of
// every project: too wide rather than too narrow. A person's own details ('Participant') are always
// refreshed everywhere, because a person can be in several projects.

const of = (projectId, ...types) => types.map((type) => (projectId ? { type, id: Number(projectId) } : { type }));

/** Who is in which session: the agenda, the checklist's counts of people and the groups' completion */
const sessions = (projectId) => of(projectId, 'ProjectAgenda', 'ChecklistProgress', 'Attendance');

/** Who is in which group, which also decides who is in the group's sessions */
const members = (projectId) => [...sessions(projectId), ...of(projectId, 'ProjectParticipants')];

/** Who is in the project */
const people = (projectId) => [...members(projectId), ...of(projectId, 'ProjectAssessments')];

/**
 * HOW OLD AN ANSWER MAY BE
 * A change made on this screen refreshes what shows it (above). What a colleague changed is seen when
 * a tab is opened: an answer older than this, in seconds, is then asked for again, a newer one is not.
 */
export const TAB_ASKS_AFTER = 60;

/**
 * RTK Query API for Project Management
 * Centralized sync layer for all project-related operations
 */
export const projectApi = createApi({
  reducerPath: 'projectApi',
  // A saved change asks again what it names at once, also while another, slow question is on its way (the
  // default, 'delayed', waits for every running question first: tests/unit/askedAgainAfterChange.test.mjs).
  // Its own question, if running, is asked again once its answer is in, either way.
  invalidationBehavior: 'immediately',
  baseQuery: likeTheAppsAxios(fetchBaseQuery({ 
    baseUrl: '/api/',
    // Two minutes, as the app's axios waits
    timeout: 120000,
    prepareHeaders: (headers) => {
      // Add any auth headers here if needed
      headers.set('content-type', 'application/json');
      return headers;
    },
  }), {
    // How many screens still show this answer, as the cache's middleware counts them
    subscribers: (api) => api.dispatch(projectApi.util.getMiddlewareState())?.getSubscriptionCount(api.queryCacheKey) ?? 0
  }),
  
  // Define entity types for cache invalidation
  tagTypes: [
    'Project',
    'ProjectAgenda',
    'ProjectSettings',
    'ProjectParticipants',
    'Participant',
    'GroupCurriculum',
    'Attendance',
    'Progress',
    'Checklist',
    'ChecklistProgress',
    'Assessment',
    'ParticipantScores',
    'AssessmentAttempts',
    'ProjectAssessments',
    'DailyNotes',
    'CurriculumSurvey',
    'Curriculum',
    'NeedsAnalysis',
    'ParticipantRoles'
  ],
  
  endpoints: (builder) => ({
    // ==============================|| AGENDA QUERIES ||============================== //
    
    /**
     * Fetch comprehensive project agenda data
     * Replaces: fetchProjectAgenda action
     */
    getProjectAgenda: builder.query({
      query: (projectId) => ({
        url: 'projects/fetchProjectAgenda',
        method: 'POST',
        body: { projectId }
      }),
      providesTags: (_, __, projectId) => [...of(projectId, 'ProjectAgenda', 'Project'), 'Participant'],
      // Transform response to match expected format
      transformResponse: (response) => {
        if (response.success) {
          return response.data;
        }
        throw new Error(response.error || 'Failed to fetch project agenda');
      },
      // Normalize entities on successful query
      async onQueryStarted(projectId, { dispatch, queryFulfilled, getState }) {
        try {
          const { data } = await queryFulfilled;
          if (!isProjectOnScreen(getState(), projectId)) return;

          // Sync to Redux agenda store for components that still read from there
          if (data) {
            dispatch(setAgendaData(data));
          }

          // NOTE: Participants are NOT normalized here
          // They should be fetched via getProjectParticipants query (primary source)
          // Agenda reads participants from normalized entities store

          // Replace entity stores with this project's data (setAll clears old + sets new)
          dispatch(groupsReceived(data?.groups || []));

          const eventsWithProjectId = (data?.events || []).map(event => ({
            ...event,
            projectId: parseInt(projectId)
          }));
          dispatch(eventsReceived(eventsWithProjectId));
        } catch (error) {
          console.error('Failed to normalize entities:', error);
        }
      },
      // Cache for 5 minutes
      keepUnusedDataFor: 300,
    }),

    /**
     * Fetch project settings
     */
    getProjectSettings: builder.query({
      query: (projectId) => ({
        url: 'projects/fetchProjectSettings',
        method: 'POST',
        body: { projectId }
      }),
      providesTags: (_, __, projectId) => of(projectId, 'ProjectSettings', 'Project'),
      transformResponse: (response) => {
        if (response.success) {
          return response.data;
        }
        throw new Error(response.error || 'Failed to fetch project settings');
      },
      async onQueryStarted(projectId, { dispatch, queryFulfilled, getState }) {
        try {
          const { data } = await queryFulfilled;
          if (data && isProjectOnScreen(getState(), projectId)) {
            // Sync to Redux store for components that still read from there
            dispatch(setSettingsData({ data }));
          }
        } catch (error) {
          console.error('Failed to fetch project settings:', error);
        }
      },
      keepUnusedDataFor: 600,
    }),

    /**
     * Update project settings
     * CQRS: Command for updating project schedule and configuration
     */
    updateProjectSettings: builder.mutation({
      query: ({ projectId, ...settings }) => ({
        url: 'projects/update-project-settings',
        method: 'PUT',
        body: { projectId, ...settings }
      }),
      // After a refusal nothing is asked again: the settings tab keeps what was typed
      invalidatesTags: (_, error, { projectId }) => (error ? [] : of(projectId, 'ProjectSettings', 'ProjectAgenda')),
      async onQueryStarted({ projectId, ...settings }, { dispatch, queryFulfilled, getState }) {
        try {
          const { data } = await queryFulfilled;

          // Sync to Redux store for components that still read from there
          if (data?.settings && isProjectOnScreen(getState(), projectId)) {
            dispatch(setSettingsData({ data: { settings: data.settings } }));
          }

          // Publish domain event for cross-component communication
          if (typeof window !== 'undefined' && window.eventBus) {
            window.eventBus.publish('settings.updated', {
              projectId,
              settings: data.settings,
              updatedFields: Object.keys(settings)
            });
          }
        } catch {
          // The command says why
        }
      }
    }),

    // ==============================|| PARTICIPANTS QUERIES ||============================== //

    /**
     * Fetch project participants (dedicated query for participants table)
     * CQRS: Separate read model for participant management
     */
    getProjectParticipants: builder.query({
      query: (projectId) => ({
        url: 'projects/fetchParticipantsDetails',
        method: 'POST',
        body: { projectId }
      }),
      providesTags: (_, __, projectId) => [...of(projectId, 'ProjectParticipants', 'Project'), 'Participant'],
      // Transform response to ensure consistent format
      transformResponse: (response) => {
        // fetchParticipantsDetails returns array directly, not wrapped in success object
        return Array.isArray(response) ? response : [];
      },
      // Normalize participants into entity store on successful query
      async onQueryStarted(projectId, { dispatch, queryFulfilled, getState }) {
        try {
          const { data: participants } = await queryFulfilled;
          if (!isProjectOnScreen(getState(), projectId)) return;

          // Filter out invalid entries (where participant is null/undefined)
          const validParticipants = participants?.filter(p => p && p.participant) || [];

          // Replace entity store with this project's participants (setAll clears old + sets new)
          dispatch(participantsReceived(validParticipants));
          dispatch(updateMetadata({
            projectId,
            totalCount: validParticipants.length,
            lastFetch: new Date().toISOString()
          }));
        } catch (error) {
          console.error('Failed to normalize participants:', error);
        }
      },
      // Cache for 10 minutes - same as other project queries
      // This prevents refetching when drawer opens/closes
      keepUnusedDataFor: 600,
    }),

    /**
     * Fetch training recipient participants (CQRS Read Model)
     * Returns all participants from a training recipient that can be added to project
     * Filters out participants already enrolled if projectId is provided
     */
    getTrainingRecipientParticipants: builder.query({
      query: ({ trainingRecipientId, projectId }) => ({
        url: 'training-recipients/fetch-participants',
        method: 'GET',
        params: { trainingRecipientId, projectId }
      }),
      providesTags: (_, __, { projectId }) => [...of(projectId, 'ProjectParticipants', 'Project'), 'Participant'],
      // Transform response to ensure consistent format
      transformResponse: (response) => {
        if (response.success) {
          return response.participants || [];
        }
        return [];
      },
      transformErrorResponse: (error) => {
        return error;
      },
      // Cache for 5 minutes - available participants may change
      keepUnusedDataFor: 300,
    }),

    // ==============================|| GROUPS QUERIES ||============================== //

    /**
     * Fetch project groups (dedicated query for groups management)
     * CQRS: Separate read model for group management with participants and curriculums
     */
    getGroupsDetails: builder.query({
      query: (projectId) => ({
        url: 'projects/fetchGroupsDetails',
        method: 'POST',
        body: { projectId }
      }),
      providesTags: (_, __, projectId) => [...of(projectId, 'ProjectAgenda', 'ProjectParticipants', 'Project'), 'Participant'],
      // Transform response to ensure consistent format
      transformResponse: (response) => {
        // fetchGroupsDetails returns array directly
        return Array.isArray(response) ? response : [];
      },
      // Normalize groups into entity store on successful query
      async onQueryStarted(projectId, { dispatch, queryFulfilled, getState }) {
        try {
          const { data: groups } = await queryFulfilled;
          if (!isProjectOnScreen(getState(), projectId)) return;

          // Filter out invalid entries
          const validGroups = groups?.filter(g => g && g.id) || [];

          // Replace entity store with this project's groups
          dispatch(groupsReceived(validGroups));
        } catch (error) {
          console.error('Failed to normalize groups:', error);
        }
      },
      // Cache for 10 minutes - same as other project queries
      keepUnusedDataFor: 600,
    }),

    // ==============================|| ATTENDANCE MUTATIONS ||============================== //

    /**
     * Update participant attendance status
     * Replaces: updateAttendanceStatus action
     */
    updateAttendanceStatus: builder.mutation({
      query: ({ eventId, participantId, attendance_status }) => ({
        url: 'projects/updateAttendanceStatus',
        method: 'POST',
        body: { eventId, participantId, attendance_status }
      }),
      // Invalidate related cache entries
      invalidatesTags: (_, __, { projectId }) => of(projectId, 'ProjectAgenda', 'Attendance'),
      // Optimistic update
      onQueryStarted: async ({ eventId, participantId, attendance_status, projectId }, { dispatch, queryFulfilled }) => {
        if (projectId) {
          // Optimistically update the cache
          const patchResult = dispatch(
            projectApi.util.updateQueryData('getProjectAgenda', projectId, (draft) => {
              const event = draft.events?.find(e => e.id === eventId);
              if (event) {
                const attendee = event.event_attendees?.find(
                  a => a.enrollee?.id === participantId || a.enrolleeId === participantId
                );
                if (attendee) {
                  attendee.attendance_status = attendance_status;
                }
              }
            })
          );

          try {
            await queryFulfilled;
            // RTK Query will automatically refetch due to invalidatesTags
          } catch {
            // Revert optimistic update on failure
            patchResult.undo();
          }
        }
      },
    }),

    /**
     * Add participant to event
     * Replaces: addEventParticipant action
     */
    addEventParticipant: builder.mutation({
      query: ({ eventId, participantId, attendance_status = 'scheduled' }) => ({
        url: 'projects/addEventParticipant',
        method: 'POST',
        body: { eventId, participantId, attendance_status }
      }),
      invalidatesTags: (_, __, { projectId }) => sessions(projectId),
      onQueryStarted: async (_, { dispatch, queryFulfilled }) => {
        try {
          await queryFulfilled;
          // RTK Query will automatically refetch due to invalidatesTags
        } catch (error) {
          console.error('Failed to add event participant:', error);
        }
      },
    }),

    /**
     * Remove participant from event
     * Replaces: removeEventParticipant action
     */
    removeEventParticipant: builder.mutation({
      query: ({ eventId, participantId }) => ({
        url: 'projects/removeEventParticipant',
        method: 'POST',
        body: { eventId, participantId }
      }),
      invalidatesTags: (_, __, { projectId }) => sessions(projectId),
    }),

    /**
     * Move participant between events
     * Removes from source event and adds to target event
     */
    moveParticipantBetweenEvents: builder.mutation({
      query: ({ participantId, fromEventId, toEventId, projectId }) => ({
        url: 'projects/move-participant-between-events',
        method: 'POST',
        body: { participantId, fromEventId, toEventId, projectId }
      }),
      invalidatesTags: (_, __, { projectId }) => sessions(projectId),
      // Optimistic update for immediate UI feedback
      onQueryStarted: async ({ participantId, fromEventId, toEventId, projectId }, { dispatch, queryFulfilled }) => {
        try {
          await queryFulfilled;
        } catch (error) {
          console.error('Failed to move participant between events:', error);
        }
      }
    }),

    /**
     * Add group to event
     * Replaces: addEventGroup action
     */
    addEventGroup: builder.mutation({
      query: ({ eventId, groupId, projectId }) => ({
        url: 'projects/addEventGroup',
        method: 'POST',
        body: { eventId, groupId, projectId }
      }),
      invalidatesTags: (_, __, { projectId }) => sessions(projectId),
      // Force refetch of project agenda to ensure UI updates
      onQueryStarted: async ({ eventId, groupId, projectId }, { dispatch, queryFulfilled }) => {
        try {
          await queryFulfilled;
          // RTK Query will automatically refetch due to invalidatesTags
        } catch (error) {
          console.error('Failed to add group to event:', error);
        }
      }
    }),

    // ==============================|| GROUP MANAGEMENT ||============================== //
    
    /**
     * Move participant between groups
     * ENHANCED WITH CASCADE: Updates event enrollment based on new/old group assignments
     */
    moveParticipantToGroup: builder.mutation({
      query: ({ participantId, fromGroupId, toGroupId, projectId }) => ({
        url: 'projects/move-participant-between-groups',
        method: 'POST',
        body: { participantId, fromGroupId, toGroupId, projectId, cascadeToEvents: true }
      }),
      invalidatesTags: (_, __, { projectId }) => members(projectId),
      async onQueryStarted(args, { dispatch, queryFulfilled, getState }) {
        try {
          const { data } = await queryFulfilled;
          if (!getState().groups.entities[args.toGroupId ?? args.fromGroupId]) return; // Another project is on screen by now

          // Update groups in normalized store
          if (args.fromGroupId) {
            dispatch(groupsUpserted([{
              id: args.fromGroupId,
              participants: [] // Will be refreshed by invalidation
            }]));
          }
          if (args.toGroupId && data?.participant) {
            dispatch(groupsUpserted([{
              id: args.toGroupId,
              participants: [data.participant]
            }]));
          }

          // Update events in normalized store if returned
          if (data?.affectedEvents && data.affectedEvents.length > 0) {
            dispatch(eventsUpserted(data.affectedEvents));
          }
        } catch (error) {
          console.error('Failed to move participant between groups:', error);
        }
      }
    }),

    /**
     * Add participant to group
     * ENHANCED WITH CASCADE: Also adds participant to events where group is assigned
     */
    addParticipantToGroup: builder.mutation({
      query: ({ projectId, groupId, participantId }) => ({
        url: 'projects/add-participant-to-group',
        method: 'POST',
        body: { projectId, groupId, participantId, cascadeToEvents: true }
      }),
      invalidatesTags: (_, __, { projectId }) => members(projectId),
      async onQueryStarted({ groupId }, { dispatch, queryFulfilled, getState }) {
        try {
          const { data } = await queryFulfilled;
          if (!getState().groups.entities[groupId]) return; // Another project is on screen by now

          // Update normalized entities
          if (data?.participant) {
            // Add participant to group in normalized store
            dispatch(groupsUpserted([{
              id: groupId,
              participants: data.participant ? [data.participant] : []
            }]));
          }

          // If group is assigned to events, participant was cascaded to those events
          if (data?.affectedEvents && data.affectedEvents.length > 0) {
            // Update events in normalized store
            if (data.affectedEvents.length > 0) {
              dispatch(eventsUpserted(data.affectedEvents));
            }
          }
        } catch (error) {
          console.error('Failed to add participant to group:', error);
        }
      }
    }),

    /**
     * Remove participant from group
     * ENHANCED WITH CASCADE: Removes participant from events if they're no longer in any assigned group
     */
    removeParticipantFromGroup: builder.mutation({
      query: ({ groupId, participantId, projectId }) => ({
        url: 'projects/remove-participant-from-group',
        method: 'POST',
        body: { groupId, participantId, projectId, cascadeToEvents: true }
      }),
      invalidatesTags: (_, __, { projectId }) => members(projectId),
      async onQueryStarted({ groupId }, { dispatch, queryFulfilled, getState }) {
        try {
          const { data } = await queryFulfilled;
          if (!getState().groups.entities[groupId]) return; // Another project is on screen by now

          // Update normalized entities
          dispatch(groupsUpserted([{
            id: groupId,
            participants: [] // Will be refreshed by invalidation
          }]));

          // If participant was removed from events, cascade
          if (data?.eventsToRemoveFrom && data.eventsToRemoveFrom.length > 0) {
            // Update events in normalized store
            if (data.affectedEvents && data.affectedEvents.length > 0) {
              dispatch(eventsUpserted(data.affectedEvents));
            }
          }
        } catch (error) {
          console.error('Failed to remove participant from group:', error);
        }
      }
    }),

    // ==============================|| PROGRESS TRACKING ||============================== //
    
    /**
     * Get event progress
     * Replaces: getEventProgress action
     */
    getEventProgress: builder.query({
      query: (eventId) => ({
        url: 'events/get-progress',
        method: 'GET',
        params: { eventId }
      }),
      providesTags: (_, __, eventId) => [
        { type: 'Progress', id: eventId }
      ],
    }),

    /**
     * Save module progress
     * Replaces: saveModuleProgress action
     */
    saveModuleProgress: builder.mutation({
      query: ({ eventId, moduleId, activityIds, completed }) => ({
        url: 'events/save-module-progress',
        method: 'POST',
        body: { eventId, moduleId, activityIds, completed }
      }),
      invalidatesTags: (_, __, { eventId }) => [
        { type: 'Progress', id: eventId }
      ],
    }),

    /**
     * Reset module progress
     * Replaces: resetModuleProgress action
     */
    resetModuleProgress: builder.mutation({
      query: ({ eventId, moduleId }) => ({
        url: 'events/reset-module-progress',
        method: 'POST',
        body: { eventId, moduleId }
      }),
      invalidatesTags: (_, __, { eventId }) => [
        { type: 'Progress', id: eventId }
      ],
    }),

    // ==============================|| EVENT MUTATIONS ||============================== //
    
    /**
     * Create new event
     */
    createEvent: builder.mutation({
      query: ({ projectId, eventData, events = [] }) => ({
        url: 'calendar/db-create-event',
        method: 'POST',
        body: {
          newEvent: eventData,
          events: events,
          projectId: projectId
        }
      }),
      invalidatesTags: (_, __, { projectId }) => sessions(projectId),
      onQueryStarted: async ({ projectId }, { dispatch, queryFulfilled, getState }) => {
        try {
          const { data } = await queryFulfilled;

          // Add event to normalized store
          if (data?.event && isProjectOnScreen(getState(), projectId)) {
            dispatch(eventAdded(data.event));
          }

          // RTK Query will automatically refetch due to invalidatesTags
        } catch (error) {
          console.error('Failed to create event:', error);
        }
      },
    }),
    
    /**
     * Copy a session to another time. The server reads everything else from the session itself.
     */
    duplicateEvent: builder.mutation({
      query: ({ eventId, start, end }) => ({
        url: 'events/duplicate',
        method: 'POST',
        body: { eventId, start, end }
      }),
      invalidatesTags: (_, __, { projectId }) => sessions(projectId),
    }),

    /**
     * Update event
     */
    updateEvent: builder.mutation({
      query: ({ eventId, updates, projectId }) => ({
        url: 'calendar/db-update-event',
        method: 'POST',
        body: { 
          eventId: eventId,
          event: {
            id: eventId,
            ...updates,
            projectId
          }
        }
      }),
      invalidatesTags: (_, __, { projectId }) => sessions(projectId),
      onQueryStarted: async ({ eventId, updates }, { dispatch, queryFulfilled }) => {
        try {
          await queryFulfilled;

          // Update event in normalized store
          dispatch(eventUpdated({ id: eventId, changes: updates }));

          // RTK Query will automatically refetch due to invalidatesTags
        } catch (error) {
          console.error('Failed to update event:', error);
        }
      },
    }),
    
    /**
     * Delete event
     */
    deleteEvent: builder.mutation({
      query: ({ eventId, projectId }) => ({
        url: 'calendar/db-delete-event',
        method: 'POST',
        body: { eventId, projectId }
      }),
      invalidatesTags: (_, __, { projectId }) => sessions(projectId),
      onQueryStarted: async ({ eventId }, { dispatch, queryFulfilled }) => {
        try {
          await queryFulfilled;

          // Remove event from normalized store
          dispatch(eventRemoved(eventId));

          // RTK Query will automatically refetch due to invalidateTags
        } catch (error) {
          console.error('Failed to delete event:', error);
        }
      },
    }),
    
    /**
     * Import curriculum schedule
     */
    importCurriculumSchedule: builder.mutation({
      query: ({ projectId, curriculumId, scheduleData }) => ({
        url: 'projects/import-curriculum-schedule',
        method: 'POST',
        body: { projectId, curriculumId, scheduleData }
      }),
      invalidatesTags: (_, __, { projectId }) => [...sessions(projectId), ...of(projectId, 'ProjectSettings')],
      onQueryStarted: async ({ projectId }, { dispatch, queryFulfilled, getState }) => {
        try {
          const { data } = await queryFulfilled;

          // Add multiple events to normalized store
          if (data?.events && data.events.length > 0 && isProjectOnScreen(getState(), projectId)) {
            dispatch(eventsUpserted(data.events));
          }

          // RTK Query will automatically refetch due to invalidatesTags
        } catch (error) {
          console.error('Failed to import curriculum schedule:', error);
        }
      },
    }),

    // ==============================|| GROUP MUTATIONS ||============================== //
    
    /**
     * Add new group to project
     */
    addGroup: builder.mutation({
      query: ({ projectId, groupData }) => ({
        url: 'projects/add-group',
        method: 'POST',
        body: { projectId, newGroup: groupData }
      }),
      invalidatesTags: (_, __, { projectId }) => of(projectId, 'ProjectAgenda', 'ProjectParticipants'),
      onQueryStarted: async ({ projectId, groupData }, { dispatch, queryFulfilled, getState }) => {
        try {
          const { data } = await queryFulfilled;

          // Add group to normalized store
          if (data?.group && isProjectOnScreen(getState(), projectId)) {
            dispatch(groupAdded(data.group));
          }

          // RTK Query will automatically refetch due to invalidatesTags
        } catch (error) {
          console.error('[RTK Query] addGroup failed:', error);
        }
      },
    }),
    
    /**
     * Update group details
     */
    updateGroup: builder.mutation({
      query: ({ groupId, updates, projectId }) => ({
        url: 'projects/update-group',
        method: 'POST',
        body: { groupId, updates, projectId }
      }),
      invalidatesTags: (_, __, { projectId }) => of(projectId, 'ProjectAgenda', 'ProjectParticipants'),
      onQueryStarted: async ({ groupId, updates }, { dispatch, queryFulfilled, getState }) => {
        try {
          await queryFulfilled;
          
          // Update group in normalized store
          dispatch(groupUpdated({ id: groupId, changes: updates }));
          
          // RTK Query will automatically refetch due to invalidatesTags
        } catch (error) {
          console.error('Failed to update group:', error);
        }
      },
    }),
    
    /**
     * Remove group from project
     */
    removeGroup: builder.mutation({
      query: ({ projectId, groupId }) => ({
        url: 'projects/remove-group',
        method: 'POST',
        body: { projectId, groupId }
      }),
      invalidatesTags: (_, __, { projectId, groupId }) => [...members(projectId), { type: 'GroupCurriculum', id: groupId }],
      onQueryStarted: async ({ groupId }, { dispatch, queryFulfilled, getState }) => {
        try {
          await queryFulfilled;
          
          // Remove group from normalized store
          dispatch(groupRemoved(groupId));

          // RTK Query will automatically refetch due to invalidatesTags
        } catch (error) {
          console.error('Failed to remove group:', error);
        }
      },
    }),

    /**
     * Get group curriculums with course details and completion data
     * CQRS: Read model for group curriculum management
     */
    getGroupCurriculums: builder.query({
      query: ({ groupId }) => ({
        url: `groups/fetch-group-curriculums?groupId=${groupId}`,
        method: 'GET'
      }),
      providesTags: (result, __, { groupId }) => [
        { type: 'GroupCurriculum', id: groupId },
        // How much of each course the group's people completed
        ...of(result?.group?.project?.id, 'Attendance')
      ],
      // Cache for 5 minutes
      keepUnusedDataFor: 300
    }),

    /**
     * Assign curriculum to group
     * Affects expected modules for events where group is enrolled
     */
    assignCurriculumToGroup: builder.mutation({
      query: ({ groupId, curriculumId, projectId }) => ({
        url: 'projects/assign-curriculum-to-group',
        method: 'POST',
        body: { groupId, curriculumId, projectId }
      }),
      invalidatesTags: (_, __, { groupId, projectId }) => [...of(projectId, 'ProjectAgenda'), { type: 'GroupCurriculum', id: groupId }],
      async onQueryStarted({ groupId }, { dispatch, queryFulfilled, getState }) {
        try {
          const { data } = await queryFulfilled;
          if (!getState().groups.entities[groupId]) return; // Another project is on screen by now

          // Update group in normalized store with new curriculum
          if (data?.curriculum) {
            dispatch(groupsUpserted([{
              id: groupId,
              curriculums: [data.curriculum]
            }]));
          }

        } catch (error) {
          console.error('Failed to assign curriculum to group:', error);
        }
      }
    }),

    /**
     * Remove curriculum from group
     */
    removeCurriculumFromGroup: builder.mutation({
      query: ({ groupId, curriculumId, projectId }) => ({
        url: 'projects/remove-curriculum-from-group',
        method: 'POST',
        body: { groupId, curriculumId, projectId }
      }),
      invalidatesTags: (_, __, { groupId, projectId }) => [...of(projectId, 'ProjectAgenda'), { type: 'GroupCurriculum', id: groupId }],
      async onQueryStarted({ groupId }, { dispatch, queryFulfilled, getState }) {
        try {
          await queryFulfilled;
          if (!getState().groups.entities[groupId]) return; // Another project is on screen by now

          // Update group in normalized store
          dispatch(groupsUpserted([{
            id: groupId,
            curriculums: [] // Will be refreshed by invalidation
          }]));

        } catch (error) {
          console.error('Failed to remove curriculum from group:', error);
        }
      }
    }),

    /**
     * Clear progress cache for groups
     */
    clearProgressCache: builder.mutation({
      query: (projectId) => ({
        url: 'groups/clear-progress-cache',
        method: 'POST',
        body: { projectId }
      }),
      invalidatesTags: (_, __, projectId) => of(projectId, 'ProjectAgenda', 'Attendance'),
    }),
    
    // ==============================|| BULK OPERATIONS ||============================== //
    
    /**
     * Add multiple participants and groups to event
     * Custom bulk operation for better performance
     */
    addEventParticipantsAndGroups: builder.mutation({
      query: ({ eventId, participants = [], groups = [], projectId }) => ({
        url: 'projects/addEventParticipantsAndGroups',
        method: 'POST',
        body: { eventId, participants, groups, projectId }
      }),
      invalidatesTags: (_, __, { projectId }) => sessions(projectId),
    }),

    // ==============================|| PROJECT MANAGEMENT ||============================== //
    
    /**
     * Update project
     */
    updateProject: builder.mutation({
      query: ({ projectId, ...updates }) => ({
        url: 'projects/updateProject',
        method: 'PUT',
        body: { id: projectId, ...updates }
      }),
      invalidatesTags: (_, error, { projectId }) => (error ? [] : of(projectId, 'Project')),
    }),

    /**
     * Delete project
     */
    deleteProject: builder.mutation({
      query: ({ projectId }) => ({
        url: 'projects/db-delete-project',
        method: 'POST',
        body: { projectCUID: projectId }
      }),
      invalidatesTags: (_, __, { projectId }) => [
        { type: 'Project', id: projectId },
        'ProjectAgenda'
      ],
    }),

    /**
     * Fetch single project
     * For backward compatibility with existing code
     */
    getSingleProject: builder.query({
      query: (projectId) => ({
        url: 'projects/fetchSingleProject',
        method: 'POST',
        body: { projectId }
      }),
      providesTags: (_, __, projectId) => [
        { type: 'Project', id: projectId }
      ],
    }),

    // ==============================|| PARTICIPANT MANAGEMENT ||============================== //
    
    /**
     * Add single participant to project
     */
    addParticipant: builder.mutation({
      query: ({ projectId, participantData }) => ({
        url: 'projects/db-create-project_participant',
        method: 'POST',
        body: { projectId, newParticipant: participantData }
      }),
      transformResponse: (response) => {
        // Handle API response properly - don't throw on success: false
        // Let the component handle this in onQueryStarted
        return response;
      },
      invalidatesTags: (_, __, { projectId }) => people(projectId),
      onQueryStarted: async ({ projectId }, { dispatch, queryFulfilled, getState }) => {
        try {
          const { data } = await queryFulfilled;

          // Check if the API operation was successful
          if (data?.success === true) {
            // Immediately add participant to normalized entities store for instant UI update
            // Use projectParticipant which is the enrollment record with nested participant data
            // This matches the structure returned by getProjectParticipants
            if (data.projectParticipant && isProjectOnScreen(getState(), projectId)) {
              dispatch(participantAdded(data.projectParticipant));

              // Update metadata count
              const currentState = getState();
              const currentCount = currentState.participants?.metadata?.totalCount || 0;
              dispatch(updateMetadata({
                projectId: parseInt(projectId),
                totalCount: currentCount + 1,
                lastFetch: new Date().toISOString()
              }));
            }
            // RTK Query will also refetch due to invalidatesTags for full sync
          } else if (data?.success === false) {
            // Handle API-level errors (like participant already exists)
            throw new Error(data.message || data.error || 'Failed to add participant');
          }
        } catch (error) {
          // The caller gets the error itself; thrown again here, nobody would catch it
          console.error('Failed to add participant:', error);
        }
      },
    }),

    /**
     * Add multiple participants to project
     */
    addMultipleParticipants: builder.mutation({
      query: ({ projectId, participants }) => ({
        url: 'projects/db-create-multiple-participants',
        method: 'POST',
        body: { projectId, newParticipants: participants }
      }),
      invalidatesTags: (_, __, { projectId }) => people(projectId),
      onQueryStarted: async (_, { dispatch, queryFulfilled, getState }) => {
        try {
          await queryFulfilled;
          // RTK Query will automatically refetch due to invalidatesTags
        } catch (error) {
          console.error('Failed to add multiple participants:', error);
        }
      },
    }),

    /**
     * Update participant
     * Uses the database-backed endpoint to persist changes
     */
    updateParticipant: builder.mutation({
      query: ({ participantId, updates }) => ({
        url: 'participants/updateParticipant',
        method: 'POST',
        body: { participantId, updates }
      }),
      invalidatesTags: ['Participant'],
      onQueryStarted: async ({ participantId, updates, projectId }, { dispatch, queryFulfilled, getState }) => {
        try {
          const { data } = await queryFulfilled;

          // Find the project_participants entity ID from the normalized store
          const state = getState();
          const allParticipants = state.participants?.entities || {};
          const projectParticipantEntry = Object.values(allParticipants).find(
            pp => pp.participant?.id === participantId
          );

          if (projectParticipantEntry && data?.participant) {
            // Update the normalized entity with the new participant data
            dispatch(participantUpdated({
              id: projectParticipantEntry.id, // Use project_participants.id
              changes: {
                participant: data.participant // Update nested participant object
              }
            }));
          }
        } catch (error) {
          console.error('Failed to update participant:', error);
        }
      },
    }),

    /**
     * Remove single participant from project
     */
    removeParticipant: builder.mutation({
      query: ({ participantId }) => ({
        url: 'projects/db-delete-project_participant',
        method: 'POST',
        body: { participantId }
      }),
      invalidatesTags: (_, __, { projectId }) => people(projectId),
      onQueryStarted: async ({ participantId }, { dispatch, queryFulfilled, getState }) => {
        try {
          await queryFulfilled;
          
          // Remove participant from normalized store
          dispatch(participantRemoved(participantId));
          
          // RTK Query will automatically refetch due to invalidatesTags
        } catch (error) {
          console.error('Failed to remove participant:', error);
        }
      },
    }),

    /**
     * Terminate somebody: their status and their leaving the project, in one request. Both are saved, or neither
     */
    terminateParticipant: builder.mutation({
      query: ({ personId, projectId }) => ({
        url: 'participants/updateParticipant',
        method: 'POST',
        body: { participantId: personId, updates: { participantStatus: PARTICIPANT_STATUS.TERMINATED }, projectId }
      }),
      invalidatesTags: (_, __, { projectId }) => people(projectId),
      onQueryStarted: ({ participantId }, { dispatch, queryFulfilled }) => {
        queryFulfilled.then(() => dispatch(participantRemoved(participantId)), () => {}); // refused: the caller says why
      },
    }),

    /**
     * Remove multiple participants from project
     */
    removeMultipleParticipants: builder.mutation({
      query: ({ projectId, participantIds }) => ({
        url: 'projects/db-delete-many-project_participant',
        method: 'POST',
        body: { projectId, participantIds }
      }),
      invalidatesTags: (_, __, { projectId }) => people(projectId),
      onQueryStarted: async ({ participantIds }, { dispatch, queryFulfilled, getState }) => {
        try {
          await queryFulfilled;

          // Immediately remove participants from normalized store
          if (participantIds && participantIds.length > 0) {
            dispatch(participantsManyRemoved(participantIds));
          }

          // RTK Query will automatically refetch due to invalidatesTags
        } catch (error) {
          console.error('Failed to remove multiple participants:', error);
        }
      },
    }),

    /**
     * Import participants from CSV
     */
    importParticipantsFromCSV: builder.mutation({
      query: ({ projectId, participants }) => ({
        url: 'participants/import-csv',
        method: 'POST',
        body: { projectId, participants }
      }),
      invalidatesTags: (_, __, { projectId }) => [...people(projectId), 'Participant'],
      onQueryStarted: async (_, { dispatch, queryFulfilled, getState }) => {
        try {
          await queryFulfilled;
          // RTK Query will automatically refetch due to invalidatesTags
        } catch (error) {
          console.error('Failed to import participants from CSV:', error);
        }
      },
    }),

    /**
     * Bulk assign role to multiple participants
     */
    bulkAssignRole: builder.mutation({
      query: ({ participantIds, roleId }) => ({
        url: 'participants/bulk-assign-role',
        method: 'POST',
        body: { participantIds, roleId }
      }),
      invalidatesTags: ['Participant'],
      onQueryStarted: async ({ participantIds, roleId }, { dispatch, queryFulfilled }) => {
        try {
          const { data } = await queryFulfilled;

          // Update participants in normalized store with new role data
          if (data?.participants) {
            data.participants.forEach(participant => {
              dispatch(participantUpdated({
                id: participant.id,
                changes: { role: participant.role }
              }));
            });
          }
        } catch (error) {
          console.error('Failed to bulk assign role:', error);
        }
      },
    }),

    /**
     * Bulk assign participants to a group
     */
    bulkAssignGroup: builder.mutation({
      query: ({ participantIds, groupId, projectId }) => ({
        url: 'participants/bulk-assign-group',
        method: 'POST',
        body: { participantIds, groupId, projectId }
      }),
      invalidatesTags: (_, __, { projectId }) => members(projectId),
    }),

    /**
     * Mark participant as "not needed" for all events of a course
     * Creates event_attendees records with attendance_status = 'not_needed'
     * Action can be 'mark' (add not_needed) or 'unmark' (remove not_needed)
     */
    markParticipantNotNeeded: builder.mutation({
      query: ({ courseId, enrolleeId, projectId, action = 'mark' }) => ({
        url: 'projects/markParticipantNotNeeded',
        method: 'POST',
        body: { courseId, enrolleeId, projectId, action }
      }),
      invalidatesTags: (_, __, { projectId }) => sessions(projectId),
      onQueryStarted: async ({ projectId }, { dispatch, queryFulfilled }) => {
        try {
          await queryFulfilled;
        } catch (error) {
          console.error('Failed to mark participant as not needed:', error);
        }
      }
    }),

    // ==============================|| ROLES ||============================== //

    /**
     * Fetch available roles for a project
     * Used by role dropdown selectors
     */
    getAvailableRoles: builder.query({
      query: (projectId) => ({
        url: `projects/available-roles?projectId=${projectId}`,
        method: 'GET',
      }),
      // A role added, renamed or deleted on the configuration page names 'ParticipantRoles': this list follows it
      providesTags: (_, __, projectId) => [
        { type: 'Project', id: projectId },
        'ParticipantRoles'
      ],
      transformResponse: (response) => {
        if (response.success && response.roles) {
          return response.roles;
        }
        return [];
      },
      // Cache for 10 minutes - roles don't change frequently
      keepUnusedDataFor: 600,
    }),

    // ==============================|| CHECKLIST QUERIES ||============================== //

    /**
     * Fetch project checklist items with progress
     * Returns all checklist items from courses in project curriculums
     * Replaces: getProjectChecklist thunk
     */
    getProjectChecklist: builder.query({
      query: (projectId) => ({
        url: 'projects/checklist-progress',
        method: 'GET',
        params: { projectId }
      }),
      providesTags: (items, __, projectId) => [
        ...of(projectId, 'Checklist', 'Project'),
        // Only an item that every person completes for themselves depends on who is in the sessions
        ...(items?.every((item) => !item.participantOnly) ? [] : of(projectId, 'ChecklistProgress'))
      ],
      transformResponse: (response) => {
        // API returns array of checklist items directly
        return Array.isArray(response) ? response : [];
      },
      // Cache for 5 minutes - checklist data doesn't change frequently
      keepUnusedDataFor: 300,
    }),

    /**
     * Fetch participant progress for a specific checklist item
     * Shows which participants have completed the item
     */
    getParticipantChecklistProgress: builder.query({
      query: ({ projectId, checklistItemId }) => ({
        url: 'projects/checklist-participant-progress',
        method: 'GET',
        params: { projectId, checklistItemId }
      }),
      providesTags: (_, __, { projectId, checklistItemId }) => [
        { type: 'ChecklistProgress', id: `${projectId}-${checklistItemId}` },
        ...of(projectId, 'ChecklistProgress', 'Checklist'),
        'Participant'
      ],
      transformResponse: (response) => {
        // API returns { summary, participants }
        return response;
      },
      // Cache for 3 minutes - participant progress may change frequently
      keepUnusedDataFor: 180,
      // Refetch when dialog opens to show latest participant list
      refetchOnMountOrArgChange: true,
      // Refetch when window regains focus
      refetchOnFocus: true,
    }),

    // ==============================|| CHECKLIST MUTATIONS ||============================== //

    /**
     * Toggle checklist item completion (project-level)
     * Updates both completion status and optional notes
     * Handles both course and curriculum checklist items
     */
    toggleChecklistItem: builder.mutation({
      query: ({ projectId, checklistItemId, completed, notes, itemType }) => ({
        url: 'projects/checklist-progress',
        method: 'POST',
        body: { projectId, checklistItemId, completed, notes, itemType }
      }),
      invalidatesTags: (_, __, { projectId, checklistItemId }) => [
        { type: 'Checklist', id: projectId },
        { type: 'ChecklistProgress', id: `${projectId}-${checklistItemId}` }
      ],
      transformResponse: (response) => {
        if (response.message || response.progress) {
          return response;
        }
        throw new Error('Failed to update checklist item');
      },
    }),

    /**
     * Update participant-specific checklist progress
     * For participant-only tasks
     */
    updateParticipantChecklistProgress: builder.mutation({
      query: ({ participantId, checklistItemId, completed, notes, projectId }) => ({
        url: 'participants/checklist-items',
        method: 'PUT',
        body: { participantId, checklistItemId, completed, notes, projectId }
      }),
      invalidatesTags: (result, error, { projectId, checklistItemId }) => {
        const tags = [
          { type: 'ChecklistProgress', id: `${projectId}-${checklistItemId}` }
        ];

        // Also invalidate main checklist to reflect auto-completion
        if (result?.success) {
          tags.push({ type: 'Checklist', id: projectId });
        }

        return tags;
      },
      transformResponse: (response) => {
        if (response.success) {
          return response;
        }
        throw new Error(response.message || 'Failed to update participant progress');
      },
    }),

    // ==============================|| CURRICULUM CHECKLIST MANAGEMENT ||============================== //

    /**
     * Get curriculum checklist items
     * Fetches checklist templates for a curriculum
     */
    getCurriculumChecklistItems: builder.query({
      query: (curriculumId) => ({
        url: 'curriculums/checklist-items',
        params: { curriculumId }
      }),
      providesTags: (_, __, curriculumId) => [
        { type: 'Checklist', id: `curriculum-${curriculumId}` }
      ],
      transformResponse: (response) => {
        if (Array.isArray(response)) {
          return response;
        }
        throw new Error('Failed to fetch curriculum checklist items');
      },
    }),

    /**
     * Create new curriculum checklist item
     * Adds a new checklist template to the curriculum
     */
    createCurriculumChecklistItem: builder.mutation({
      query: (itemData) => ({
        url: 'curriculums/checklist-items',
        method: 'POST',
        body: itemData
      }),
      invalidatesTags: (_, __, { curriculumId }) => [
        { type: 'Checklist', id: `curriculum-${curriculumId}` }
      ],
      transformResponse: (response) => {
        if (response.id) {
          return response;
        }
        throw new Error('Failed to create checklist item');
      },
    }),

    /**
     * Update curriculum checklist item
     * Modifies an existing checklist template
     */
    updateCurriculumChecklistItem: builder.mutation({
      query: ({ id, ...updates }) => ({
        url: `curriculums/checklist-items?id=${id}`,
        method: 'PUT',
        body: updates
      }),
      invalidatesTags: (result, _, { curriculumId }) => [
        { type: 'Checklist', id: `curriculum-${curriculumId}` }
      ],
      transformResponse: (response) => {
        if (response.id) {
          return response;
        }
        throw new Error('Failed to update checklist item');
      },
    }),

    /**
     * Delete curriculum checklist item
     * Removes a checklist template from the curriculum
     */
    deleteCurriculumChecklistItem: builder.mutation({
      query: ({ id, curriculumId }) => ({
        url: `curriculums/checklist-items?id=${id}`,
        method: 'DELETE'
      }),
      invalidatesTags: (_, __, { curriculumId }) => [
        { type: 'Checklist', id: `curriculum-${curriculumId}` }
      ],
      transformResponse: (response) => {
        if (response.message) {
          return response;
        }
        throw new Error('Failed to delete checklist item');
      },
    }),

    // ==============================|| ASSESSMENT MANAGEMENT ||============================== //

    /**
     * Get all assessments and scores for a participant
     * Fetches grouped assessment data with attempts and statistics
     */
    getParticipantAssessments: builder.query({
      query: ({ participantId, courseId, currentOnly = false }) => ({
        url: 'score-cards/getParticipantScores',
        params: { participantId, courseId, currentOnly: currentOnly ? 'true' : 'false' }
      }),
      providesTags: (_, __, { participantId }) => [
        { type: 'ParticipantScores', id: participantId },
        'Assessment',
        'Progress'
      ],
      transformResponse: (response) => {
        if (response.success) {
          return response;
        }
        throw new Error(response.message || 'Failed to fetch participant assessments');
      }
    }),

    /**
     * Record a new assessment score for a participant
     * Handles automatic attempt tracking and retake validation
     */
    recordAssessmentScore: builder.mutation({
      query: (scoreData) => ({
        url: 'score-cards/recordScore',
        method: 'POST',
        body: scoreData
      }),
      invalidatesTags: (_, __, { participantId, projectId }) => [
        { type: 'ParticipantScores', id: participantId },
        'Assessment',
        'Progress',
        ...(projectId ? of(projectId, 'ProjectAssessments') : [])
      ],
      transformResponse: (response) => {
        if (response.success) {
          return response;
        }
        throw new Error(response.message || 'Failed to record score');
      }
    }),

    /**
     * Get assessment attempt history for a specific participant and assessment
     * Returns all attempts with details
     */
    getAssessmentAttempts: builder.query({
      query: ({ assessmentId, participantId }) => ({
        url: 'score-cards/getAttemptHistory',
        params: { assessmentId, participantId }
      }),
      providesTags: (_, __, { participantId, assessmentId }) => [
        { type: 'AssessmentAttempts', id: `${participantId}-${assessmentId}` },
        { type: 'ParticipantScores', id: participantId }
      ],
      transformResponse: (response) => {
        if (response.success) {
          return response;
        }
        throw new Error(response.message || 'Failed to fetch attempt history');
      }
    }),

    /**
     * Override an assessment score (instructor manual adjustment)
     * Allows changing pass/fail status with reason
     */
    overrideAssessmentScore: builder.mutation({
      query: ({ scoreId, passed, overrideReason }) => ({
        url: 'score-cards/overrideScore',
        method: 'PUT',
        body: { scoreId, passed, overrideReason }
      }),
      invalidatesTags: (_, __, { participantId }) => [
        { type: 'ParticipantScores', id: participantId },
        'Assessment',
        'Progress'
      ],
      transformResponse: (response) => {
        if (response.success) {
          return response;
        }
        throw new Error(response.message || 'Failed to override score');
      }
    }),

    /**
     * Toggle assessment active status for a project
     * Creates or updates project_assessment_config override
     */
    toggleAssessmentForProject: builder.mutation({
      query: ({ projectId, courseAssessmentId, isActive }) => ({
        url: 'score-cards/toggleAssessmentForProject',
        method: 'POST',
        body: { projectId, courseAssessmentId, isActive }
      }),
      invalidatesTags: (_, __, { projectId }) => [
        'Assessment',
        'ParticipantScores',
        ...of(projectId, 'ProjectAssessments'),
        'Progress'
      ],
      transformResponse: (response) => {
        if (response.success) {
          return response;
        }
        throw new Error(response.message || 'Failed to toggle assessment');
      }
    }),

    /**
     * Get project-level assessment data aggregated across all participants
     * Returns assessment statistics and individual participant scores
     */
    getProjectAssessments: builder.query({
      query: (projectId) => ({
        url: 'score-cards/getProjectAssessments',
        params: { projectId }
      }),
      providesTags: (_, __, projectId) => [
        ...of(projectId, 'ProjectAssessments', 'Project'),
        'Assessment',
        'Progress',
        'Participant'
      ],
      transformResponse: (response) => {
        if (response.success) {
          return response;
        }
        throw new Error(response.message || 'Failed to fetch project assessments');
      }
    }),

    // ===== Daily Training Notes Management =====

    getDailyTrainingNotes: builder.query({
      query: ({ projectId, date }) => ({
        url: `projects/daily-training-notes`,
        params: { projectId, date }
      }),
      providesTags: (result, error, { projectId, date }) => [
        { type: 'DailyNotes', id: `${projectId}-${date || 'all'}` },
        { type: 'Project', id: projectId }
      ]
    }),

    updateDailyTrainingNotes: builder.mutation({
      query: ({ projectId, date, keyHighlights, challenges, sessionNotes, author, authorRole }) => ({
        url: `projects/daily-training-notes`,
        method: 'POST',
        params: { projectId, date },
        body: { keyHighlights, challenges, sessionNotes, author, authorRole }
      }),
      invalidatesTags: (result, error, { projectId, date }) => [
        { type: 'DailyNotes', id: `${projectId}-${date}` },
        { type: 'DailyNotes', id: `${projectId}-all` }
      ]
    }),

    deleteDailyTrainingNotes: builder.mutation({
      query: ({ projectId, date }) => ({
        url: `projects/daily-training-notes`,
        method: 'DELETE',
        params: { projectId, date }
      }),
      invalidatesTags: (result, error, { projectId, date }) => [
        { type: 'DailyNotes', id: `${projectId}-${date}` },
        { type: 'DailyNotes', id: `${projectId}-all` }
      ]
    }),

    // ==============================|| NEEDS ANALYSIS ||============================== //

    getNeedsAnalysis: builder.query({
      query: (projectId) => ({
        url: 'needs-analysis',
        params: { projectId }
      }),
      providesTags: (_, __, projectId) => [
        { type: 'NeedsAnalysis', id: projectId },
        { type: 'Project', id: projectId }
      ],
      transformResponse: (response) => {
        if (response.success) return response.data;
        throw new Error(response.message || 'Failed to fetch needs analysis');
      },
      async onQueryStarted(projectId, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          if (data) {
            dispatch(needsAnalysisReceived(data));
          }
        } catch (error) {
          console.error('Failed to fetch needs analysis:', error);
        }
      },
      keepUnusedDataFor: 600,
    }),

    updateNeedsAnalysis: builder.mutation({
      query: ({ projectId, ...updates }) => ({
        url: 'needs-analysis',
        method: 'POST',
        params: { projectId },
        body: updates
      }),
      invalidatesTags: (_, __, { projectId }) => [
        { type: 'NeedsAnalysis', id: projectId }
      ],
      transformResponse: (response) => {
        if (response.success) return response.data;
        throw new Error(response.message || 'Failed to update needs analysis');
      },
      async onQueryStarted({ projectId, ...updates }, { dispatch, queryFulfilled }) {
        const patchResult = dispatch(
          projectApi.util.updateQueryData('getNeedsAnalysis', projectId, (draft) => {
            Object.assign(draft, updates);
          })
        );
        try {
          const { data } = await queryFulfilled;
          if (data) {
            dispatch(needsAnalysisReceived(data));
          }
        } catch {
          patchResult.undo();
        }
      }
    }),

    // ==============================|| CURRICULUMS ||============================== //

    /**
     * Get all curriculums for the organization
     * Used by analytics filters and curriculum pickers
     */
    getCurriculums: builder.query({
      query: () => ({
        url: 'curriculums/fetchCurriculums',
        method: 'GET'
      }),
      providesTags: ['Curriculum'],
      transformResponse: (response) => {
        // API returns array directly
        return Array.isArray(response) ? response : [];
      },
      // Cache for 10 minutes - curriculums don't change frequently
      keepUnusedDataFor: 600,
    }),

    // ==============================|| CURRICULUM SURVEYS ||============================== //

    /**
     * Get all surveys for a curriculum
     * Returns surveys with provider config and trigger course info
     */
    getCurriculumSurveys: builder.query({
      query: (curriculumId) => ({
        url: 'curriculum-surveys/list',
        params: { curriculumId }
      }),
      providesTags: (_, __, curriculumId) => [
        { type: 'CurriculumSurvey', id: `curriculum-${curriculumId}` }
      ],
      transformResponse: (response) => {
        if (response.success) {
          return response.surveys;
        }
        throw new Error(response.message || 'Failed to fetch surveys');
      },
      keepUnusedDataFor: 300,
    }),

    /**
     * Get single survey details
     */
    getCurriculumSurveyDetails: builder.query({
      query: (surveyId) => ({
        url: 'curriculum-surveys/fetch',
        params: { id: surveyId }
      }),
      providesTags: (_, __, surveyId) => [
        { type: 'CurriculumSurvey', id: surveyId }
      ],
      transformResponse: (response) => {
        if (response.success) {
          return response.survey;
        }
        throw new Error(response.message || 'Failed to fetch survey');
      },
    }),

    /**
     * Create new curriculum survey
     */
    createCurriculumSurvey: builder.mutation({
      query: (surveyData) => ({
        url: 'curriculum-surveys/create',
        method: 'POST',
        body: surveyData
      }),
      invalidatesTags: (_, __, { curriculumId }) => [
        { type: 'CurriculumSurvey', id: `curriculum-${curriculumId}` }
      ],
      transformResponse: (response) => {
        if (response.success) {
          return response.survey;
        }
        throw new Error(response.message || 'Failed to create survey');
      },
    }),

    /**
     * Update curriculum survey
     */
    updateCurriculumSurvey: builder.mutation({
      query: ({ id, ...updates }) => ({
        url: 'curriculum-surveys/update',
        method: 'PUT',
        body: { id, ...updates }
      }),
      invalidatesTags: (_, __, { id, curriculumId }) => [
        { type: 'CurriculumSurvey', id },
        { type: 'CurriculumSurvey', id: `curriculum-${curriculumId}` }
      ],
      transformResponse: (response) => {
        if (response.success) {
          return response.survey;
        }
        throw new Error(response.message || 'Failed to update survey');
      },
    }),

    /**
     * Delete curriculum survey (soft delete)
     */
    deleteCurriculumSurvey: builder.mutation({
      query: ({ id, curriculumId }) => ({
        url: 'curriculum-surveys/delete',
        method: 'DELETE',
        body: { id }
      }),
      invalidatesTags: (_, __, { curriculumId }) => [
        { type: 'CurriculumSurvey', id: `curriculum-${curriculumId}` }
      ],
      transformResponse: (response) => {
        if (response.success) {
          return response;
        }
        throw new Error(response.message || 'Failed to delete survey');
      },
    }),

    /**
     * Fetch survey results from external provider
     * Supports: Google Forms, Typeform
     */
    getSurveyResults: builder.query({
      query: (surveyId) => ({
        url: 'curriculum-surveys/results/fetch',
        params: { surveyId }
      }),
      providesTags: (_, __, surveyId) => [
        { type: 'CurriculumSurvey', id: `results-${surveyId}` }
      ],
      // Don't cache results for long - they may change
      keepUnusedDataFor: 60,
    }),
  }),
});

/** For a screen that saved a change by itself: name the answers that show it */
export const refreshAnswers = (...tags) => (dispatch) => {
  dispatch(projectApi.util.invalidateTags(tags));
};

/** The same for the instructors of a project */
export const refreshInstructors = (projectId) => refreshAnswers(...of(projectId, 'ProjectAgenda'));

/** The same for what is taught in a project: its curriculums, with their checklists and assessments */
export const refreshCurriculums = (projectId) => refreshAnswers(...of(projectId, 'ProjectAgenda', 'Checklist', 'ProjectAssessments', 'Attendance'));

/** The same for a change to the sessions, or who is in them. Done when the new agenda is there */
export const refreshSessions = (projectId) => async (dispatch) => {
  dispatch(refreshAnswers(...of(projectId, 'ChecklistProgress', 'Attendance')));
  await dispatch(projectApi.endpoints.getProjectAgenda.initiate(projectId, { forceRefetch: true, subscribe: false }));
};

// Export hooks for use in components
export const {
  // Queries
  useGetProjectAgendaQuery,
  useGetProjectSettingsQuery,
  useGetProjectParticipantsQuery,
  useGetTrainingRecipientParticipantsQuery,
  useGetGroupsDetailsQuery,
  useGetEventProgressQuery,
  useGetSingleProjectQuery,
  useGetAvailableRolesQuery,
  useGetProjectChecklistQuery,
  useGetParticipantChecklistProgressQuery,

  // Mutations
  useUpdateAttendanceStatusMutation,
  useAddEventParticipantMutation,
  useRemoveEventParticipantMutation,
  useMoveParticipantBetweenEventsMutation,
  useAddEventGroupMutation,
  useMoveParticipantToGroupMutation,
  useAddParticipantToGroupMutation,
  useRemoveParticipantFromGroupMutation,
  useSaveModuleProgressMutation,
  useResetModuleProgressMutation,
  useAddEventParticipantsAndGroupsMutation,
  useUpdateProjectMutation,
  useUpdateProjectSettingsMutation,

  // Event Management
  useCreateEventMutation,
  useUpdateEventMutation,
  useDeleteEventMutation,
  useImportCurriculumScheduleMutation,

  // Group Management
  useGetGroupCurriculumsQuery,
  useAddGroupMutation,
  useUpdateGroupMutation,
  useRemoveGroupMutation,
  useClearProgressCacheMutation,

  // Participant Management
  useAddParticipantMutation,
  useAddMultipleParticipantsMutation,
  useUpdateParticipantMutation,
  useRemoveParticipantMutation,
  useRemoveMultipleParticipantsMutation,
  useImportParticipantsFromCSVMutation,
  useMarkParticipantNotNeededMutation,

  // Checklist Management
  useToggleChecklistItemMutation,
  useUpdateParticipantChecklistProgressMutation,
  useGetCurriculumsQuery,
  useGetCurriculumChecklistItemsQuery,
  useCreateCurriculumChecklistItemMutation,
  useUpdateCurriculumChecklistItemMutation,
  useDeleteCurriculumChecklistItemMutation,

  // Assessment Management
  useGetParticipantAssessmentsQuery,
  useGetProjectAssessmentsQuery,
  useRecordAssessmentScoreMutation,
  useGetAssessmentAttemptsQuery,
  useOverrideAssessmentScoreMutation,
  useToggleAssessmentForProjectMutation,

  // Daily Training Notes Management
  useGetDailyTrainingNotesQuery,
  useUpdateDailyTrainingNotesMutation,
  useDeleteDailyTrainingNotesMutation,

  // Curriculum Surveys
  useGetCurriculumSurveysQuery,
  useGetCurriculumSurveyDetailsQuery,
  useCreateCurriculumSurveyMutation,
  useUpdateCurriculumSurveyMutation,
  useDeleteCurriculumSurveyMutation,
  useGetSurveyResultsQuery,
  useLazyGetSurveyResultsQuery,

  // Needs Analysis
  useGetNeedsAnalysisQuery,
  useUpdateNeedsAnalysisMutation,

  // Utilities
  useLazyGetProjectAgendaQuery,
  usePrefetch,
} = projectApi;

// Export endpoints for advanced usage
export const { endpoints } = projectApi;