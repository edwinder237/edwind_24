import { createSlice } from "@reduxjs/toolkit";
import axios from "utils/axios";
import { refusalText } from "utils/refusalText";
import { openSnackbar } from "store/reducers/snackbar";

// ==============================|| API ENDPOINTS ||============================== //

const API_ENDPOINTS = {
  saveModuleProgress: "/api/events/save-module-progress",
  getProgress: "/api/events/get-progress",
  resetModuleProgress: "/api/events/reset-module-progress",
};

// ==============================|| INITIAL STATE ||============================== //

const initialState = {
  // Core agenda data
  events: [],
  groups: [],
  participants: [],
  curriculums: [],
  instructors: [],
  
  // Project information
  projectInfo: null,
  projectId: null,
  
  // Metrics and analytics
  metrics: null,
  
  // Progress tracking
  moduleProgress: {},
  activityProgress: {},
  progressLoading: false,
  
  // UI state
  loading: false,
  error: null,
  lastFetch: null
};

// ==============================|| SLICE DEFINITION ||============================== //

const agendaSlice = createSlice({
  name: "projectAgenda",
  initialState,
  reducers: {
    // Loading state management
    setLoading(state, action) {
      state.loading = action.payload;
    },
    
    // Error state management
    setError(state, action) {
      state.error = action.payload;
    },
    
    // Project ID tracking
    setProjectId(state, action) {
      state.projectId = action.payload;
    },
    
    // Set complete agenda data from API response
    setAgendaData(state, action) {
      const data = action.payload;
      
      // Update all agenda-related data
      state.events = data.events || [];
      state.groups = data.groups || [];
      state.participants = data.participants || [];
      state.curriculums = data.curriculums || [];
      state.instructors = data.instructors || [];
      state.projectInfo = data.projectInfo || null;
      state.metrics = data.metrics || null;
      
      // Update metadata
      state.lastFetch = new Date().toISOString();
      state.error = null;
    },
    
    // Clear all agenda data
    clearAgenda(state) {
      // Reset to initial state
      Object.assign(state, initialState);
    },
    
    // Progress tracking reducers
    setProgressLoading(state, action) {
      state.progressLoading = action.payload;
    },
    
    setModuleProgress(state, action) {
      const { eventId, moduleId, completed, completedAt } = action.payload;
      const key = `${eventId}_${moduleId}`;
      state.moduleProgress[key] = {
        completed,
        completedAt,
        moduleId
      };
    },
    
    setActivityProgress(state, action) {
      const { eventId, activityId, completed, completedAt } = action.payload;
      const key = `${eventId}_${activityId}`;
      state.activityProgress[key] = {
        completed,
        completedAt,
        activityId
      };
    },
    
    setAllProgress(state, action) {
      const { eventId, data } = action.payload;
      // Set module progress
      data.modules?.forEach(moduleProgress => {
        const key = `${eventId}_${moduleProgress.moduleId}`;
        state.moduleProgress[key] = moduleProgress;
      });
      // Set activity progress
      data.modules?.forEach(moduleData => {
        moduleData.activities?.forEach(activityProgress => {
          const key = `${eventId}_${activityProgress.activityId}`;
          state.activityProgress[key] = activityProgress;
        });
      });
    },
    
    resetProgress(state, action) {
      const { eventId, moduleId } = action.payload;
      const moduleKey = `${eventId}_${moduleId}`;
      delete state.moduleProgress[moduleKey];
      // Also reset all activities in this module
      Object.keys(state.activityProgress).forEach(key => {
        if (key.startsWith(`${eventId}_`)) {
          delete state.activityProgress[key];
        }
      });
    }
  },
});

// ==============================|| ACTIONS ||============================== //

/**
 * Clear agenda data when navigating away from project
 * 
 * @returns {Function} Redux thunk action
 */
export function clearProjectAgenda() {
  return async (dispatch) => {
    dispatch(agendaSlice.actions.clearAgenda());
  };
}

/**
 * Get event progress for modules and activities
 * 
 * @param {number} eventId - The event ID
 * @returns {Function} Redux thunk action
 */
export function getEventProgress(eventId) {
  return async (dispatch) => {
    try {
      dispatch(agendaSlice.actions.setProgressLoading(true));
      
      const response = await axios.get(API_ENDPOINTS.getProgress, {
        params: { eventId: eventId }
      });
      
      if (response.data.success) {
        dispatch(agendaSlice.actions.setAllProgress({
          eventId,
          data: response.data.data
        }));
      }
    } catch (error) {
      console.error('[Agenda] Error fetching progress:', error);
    } finally {
      dispatch(agendaSlice.actions.setProgressLoading(false));
    }
  };
}

/** What a person reads when something about the modules of a session could not be recorded */
const sayNotSaved = (error, generalText) => openSnackbar({
  open: true,
  message: refusalText(error, generalText),
  variant: 'alert',
  alert: { color: 'error' },
  close: false
});

/**
 * Save module progress
 * 
 * @param {number} eventId - The event ID
 * @param {number} moduleId - The module ID
 * @param {Array} activityIds - Array of activity IDs
 * @returns {Function} Redux thunk action that answers whether it was saved; when it wasn't, it has said so
 */
export function saveModuleProgress(eventId, moduleId, activityIds) {
  return async (dispatch) => {
    try {
      dispatch(agendaSlice.actions.setProgressLoading(true));
      
      const response = await axios.post(API_ENDPOINTS.saveModuleProgress, {
        eventId,
        moduleId,
        activityIds,
        completed: true
      });
      
      if (response.data.success) {
        // Update local state
        const completedAt = new Date().toISOString();
        dispatch(agendaSlice.actions.setModuleProgress({
          eventId,
          moduleId,
          completed: true,
          completedAt
        }));
        
        // Also mark all activities as completed
        activityIds?.forEach(activityId => {
          dispatch(agendaSlice.actions.setActivityProgress({
            eventId,
            activityId,
            completed: true,
            completedAt
          }));
        });
        
      }
      return true;
    } catch (error) {
      console.error('[Agenda] Error saving module progress:', error);
      dispatch(sayNotSaved(error, 'The module could not be marked as done'));
      return false;
    } finally {
      dispatch(agendaSlice.actions.setProgressLoading(false));
    }
  };
}

/**
 * Reset module progress
 * 
 * @param {number} eventId - The event ID
 * @param {number} moduleId - The module ID
 * @param {Array} activities - Array of activities
 * @returns {Function} Redux thunk action that answers whether it was saved; when it wasn't, it has said so
 */
export function resetModuleProgress(eventId, moduleId, activities) {
  return async (dispatch) => {
    try {
      dispatch(agendaSlice.actions.setProgressLoading(true));
      
      const response = await axios.post(API_ENDPOINTS.resetModuleProgress, {
        eventId,
        moduleId
      });
      
      if (response.data.success) {
        dispatch(agendaSlice.actions.resetProgress({
          eventId,
          moduleId
        }));
      }
      return true;
    } catch (error) {
      console.error('[Agenda] Error resetting module progress:', error);
      dispatch(sayNotSaved(error, 'The module could not be reset'));
      return false;
    } finally {
      dispatch(agendaSlice.actions.setProgressLoading(false));
    }
  };
}

// ==============================|| EXPORTS ||============================== //

// Export reducer
export default agendaSlice.reducer;

// Export actions
export const { 
  setAgendaData,
  setLoading,
  setError,
  setProjectId,
  clearAgenda
} = agendaSlice.actions;

// ==============================|| SELECTORS ||============================== //

/**
 * Selector to get all agenda data
 */
export const selectAgendaData = (state) => state.projectAgenda;

/**
 * Selector to get agenda events
 */
export const selectAgendaEvents = (state) => state.projectAgenda.events;

/**
 * Selector to get agenda loading state
 */
export const selectAgendaLoading = (state) => state.projectAgenda.loading;

/**
 * Selector to get agenda error state
 */
export const selectAgendaError = (state) => state.projectAgenda.error;

/**
 * Selector to get project info from agenda
 */
export const selectProjectInfo = (state) => state.projectAgenda.projectInfo;

/**
 * Selector to get agenda metrics
 */
export const selectAgendaMetrics = (state) => state.projectAgenda.metrics;