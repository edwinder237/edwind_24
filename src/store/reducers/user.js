// third-party
import { createSlice, createAsyncThunk } from '@reduxjs/toolkit';
import axios from 'utils/axios';
import { refusalText } from 'utils/refusalText';

// ==============================|| USER SLICE ||============================== //

const initialState = {
  user: null,
  isLoading: true, // Start as true to prevent premature redirects
  isAuthenticated: false,
  error: null,
  initialized: false, // Track if we've attempted to fetch user at least once
  unanswered: false, // The last question about the signed-in person got no answer: not a sign-out
  profileLoading: false, // Loading state for profile operations
  profileError: null // Error state for profile operations
};

/** Only these answers say that nobody is signed in; any other failure is no answer */
export const SIGNED_OUT = [401, 403];

// Async thunk to fetch user data from WorkOS. A failed answer is not a sign-out: only a 401 or a 403 says
// that nobody is signed in. A server error or no connection is asked twice more by the app's axios (after 2
// and 4 seconds), as every read; if that fails too it is "no answer" (`unanswered`), asked again only when
// somebody asks for it.
export const fetchUser = createAsyncThunk(
  'user/fetchUser',
  async (_, { rejectWithValue }) => {
    let response;
    try {
      // A 5xx is still refused, so the app's axios asks again as before; 401 and 403 arrive with their status
      response = await axios.get('/api/user', { validateStatus: (status) => status < 500 });
    } catch (error) {
      return rejectWithValue({ error: 'Failed to fetch user', unanswered: true });
    }
    if (response.status >= 200 && response.status < 300) {
      // Only a person is an answer: a page of the host (a login or error page) in place of one is no answer
      const person = response.data;
      if (person && typeof person === 'object' && person.id) return person;
      return rejectWithValue({ error: 'Failed to fetch user', status: response.status, unanswered: true });
    }
    const refusal = response.data && typeof response.data === 'object' ? response.data : {};
    if (SIGNED_OUT.includes(response.status)) return rejectWithValue({ ...refusal, status: response.status });
    return rejectWithValue({ error: 'Failed to fetch user', ...refusal, status: response.status, unanswered: true });
  }
);

// Async thunk to logout user
export const logoutUser = createAsyncThunk(
  'user/logout',
  async (_, { rejectWithValue }) => {
    try {
      await axios.post('/api/logout');
      return null;
    } catch (error) {
      return rejectWithValue({ error: refusalText(error, 'Failed to logout') });
    }
  }
);

// Async thunk to manually refresh user data from WorkOS
export const refreshUser = createAsyncThunk(
  'user/refreshUser',
  async (_, { rejectWithValue }) => {
    try {
      const response = await axios.post('/api/auth/refresh-user');
      return response.data.user;
    } catch (error) {
      return rejectWithValue({ error: refusalText(error, 'Failed to refresh user from WorkOS') });
    }
  }
);

// Async thunk to fetch full user profile (WorkOS + DB + Subscription)
export const fetchUserProfile = createAsyncThunk(
  'user/fetchUserProfile',
  async (_, { rejectWithValue }) => {
    try {
      const response = await axios.get('/api/user/profile');
      return response.data;
    } catch (error) {
      return rejectWithValue({ error: refusalText(error, 'Failed to fetch user profile') });
    }
  }
);

// Async thunk to update user profile
export const updateUserProfile = createAsyncThunk(
  'user/updateUserProfile',
  async (profileData, { rejectWithValue }) => {
    try {
      const response = await axios.put('/api/user/profile', profileData);
      return response.data;
    } catch (error) {
      // The app's axios rejects with what the server answered
      return rejectWithValue(error?.error ? error : { error: 'Failed to update profile' });
    }
  }
);

const userSlice = createSlice({
  name: 'user',
  initialState,
  reducers: {
    // Action to clear user state (for logout)
    clearUser(state) {
      state.unanswered = false;
      state.user = null;
      state.isAuthenticated = false;
      state.error = null;
      state.initialized = true;
      state.isLoading = false;
    },
    // Action to update user state manually
    setUser(state, action) {
      state.unanswered = false;
      state.user = action.payload;
      state.isAuthenticated = !!action.payload;
      state.initialized = true;
      state.isLoading = false;
    }
  },
  extraReducers: (builder) => {
    builder
      // Fetch user
      .addCase(fetchUser.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(fetchUser.fulfilled, (state, action) => {
        state.isLoading = false;
        state.user = action.payload;
        state.isAuthenticated = true;
        state.error = null;
        state.initialized = true;
        state.unanswered = false;
      })
      .addCase(fetchUser.rejected, (state, action) => {
        state.isLoading = false;
        state.initialized = true;
        // No answer: whoever is shown stays signed in; with nobody yet, the page offers to try again
        if (action.payload?.unanswered) {
          state.unanswered = true;
          return;
        }
        state.unanswered = false;
        state.user = null;
        state.isAuthenticated = false;
        // Store error code if available (e.g., ACCOUNT_INACTIVE), otherwise store error message
        state.error = action.payload?.code || action.payload?.error || 'Authentication failed';
        state.initialized = true;
      })
      // Logout user
      .addCase(logoutUser.pending, (state) => {
        state.isLoading = true;
      })
      .addCase(logoutUser.fulfilled, (state) => {
        state.unanswered = false;
        state.isLoading = false;
        state.user = null;
        state.isAuthenticated = false;
        state.error = null;
        state.initialized = true;
      })
      .addCase(logoutUser.rejected, (state, action) => {
        state.unanswered = false;
        state.isLoading = false;
        state.error = action.payload?.error || 'Logout failed';
        // Still clear user even if logout fails
        state.user = null;
        state.isAuthenticated = false;
        state.initialized = true;
      })
      // Refresh user from WorkOS
      .addCase(refreshUser.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(refreshUser.fulfilled, (state, action) => {
        state.unanswered = false;
        state.isLoading = false;
        state.user = action.payload;
        state.isAuthenticated = true;
        state.error = null;
        state.initialized = true;
      })
      .addCase(refreshUser.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload?.error || 'Failed to refresh user';
        // Keep user authenticated even if refresh fails
      })
      // Fetch full user profile
      .addCase(fetchUserProfile.pending, (state) => {
        state.profileLoading = true;
        state.profileError = null;
      })
      .addCase(fetchUserProfile.fulfilled, (state, action) => {
        state.profileLoading = false;
        state.user = { ...state.user, ...action.payload };
        state.profileError = null;
      })
      .addCase(fetchUserProfile.rejected, (state, action) => {
        state.profileLoading = false;
        state.profileError = action.payload?.error || 'Failed to fetch profile';
      })
      // Update user profile
      .addCase(updateUserProfile.pending, (state) => {
        state.profileLoading = true;
        state.profileError = null;
      })
      .addCase(updateUserProfile.fulfilled, (state, action) => {
        state.profileLoading = false;
        // Merge updated fields into user
        if (action.payload.updated) {
          state.user = {
            ...state.user,
            ...action.payload.updated,
            name: `${action.payload.updated.firstName || state.user?.firstName || ''} ${action.payload.updated.lastName || state.user?.lastName || ''}`.trim()
          };
        }
        state.profileError = null;
      })
      .addCase(updateUserProfile.rejected, (state, action) => {
        state.profileLoading = false;
        state.profileError = action.payload?.error || 'Failed to update profile';
      });
  }
});

export const { clearUser, setUser } = userSlice.actions;

export default userSlice.reducer;
