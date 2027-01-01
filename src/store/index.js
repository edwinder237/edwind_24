// third-party
import { configureStore } from '@reduxjs/toolkit';
import { useDispatch as useAppDispatch, useSelector as useAppSelector } from 'react-redux';

// project import
import reducers from './reducers';
import { projectApi } from './api/projectApi';
import { notificationApi } from './api/notificationApi';
import { createEventMiddleware, initializeEventHandlers } from './events/eventIntegration';
import { initializeCrossDomainHandlers } from './events/crossDomainEventHandlers';
import { createSessionWatch, isHalfAnswer, listenToOtherTabs, whoAndWhere } from './sessionWatch';
import { createSignInTime } from 'utils/signInTime';
import { noteUse } from 'utils/signInUse';

// Nothing cached stays once the signed-in person or their organisation changes, here or in another tab
const sessionWatch = createSessionWatch();
// When this sign-in ends, and what the page says about it (components/SignInTime.js)
const signInTime = createSignInTime({
  isShown: (person) => (isHalfAnswer(person) ? null : whoAndWhere(person) === sessionWatch.shown())
});

// ==============================|| REDUX TOOLKIT - MAIN STORE ||============================== //

const store = configureStore({
  reducer: reducers,
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      serializableCheck: {
        ignoredActions: [
          // Ignore RTK Query actions that may contain non-serializable values
          'persist/PERSIST',
          'persist/REHYDRATE',
          'persist/REGISTER',
        ],
      },
    }).concat(
      projectApi.middleware,
      notificationApi.middleware,
      createEventMiddleware(), // Add domain events middleware
      sessionWatch.middleware
    ),
});

// Initialize event handlers after store creation
initializeEventHandlers(store);

// Initialize cross-domain event handlers for Groups ↔ Agenda communication
initializeCrossDomainHandlers(store);

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  signInTime.listen();
  // What was typed stays on a page whose sign-in ran out: its window covers the page until they sign in again
  listenToOtherTabs(sessionWatch.shown, { isHeld: signInTime.isHeld });
  noteUse({ isCounted: () => signInTime.now().phase === 'on', tell: signInTime.use });
}

const { dispatch } = store;

const useDispatch = () => useAppDispatch();
const useSelector = useAppSelector;

export { store, signInTime, dispatch, useSelector, useDispatch };
