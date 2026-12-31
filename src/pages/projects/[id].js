import React, { useEffect, useMemo, useState } from "react";
import NextLink from 'next/link';

// material-ui
import { Box, Button, Stack, Typography, useTheme, alpha } from '@mui/material';
import { LockOutlined, ArrowLeftOutlined } from '@ant-design/icons';

// hooks
import useProjectId from "hooks/useProjectId";
import useUser from "hooks/useUser";

//REDUX
import { useDispatch } from "store";
import { clearLoading } from "store/reducers/loading";

// Entity store actions - needed to sync on cache hits (onQueryStarted only fires on cache MISS)
import { participantsReceived, updateMetadata } from "store/entities/participantsSlice";
import { groupsReceived } from "store/entities/groupsSlice";
import { eventsReceived } from "store/entities/eventsSlice";
import { currentProjectSet } from "store/entities/settingsSlice";
import { setAgendaData } from "store/reducers/project/agenda";
import { setSettingsData } from "store/reducers/project/settings";

// RTK Query hooks for CQRS pattern
import {
  projectApi,
  useGetProjectSettingsQuery,
  useGetProjectAgendaQuery,
  useGetProjectParticipantsQuery,
  useGetNeedsAnalysisQuery
} from "store/api/projectApi";

// project imports
import Layout from "layout";
import Page from "components/Page";
import Loader from "components/Loader";
import { APP_DEFAULT_PATH } from 'config';

import ProjectPage from "../../sections/apps/project-manager/Poject-page/ProjectPage";

// ==============================|| ACCESS DENIED COMPONENT ||============================== //

function ProjectAccessDenied({ projectId }) {
  const theme = useTheme();

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '60vh',
        textAlign: 'center',
        px: 3
      }}
    >
      <Box
        sx={{
          width: 80,
          height: 80,
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          bgcolor: alpha(theme.palette.error.main, 0.1),
          mb: 3
        }}
      >
        <LockOutlined style={{ fontSize: 40, color: theme.palette.error.main }} />
      </Box>

      <Typography variant="h3" gutterBottom>
        Access Denied
      </Typography>

      <Typography
        variant="body1"
        color="textSecondary"
        sx={{ maxWidth: 400, mb: 1 }}
      >
        You don't have permission to view this project. Contact your administrator if you believe you should have access.
      </Typography>

      <Typography
        variant="body2"
        color="textSecondary"
        sx={{ mb: 4 }}
      >
        Project ID: {projectId}
      </Typography>

      <Stack direction="row" spacing={2}>
        <NextLink href="/projects" passHref legacyBehavior>
          <Button
            variant="contained"
            startIcon={<ArrowLeftOutlined />}
          >
            Back to Projects
          </Button>
        </NextLink>
        <NextLink href={APP_DEFAULT_PATH} passHref legacyBehavior>
          <Button variant="outlined">
            Go to Dashboard
          </Button>
        </NextLink>
      </Stack>
    </Box>
  );
}

// ==============================|| ROUTER ||============================== //

// The project is not there, or not this person's to see
const isRefused = (error) => {
  const status = error?.originalStatus || error?.status;
  return [401, 403, 404].includes(status) || ['NOT_FOUND', 'RESOURCE_NOT_IN_ORGANIZATION'].includes(error?.data?.code);
};

function ProjectDefault() {
  const projectId = useProjectId();
  const dispatch = useDispatch();
  const { user } = useUser();

  // Check if user has permission to open projects
  const canOpenProject = useMemo(() => {
    const permissions = user?.permissions || [];
    const isAdmin = user?.role?.toLowerCase() === 'admin';
    if (isAdmin) return true;
    return permissions.includes('projects:open') || permissions.includes('*:*') || permissions.includes('projects:*');
  }, [user?.permissions, user?.role]);

  // The project whose data the stores hold
  const [filledFor, setFilledFor] = useState(null);

  // The stores below hold one project: this one. Answers about any other project stay out of them.
  useEffect(() => {
    dispatch(currentProjectSet(projectId));
    return () => {
      dispatch(currentProjectSet(null));
      setFilledFor(null);
    };
  }, [projectId, dispatch]);

  // The assessments themselves are changed on the course pages: what their tab saved on an earlier visit
  // is not used again
  useEffect(() => {
    if (projectId) dispatch(projectApi.util.invalidateTags([{ type: 'ProjectAssessments', id: projectId }]));
  }, [projectId, dispatch]);

  // Use RTK Query for all project data (CQRS pattern)
  // `currentData`, not `data`: when the address changes from one project to another, `data` is still
  // the first project's until the second one's answer is there.
  // The settings and the agenda are also changed outside these queries, so on a return visit their saved
  // answers are shown first and then checked (`refetchOnMountOrArgChange`)
  // Participants query is PRIMARY - fetched first and normalized to entities store
  // Data is not used directly here, but normalizes to entities for child components
  const {
    currentData: participantsData,
    isLoading: participantsLoading,
    error: participantsError
  } = useGetProjectParticipantsQuery(projectId, { skip: !projectId, refetchOnMountOrArgChange: true });

  const {
    currentData: settingsData,
    isLoading: settingsLoading,
    error: settingsError
  } = useGetProjectSettingsQuery(projectId, {
    skip: !projectId,
    refetchOnMountOrArgChange: true
  });

  // Dashboard query removed - dashboard metrics now computed via derived selectors
  // from already-loaded projectSettings, projectAgenda, and entity data

  // Agenda reads participants from normalized entities store (not from its own fetch)
  const {
    currentData: agendaData,
    isLoading: agendaLoading,
    error: agendaError
  } = useGetProjectAgendaQuery(projectId, {
    skip: !projectId,
    refetchOnMountOrArgChange: true
  });

  // Needs analysis - auto-creates empty record on first access
  useGetNeedsAnalysisQuery(projectId, { skip: !projectId });

  // Clear global loading state when all queries are done
  useEffect(() => {
    if (!participantsLoading && !settingsLoading && !agendaLoading) {
      dispatch(clearLoading());
    }
  }, [participantsLoading, settingsLoading, agendaLoading, dispatch]);

  // Sync entity stores from RTK Query data (covers both cache hits AND fresh fetches)
  // onQueryStarted only fires on network requests (cache MISS), so on cache hits
  // the entity stores would be stale without this sync.
  // The two older stores (agenda and settings) are also changed outside these queries: when one already
  // holds this project, it is at least as new as the saved answer, and it is left alone.
  useEffect(() => {
    if (agendaData && projectId) {
      dispatch((_, getState) => {
        if (getState().projectAgenda.projectInfo?.id !== projectId) dispatch(setAgendaData(agendaData));
      });
      dispatch(groupsReceived(agendaData?.groups || []));
      const eventsWithProjectId = (agendaData?.events || []).map(event => ({
        ...event,
        projectId
      }));
      dispatch(eventsReceived(eventsWithProjectId));
    }
  }, [agendaData, projectId, dispatch]);

  useEffect(() => {
    if (participantsData && projectId) {
      const validParticipants = participantsData?.filter(p => p && p.participant) || [];
      dispatch(participantsReceived(validParticipants));
      dispatch(updateMetadata({
        projectId,
        totalCount: validParticipants.length,
        lastFetch: new Date().toISOString()
      }));
    }
  }, [participantsData, projectId, dispatch]);

  useEffect(() => {
    if (settingsData && projectId) {
      dispatch((_, getState) => {
        if (getState().projectSettings.projectId !== projectId) dispatch(setSettingsData({ data: settingsData }));
      });
    }
  }, [settingsData, projectId, dispatch]);

  // This effect comes last: the stores are filled by the effects above
  useEffect(() => {
    if (participantsData && settingsData && agendaData) setFilledFor(projectId);
  }, [participantsData, settingsData, agendaData, projectId]);

  // Show loader while any query is loading
  const isLoading = participantsLoading || settingsLoading || agendaLoading;
  if (isLoading) return <Loader />;

  // Check permission to open projects
  if (!canOpenProject) {
    return <ProjectAccessDenied projectId={projectId} />;
  }

  // Block access to archived projects
  if (settingsData?.project?.status === 'archived') {
    return <ProjectAccessDenied projectId={projectId} />;
  }

  // Show error if any query failed. When only the check of a saved answer failed, the page stays,
  // unless the server refused it
  const [error] = [[participantsError, participantsData], [settingsError, settingsData], [agendaError, agendaData]]
    .filter(([failure, saved]) => failure && (!saved || isRefused(failure)))
    .map(([failure]) => failure);
  if (error) {
    // Check if it's an access denied / not found error (404)
    const status = error?.status || error?.originalStatus;
    const errorCode = error?.data?.code;

    if (status === 404 || errorCode === 'NOT_FOUND' || errorCode === 'RESOURCE_NOT_IN_ORGANIZATION') {
      return <ProjectAccessDenied projectId={projectId} />;
    }

    // Show generic error for other error types
    return (
      <div style={{ padding: '20px', textAlign: 'center' }}>
        <h2>Error loading project</h2>
        <p>{error?.data?.error || error?.message || 'Failed to load project data'}</p>
      </div>
    );
  }

  // Nothing of the page is shown or clickable while the stores hold another project. This also closes
  // every panel, dialog and menu when the address changes from one project to another
  if (!projectId || filledFor !== projectId) return <Loader />;

  return <ProjectPage projectId={projectId} />;
}

ProjectDefault.getLayout = function getLayout(page) {
  return <Layout>{page}</Layout>;
};

export default ProjectDefault;
