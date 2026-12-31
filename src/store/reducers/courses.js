// third-party
import { createSlice } from "@reduxjs/toolkit";

// project imports
import axios from "utils/axios";
import { dispatch } from "../index";
import { openSnackbar } from "./snackbar";

// The reason a request was refused. The app's axios hands over the route's answer itself
// (utils/axios.js), which says why in "message" or, for most routes, in "error"
const getErrorMessage = (error, defaultMessage = 'An error occurred') =>
  error?.message || error?.error || defaultMessage;

const initialState = {
  error: null,
  response: null,
  curriculums: [],
  columnsOrder: [],
  comments: [],
  modules: [],
  profiles: [],
  selectedItem: false,
  userStory: [],
  userStoryOrder: [],
  trainingPlans: [],
  currentTrainingPlan: null,
  trainingPlanLoading: false,
};

// ==============================|| SLICE - KANBAN ||============================== //

const slice = createSlice({
  name: "courses",
  initialState,
  reducers: {
    // HAS ERROR
    hasError(state, action) {
      state.error = action.payload;
    },

    //HAS RESPONSE

    hasResponse(state, action) {
      state.response = action.payload;
    },

    // ADD COLUMN
    addColumnSuccess(state, action) {
      state.courses = action.payload.columns;
      state.columnsOrder = action.payload.columnsOrder;
    },

    // EDIT COLUMN
    editColumnSuccess(state, action) {
      state.courses = action.payload.columns;
    },
    // DELETE COLUMN
    deleteColumnSuccess(state, action) {
      state.courses = action.payload.columns;
      state.columnsOrder = action.payload.columnsOrder;
    },

    // ADD ITEM
    addItemSuccess(state, action) {
      state.modules = action.payload.items;
      state.courses = action.payload.columns;
      state.userStory = action.payload.userStory;
    },

    // UPDATE COLUMN ITEM ORDER
    updateColumnItemOrderSuccess(state, action) {
      state.courses = action.payload.columns;
    },

    // SELECT ITEM
    selectItemSuccess(state, action) {
      state.selectedItem = action.payload.selectedItem;
    },

    // ADD ITEM COMMENT
    addItemCommentSuccess(state, action) {
      state.modules = action.payload.items;
      state.comments = action.payload.comments;
    },

    // ADD STORY
    addStorySuccess(state, action) {
      state.userStory = action.payload.userStory;
      state.userStoryOrder = action.payload.userStoryOrder;
    },

    // EDIT STORY
    editStorySuccess(state, action) {
      state.userStory = action.payload.userStory;
    },

    // UPDATE STORY ORDER
    updateStoryOrderSuccess(state, action) {
      state.userStoryOrder = action.payload.userStoryOrder;
    },

    // UPDATE STORY ITEM ORDER
    updateStoryItemOrderSuccess(state, action) {
      state.userStory = action.payload.userStory;
    },

    // ADD STORY COMMENT
    addStoryCommentSuccess(state, action) {
      state.userStory = action.payload.userStory;
      state.comments = action.payload.comments;
    },

    // DELETE STORY
    deleteStorySuccess(state, action) {
      state.userStory = action.payload.userStory;
      state.userStoryOrder = action.payload.userStoryOrder;
    },

    // GET COLUMNS ORDER
    getColumnsOrderSuccess(state, action) {
      state.columnsOrder = action.payload;
    },

    // GET COMMENTS
    getCommentsSuccess(state, action) {
      state.comments = action.payload;
    },

    // GET PROFILES
    getProfilesSuccess(state, action) {
      state.profiles = action.payload;
    },

    // GET USER STORY
    getUserStorySuccess(state, action) {
      state.userStory = action.payload;
    },

    // GET USER STORY ORDER
    getUserStoryOrderSuccess(state, action) {
      state.userStoryOrder = action.payload;
    },

    // CURRICULUM ACTIONS
    getCurriculumsSuccess(state, action) {
      state.curriculums = action.payload;
    },

    addCurriculumSuccess(state, action) {
      state.curriculums.push(action.payload);
    },

    deleteCurriculumSuccess(state, action) {
      state.curriculums = state.curriculums.filter(
        curriculum => curriculum.id !== action.payload
      );
    },


    updateCurriculumSuccess(state, action) {
      const index = state.curriculums.findIndex(
        curriculum => curriculum.id === action.payload.id
      );
      if (index !== -1) {
        state.curriculums[index] = action.payload;
      }
    },

    // LOADING STATES
    // Training Plans reducers
    setTrainingPlanLoading(state, action) {
      state.trainingPlanLoading = action.payload;
    },

    fetchTrainingPlansSuccess(state, action) {
      state.trainingPlans = action.payload;
      state.trainingPlanLoading = false;
    },

    fetchTrainingPlanSuccess(state, action) {
      state.currentTrainingPlan = action.payload;
      state.trainingPlanLoading = false;
    },

    createTrainingPlanSuccess(state, action) {
      state.trainingPlans.push(action.payload);
      state.currentTrainingPlan = action.payload;
      state.trainingPlanLoading = false;
    },

    updateTrainingPlanSuccess(state, action) {
      const updatedPlan = action.payload;
      state.trainingPlans = state.trainingPlans.map(plan => 
        plan.id === updatedPlan.id ? updatedPlan : plan
      );
      state.currentTrainingPlan = updatedPlan;
      state.trainingPlanLoading = false;
    },

    deleteTrainingPlanSuccess(state, action) {
      const deletedId = action.payload;
      state.trainingPlans = state.trainingPlans.filter(plan => plan.id !== deletedId);
      if (state.currentTrainingPlan?.id === deletedId) {
        state.currentTrainingPlan = null;
      }
      state.trainingPlanLoading = false;
    },

    clearCurrentTrainingPlan(state) {
      state.currentTrainingPlan = null;
    },
  },
});

// Reducer
export default slice.reducer;

/// REMOVED UNUSED KANBAN FUNCTIONS ///

export function addColumn(column, columns, columnsOrder) {
  return async () => {
    try {
      const response = await axios.post("/api/kanban/add-column", {
        column,
        columns,
        columnsOrder,
      });
      dispatch(slice.actions.addColumnSuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function editColumn(column, columns) {
  return async () => {
    try {
      const response = await axios.post("/api/kanban/edit-column", {
        column,
        columns,
      });
      dispatch(slice.actions.editColumnSuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function deleteColumn(columnId, columnsOrder, columns) {
  return async () => {
    try {
      const response = await axios.post("/api/kanban/delete-column", {
        columnId,
        columnsOrder,
        columns,
      });
      dispatch(slice.actions.deleteColumnSuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function addItem(columnId, columns, item, items, storyId, userStory) {
  return async () => {
    try {
      const response = await axios.post("/api/kanban/add-item", {
        columnId,
        columns,
        item,
        items,
        storyId,
        userStory,
      });
      dispatch(slice.actions.addItemSuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function updateItemOrder(columns) {
  return async () => {
    try {
      const response = await axios.post("/api/kanban/update-item-order", {
        columns,
      });
      dispatch(slice.actions.updateColumnItemOrderSuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function selectItem(selectedItem) {
  return async () => {
    try {
      const response = await axios.post("/api/kanban/select-item", {
        selectedItem,
      });
      dispatch(slice.actions.selectItemSuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function addItemComment(itemId, comment, items, comments) {
  return async () => {
    try {
      const response = await axios.post("/api/kanban/add-item-comment", {
        items,
        itemId,
        comment,
        comments,
      });
      dispatch(slice.actions.addItemCommentSuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function addStory(story, userStory, userStoryOrder) {
  return async () => {
    try {
      const response = await axios.post("/api/kanban/add-story", {
        userStory,
        story,
        userStoryOrder,
      });
      dispatch(slice.actions.addStorySuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function editStory(story, userStory) {
  return async () => {
    try {
      const response = await axios.post("/api/kanban/edit-story", {
        userStory,
        story,
      });
      dispatch(slice.actions.editStorySuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function updateStoryOrder(userStoryOrder) {
  return async () => {
    try {
      const response = await axios.post("/api/kanban/update-story-order", {
        userStoryOrder,
      });
      dispatch(slice.actions.updateStoryOrderSuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function updateStoryItemOrder(userStory) {
  return async () => {
    try {
      const response = await axios.post("/api/kanban/update-storyitem-order", {
        userStory,
      });
      dispatch(slice.actions.updateStoryItemOrderSuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function addStoryComment(storyId, comment, comments, userStory) {
  return async () => {
    try {
      const response = await axios.post("/api/kanban/add-story-comment", {
        userStory,
        storyId,
        comment,
        comments,
      });
      dispatch(slice.actions.addStoryCommentSuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function deleteStory(storyId, userStory, userStoryOrder) {
  return async () => {
    try {
      const response = await axios.post("/api/kanban/delete-story", {
        userStory,
        storyId,
        userStoryOrder,
      });
      dispatch(slice.actions.deleteStorySuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

// CURRICULUM FUNCTIONS
export function getCurriculums() {
  return async () => {
    try {
      const response = await axios.get("/api/curriculums/fetchCurriculums");
      dispatch(slice.actions.getCurriculumsSuccess(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function addCurriculum(curriculumData) {
  return async () => {
    try {
      const response = await axios.post("/api/curriculums/createCurriculum", curriculumData);
      dispatch(slice.actions.addCurriculumSuccess(response.data.curriculum));
      dispatch(slice.actions.hasResponse(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function deleteCurriculum(curriculumId) {
  return async () => {
    try {
      const response = await axios.delete(`/api/curriculums/deleteCurriculum?id=${curriculumId}`);
      dispatch(slice.actions.deleteCurriculumSuccess(curriculumId));
      dispatch(slice.actions.hasResponse(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

export function updateCurriculum(curriculumData) {
  return async () => {
    try {
      const response = await axios.put("/api/curriculums/updateCurriculum", curriculumData);
      dispatch(slice.actions.updateCurriculumSuccess(response.data.curriculum));
      dispatch(slice.actions.hasResponse(response.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
    }
  };
}

// ==============================|| TRAINING PLANS ||============================== //

export function fetchTrainingPlans(curriculumId, projectId = null) {
  return async () => {
    try {
      dispatch(slice.actions.setTrainingPlanLoading(true));
      const params = new URLSearchParams();
      params.append('curriculumId', curriculumId);
      if (projectId) params.append('projectId', projectId);
      
      const response = await axios.get(`/api/training-plans/fetch?${params}`);
      dispatch(slice.actions.fetchTrainingPlansSuccess(response.data.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
      dispatch(slice.actions.setTrainingPlanLoading(false));
      dispatch(openSnackbar({
        open: true,
        message: getErrorMessage(error, 'Failed to fetch training plans'),
        variant: 'alert',
        alert: {
          color: 'error',
          variant: 'filled'
        }
      }));
    }
  };
}

export function fetchTrainingPlan(id) {
  return async () => {
    try {
      dispatch(slice.actions.setTrainingPlanLoading(true));
      const response = await axios.get(`/api/training-plans/fetch?id=${id}`);
      dispatch(slice.actions.fetchTrainingPlanSuccess(response.data.data));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
      dispatch(slice.actions.setTrainingPlanLoading(false));
      dispatch(openSnackbar({
        open: true,
        message: getErrorMessage(error, 'Failed to fetch training plan'),
        variant: 'alert',
        alert: {
          color: 'error',
          variant: 'filled'
        }
      }));
    }
  };
}

export function createTrainingPlan(trainingPlanData) {
  return async () => {
    try {
      dispatch(slice.actions.setTrainingPlanLoading(true));
      const response = await axios.post('/api/training-plans/create', trainingPlanData);
      dispatch(slice.actions.createTrainingPlanSuccess(response.data.data));
      dispatch(openSnackbar({
        open: true,
        message: 'Training plan created successfully',
        variant: 'alert',
        alert: {
          color: 'success',
          variant: 'filled'
        }
      }));
      return response.data.data;
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
      dispatch(slice.actions.setTrainingPlanLoading(false));
      dispatch(openSnackbar({
        open: true,
        message: getErrorMessage(error, 'Failed to create training plan'),
        variant: 'alert',
        alert: {
          color: 'error',
          variant: 'filled'
        }
      }));
      throw error;
    }
  };
}

export function updateTrainingPlan(trainingPlanData) {
  return async () => {
    try {
      dispatch(slice.actions.setTrainingPlanLoading(true));
      const response = await axios.put('/api/training-plans/update', trainingPlanData);
      dispatch(slice.actions.updateTrainingPlanSuccess(response.data.data));
      dispatch(openSnackbar({
        open: true,
        message: 'Training plan updated successfully',
        variant: 'alert',
        alert: {
          color: 'success',
          variant: 'filled'
        }
      }));
      return response.data.data;
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
      dispatch(slice.actions.setTrainingPlanLoading(false));
      dispatch(openSnackbar({
        open: true,
        message: getErrorMessage(error, 'Failed to update training plan'),
        variant: 'alert',
        alert: {
          color: 'error',
          variant: 'filled'
        }
      }));
      throw error;
    }
  };
}

export function deleteTrainingPlan(id) {
  return async () => {
    try {
      dispatch(slice.actions.setTrainingPlanLoading(true));
      await axios.delete(`/api/training-plans/delete?id=${id}`);
      dispatch(slice.actions.deleteTrainingPlanSuccess(id));
      dispatch(openSnackbar({
        open: true,
        message: 'Training plan deleted successfully',
        variant: 'alert',
        alert: {
          color: 'success',
          variant: 'filled'
        }
      }));
    } catch (error) {
      dispatch(slice.actions.hasError(getErrorMessage(error)));
      dispatch(slice.actions.setTrainingPlanLoading(false));
      dispatch(openSnackbar({
        open: true,
        message: getErrorMessage(error, 'Failed to delete training plan'),
        variant: 'alert',
        alert: {
          color: 'error',
          variant: 'filled'
        }
      }));
    }
  };
}
