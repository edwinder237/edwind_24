import React, { useCallback, useState, useEffect } from 'react';
import PropTypes from 'prop-types';
import { useSelector, useDispatch } from 'store';
import { Box, Button, Typography, Dialog, Alert } from '@mui/material';
import { useGetProjectParticipantsQuery, useGetAvailableRolesQuery, projectApi, refreshAnswers, TAB_ASKS_AFTER } from 'store/api/projectApi';

// Project imports
import MainCard from 'components/MainCard';
import Loader from 'components/Loader';
import { answerOf } from 'utils/refusalText';
import useProjectId from 'hooks/useProjectId';
import { PopupTransition } from 'components/@extended/Transitions';

// CQRS architecture with commands and events
import { selectAllParticipants } from 'store/entities/participantsSlice';
import { selectAllGroups } from 'store/entities/groupsSlice';
import { selectProjectCurriculums } from 'store/entities/settingsSlice';
import { participantCommands } from 'store/commands';
import { useSendParticipantCredentials } from './hooks/useSendParticipantCredentials';
import { useSendSatisfactionSurvey } from './hooks/useSendSatisfactionSurvey';

// Components
import ReactTable from './components/ReactTable';
import EmailAccessDialog from 'components/EmailAccessDialog';
import SatisfactionSurveyDialog from 'components/SatisfactionSurveyDialog';
import DeleteCard from 'components/cards/DeleteCard';
import ParticipantDetailsDrawer from '../../../Participant-Dialog/ParticipantDetailsDrawer';
import AddParticipantOptionsDialog from './AddParticipantOptionsDialog';
import BulkCredentialUploadDialog from './BulkCredentialUploadDialog';

// Domain events integration
import eventBus from 'store/events/EventBus';

/**
 * ParticipantsTable using CQRS Architecture (Presentational Component)
 *
 * Simple and clean implementation:
 * - Reads from normalized entities store (hydrated by ParticipantsDrawer via RTK Query)
 * - Commands for mutations
 * - Domain events automatically handled by RTK Query integration
 */
const ParticipantsTable = React.memo(({ index, initialAction = null }) => {
  const dispatch = useDispatch();

  const projectId = useProjectId();
  const projectTitle = useSelector(state => state.projectSettings?.projectInfo?.title);

  // Use RTK Query to get loading/error states for participants
  const {
    isLoading: loadingParticipants,
    isFetching: refreshingParticipants,
    error: participantsError
  } = useGetProjectParticipantsQuery(projectId, {
    skip: !projectId,
    refetchOnMountOrArgChange: TAB_ASKS_AFTER
  });

  // Fetch available roles for bulk assignment
  const {
    data: availableRoles = [],
    isLoading: rolesLoading
  } = useGetAvailableRolesQuery(projectId, {
    skip: !projectId
  });

  // Read participants from normalized entities store (CQRS Read Model)
  // Data is already fetched and normalized by projects/[id].js via useGetProjectParticipantsQuery
  const participants = useSelector(selectAllParticipants);

  // Read groups from normalized entities store (CQRS Read Model)
  // Data is already fetched and normalized by projects/[id].js via useGetProjectAgendaQuery
  const groups = useSelector(selectAllGroups);

  // Derive loading/error states
  const loading = loadingParticipants;
  const refreshing = refreshingParticipants;
  const error = participantsError;

  // Refresh function that invalidates RTK Query cache to trigger refetch
  const refreshData = useCallback(() => {
    if (projectId) {
      dispatch(projectApi.util.invalidateTags([
        { type: 'ProjectParticipants', id: parseInt(projectId) }
      ]));
    }
  }, [dispatch, projectId]);

  // Table UI state management (inlined from useTableState hook)
  const [emailAccessDialog, setEmailAccessDialog] = useState(false);
  const [showOptionsDialog, setShowOptionsDialog] = useState(false);
  const [selectedParticipants, setSelectedParticipants] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [editableRowIndex, setEditableRowIndex] = useState(null);
  const [removeDialogOpen, setRemoveDialogOpen] = useState(false);
  const [peopleToRemove, setPeopleToRemove] = useState({ ids: [], who: '' });

  // Dialog handlers
  const handleAdd = useCallback(() => {
    // Show the unified options dialog
    setShowOptionsDialog(true);
  }, []);

  const handleOptionsDialogClose = useCallback(() => {
    setShowOptionsDialog(false);
  }, []);

  const handleEmailAccessDialog = useCallback(() => {
    setEmailAccessDialog(prev => !prev);
  }, []);

  // Selection handlers - prevent unnecessary updates
  const handleSelectionChange = useCallback(({ selectedParticipants: newParticipants, selectedIds: newIds }) => {
    setSelectedParticipants(prev => {
      // Only update if actually different
      if (prev.length !== newParticipants.length ||
          prev.some((p, i) => p?.id !== newParticipants[i]?.id)) {
        return newParticipants;
      }
      return prev;
    });

    setSelectedIds(prev => {
      // Only update if actually different
      if (prev.length !== newIds.length ||
          prev.some((id, i) => id !== newIds[i])) {
        return newIds;
      }
      return prev;
    });
  }, []);

  // Email sending hook for participant credentials
  const { handleSendEmail } = useSendParticipantCredentials();

  // Satisfaction survey state
  const [surveyDialog, setSurveyDialog] = useState(false);
  const [curriculumSurveys, setCurriculumSurveys] = useState([]);
  const [surveysLoading, setSurveysLoading] = useState(false);
  const [surveysFailed, setSurveysFailed] = useState(false);

  const handleSurveyDialog = useCallback(() => {
    setSurveyDialog(prev => !prev);
  }, []);

  // Survey sending hook
  const { handleSendSurvey } = useSendSatisfactionSurvey();

  // Get project curriculums to fetch surveys
  const projectCurriculums = useSelector(selectProjectCurriculums);

  // Fetch satisfaction surveys from project's curriculum
  const fetchSurveys = useCallback(async () => {
    setSurveysFailed(false);
    if (!projectCurriculums || projectCurriculums.length === 0) {
      setCurriculumSurveys([]);
      return;
    }

    setSurveysLoading(true);
    try {
      // Fetch surveys from all curriculums assigned to this project
      const allSurveys = [];
      for (const pc of projectCurriculums) {
        const curriculumId = pc.curriculumId || pc.curriculum?.id;
        if (!curriculumId) continue;

        const data = await answerOf(await fetch(`/api/curriculum-surveys/list?curriculumId=${curriculumId}`));
        // Filter to post_training (L1 satisfaction) surveys only
        allSurveys.push(...(data.surveys || []).filter(s => s.surveyType === 'post_training'));
      }
      setCurriculumSurveys(allSurveys);
    } catch (err) {
      console.error('[ParticipantsTable] Error fetching curriculum surveys:', err);
      setCurriculumSurveys([]);
      setSurveysFailed(true);
    } finally {
      setSurveysLoading(false);
    }
  }, [projectCurriculums]);

  useEffect(() => {
    fetchSurveys();
  }, [fetchSurveys]);

  // Bulk credential upload state
  const [credentialUploadOpen, setCredentialUploadOpen] = useState(false);

  const handleOpenCredentialUpload = useCallback(() => {
    setCredentialUploadOpen(true);
  }, []);

  const handleCloseCredentialUpload = useCallback(() => {
    setCredentialUploadOpen(false);
  }, []);

  const handleCredentialUploadComplete = useCallback(() => {
    if (projectId) {
      dispatch(refreshAnswers('ProjectParticipants'));
    }
  }, [dispatch, projectId]);

  // Participant drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedParticipant, setSelectedParticipant] = useState(null);

  // Domain events subscription for real-time updates
  useEffect(() => {
    if (!projectId) return;

    // Subscribe to participant-related events

    // Subscribe to events
    const unsubscribe1 = eventBus.subscribe('participant.add.completed' );
    const unsubscribe2 = eventBus.subscribe('participant.update.completed');
    const unsubscribe3 = eventBus.subscribe('participant.remove.completed');

    // Cleanup subscriptions
    return () => {
      unsubscribe1();
      unsubscribe2();
      unsubscribe3();
    };
  }, [projectId, dispatch]);

  // Enhanced participant view handler
  const handleViewParticipant = useCallback((participantData) => {
    // Publish domain event
    eventBus.publish('participant.view.requested', {
      projectId,
      participantId: participantData.id,
      timestamp: new Date().toISOString()
    });

    // Transform data for drawer
    const participant = {
      id: participantData.participant?.id, // UUID from participants table
      projectParticipantId: participantData.id, // Numeric ID from project_participants table
      firstName: participantData.participant?.firstName,
      lastName: participantData.participant?.lastName,
      email: participantData.participant?.email,
      phone: participantData.participant?.phone,
      role: participantData.participant?.role,
      participantStatus: participantData.participant?.participantStatus, // Global participant status (e.g., LOA)
      note: participantData.note // Note from project_participants table
    };

    setSelectedParticipant(participant);
    setDrawerOpen(true);
  }, [projectId]);

  const handleCloseDrawer = useCallback(() => {
    setDrawerOpen(false);
    setSelectedParticipant(null);
  }, []);

  // Direct command handlers (proper CQRS pattern)
  const handleAddParticipant = useCallback(async (newParticipant) => {
    try {
      const result = await dispatch(participantCommands.addParticipant({
        projectId,
        participantData: newParticipant
      }));

      // Check if the command was successful
      if (!result.error) {
        return { success: true };
      }
      return { success: false, error: { message: result.payload?.error } }; // the reason, as the command shows it
    } catch (error) {
      // Return error result
      return { success: false, error };
    }
  }, [dispatch, projectId]);

  // Handler for bulk participant addition (existing participants)
  const handleAddMultipleParticipants = useCallback(async (bulkData) => {
    try {
      const result = await dispatch(participantCommands.addMultipleParticipants({
        projectId,
        participants: bulkData.participants
      }));

      // Check if the command was successful
      if (!result.error) {
        return { success: true };
      }
      return { success: false, error: result.error };
    } catch (error) {
      // Return error result
      return { success: false, error };
    }
  }, [dispatch, projectId]);

  // Handler for CSV import
  const handleImportCSV = useCallback(async (participants) => {
    try {
      const result = await dispatch(participantCommands.importParticipants({
        projectId,
        participants,
        importType: 'csv'
      }));

      // Check if the command was successful
      if (!result.error) {
        return {
          success: true,
          data: result.payload.data
        };
      }
      return { success: false, error: result.error };
    } catch (error) {
      // Return error result
      return { success: false, error };
    }
  }, [dispatch, projectId]);

  const handleUpdateParticipant = useCallback(async (participantId, updates) => {
    await dispatch(participantCommands.updateParticipant({ 
      participantId, 
      updates,
      projectId,
      index,
      participants,
      groups
    })).unwrap();
  }, [dispatch, projectId, index, participants, groups]);

  // Taking people out of the project asks first
  const askBeforeRemoving = useCallback((ids) => {
    const person = participants.find((p) => p.id === ids[0])?.participant;
    const name = [person?.firstName, person?.lastName].filter(Boolean).join(' ') || person?.email;
    setPeopleToRemove({ ids, who: ids.length === 1 ? (name ? `"${name}"` : 'this person') : `these ${ids.length} people` });
    setRemoveDialogOpen(true);
  }, [participants]);

  const handleRemoveParticipant = useCallback((participantId) => {
    askBeforeRemoving([participantId]);
  }, [askBeforeRemoving]);

  // Handler for bulk delete from Actions dropdown
  const handleRemoveMultipleParticipants = useCallback((participantIds) => {
    // Validate input
    if (!participantIds || participantIds.length === 0) {
      return;
    }

    askBeforeRemoving(participantIds);
  }, [askBeforeRemoving]);

  const handleCancelRemove = useCallback(() => {
    setRemoveDialogOpen(false);
  }, []);

  const handleConfirmRemove = useCallback(async () => {
    // A second click while the question closes does nothing
    if (!removeDialogOpen) return;
    setRemoveDialogOpen(false);

    const { ids } = peopleToRemove;
    if (ids.length === 1) {
      await dispatch(participantCommands.removeParticipant({
        participantId: ids[0],
        projectId
      }));
    } else {
      await dispatch(participantCommands.removeMultipleParticipants({
        participantIds: ids,
        projectId
      }));
    }
  }, [dispatch, projectId, removeDialogOpen, peopleToRemove]);

  // Handler for bulk role assignment from Actions dropdown
  const handleBulkAssignRole = useCallback(async (roleId, participantIds) => {
    // Validate input
    if (!participantIds || participantIds.length === 0) {
      return;
    }

    // Get the participant UUIDs from project_participants IDs
    // The participantIds passed are project_participant IDs, we need the actual participant UUIDs
    const participantUuids = participantIds
      .map(id => {
        const enrollment = participants.find(p => p.id === id);
        return enrollment?.participant?.id;
      })
      .filter(Boolean);

    if (participantUuids.length === 0) {
      return;
    }

    // Find role name for display
    const role = availableRoles.find(r => r.id === roleId);
    const roleName = role?.title || 'No Role';

    await dispatch(participantCommands.bulkAssignRole({
      participantIds: participantUuids,
      roleId,
      roleName
    }));
  }, [dispatch, participants, availableRoles]);

  // Handler for bulk group assignment from Actions dropdown
  const handleBulkAssignGroup = useCallback(async (groupId, participantIds) => {
    // Validate input
    if (!participantIds || participantIds.length === 0) {
      return;
    }

    // Find group name for display
    const group = groups.find(g => g.id === groupId);
    const groupName = group?.groupName || 'Unknown Group';

    // For group assignment, we use project_participant IDs directly
    // (group_participants links to project_participants, not participants)
    await dispatch(participantCommands.bulkAssignGroup({
      participantIds,
      groupId,
      projectId,
      groupName
    }));
  }, [dispatch, groups, projectId]);

  // Show loading state
  if (loading && !refreshing) {
    return <Loader />;
  }

  // Show error state
  if (error && !loading) {
    return (
      <MainCard>
        <Box sx={{ p: 3 }}>
          <Alert
            severity="error"
            action={
              <Button
                color="inherit"
                size="small"
                onClick={refreshData}
              >
                Retry
              </Button>
            }
          >
            <Typography variant="subtitle2" gutterBottom>
              Failed to load participants
            </Typography>
            <Typography variant="body2">
              {error?.data?.message || error?.message || 'An error occurred while loading participants. Please try again.'}
            </Typography>
          </Alert>
        </Box>
      </MainCard>
    );
  }

  return (
    <>
      <MainCard
        content={false}
        sx={{ 
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
          '& .MuiCardContent-root': {
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            overflow: 'hidden'
          }
        }}
      >
        <Box sx={{ 
          flex: 1, 
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
          overflow: 'hidden'
        }}>
          <ReactTable
            data={participants}
            onAdd={handleAdd}
            onUpdate={handleUpdateParticipant}
            onRemove={handleRemoveParticipant}
            onRemoveMany={handleRemoveMultipleParticipants}
            globalLoading={loading || refreshing}
            onSelectionChange={handleSelectionChange}
            onEmailAccess={handleEmailAccessDialog}
            editableRowIndex={editableRowIndex}
            setEditableRowIndex={setEditableRowIndex}
            onRefresh={refreshData}
            onViewParticipant={handleViewParticipant}
            refreshing={refreshing}
            hideToolbar={false}
            roles={availableRoles}
            rolesLoading={rolesLoading}
            onAssignRole={handleBulkAssignRole}
            groups={groups}
            groupsLoading={false}
            onAssignGroup={handleBulkAssignGroup}
            onUploadCredentials={handleOpenCredentialUpload}
            onSendSurvey={handleSurveyDialog}
          />
        </Box>
      </MainCard>

      {/* Unified Add Participant Dialog */}
      <AddParticipantOptionsDialog
        open={showOptionsDialog}
        onClose={handleOptionsDialogClose}
        groups={groups}
        existingParticipants={participants}
        onAddSingle={handleAddParticipant}
        onAddMultiple={handleAddMultipleParticipants}
        onImportCSV={handleImportCSV}
      />

      {/* Email Access Dialog */}
      <EmailAccessDialog
        open={emailAccessDialog}
        onClose={handleEmailAccessDialog}
        selectedParticipants={selectedParticipants}
        onSend={handleSendEmail}
      />

      {/* Satisfaction Survey Dialog */}
      <SatisfactionSurveyDialog
        open={surveyDialog}
        onClose={handleSurveyDialog}
        selectedParticipants={selectedParticipants}
        surveys={curriculumSurveys}
        onSend={handleSendSurvey}
        loading={surveysLoading}
        onRetry={surveysFailed ? fetchSurveys : undefined}
      />

      {/* Bulk Credential Upload Dialog */}
      <BulkCredentialUploadDialog
        open={credentialUploadOpen}
        onClose={handleCloseCredentialUpload}
        participants={participants}
        projectId={projectId}
        projectTitle={projectTitle}
        onComplete={handleCredentialUploadComplete}
      />

      {/* Asks before people are removed */}
      <DeleteCard
        open={removeDialogOpen}
        onClose={handleCancelRemove}
        onDelete={handleConfirmRemove}
        title={peopleToRemove.ids.length === 1 ? 'Remove Participant' : 'Remove Participants'}
        message={`Are you sure you want to remove ${peopleToRemove.who} from this project? This also takes them out of its groups and planned sessions. The sessions they attended stay in the training records.`}
        deleteLabel="Remove"
      />

      {/* Participant Drawer */}
      <ParticipantDetailsDrawer
        open={drawerOpen}
        onClose={handleCloseDrawer}
        participant={selectedParticipant}
        projectId={projectId}
      />
    </>
  );
});

ParticipantsTable.propTypes = {
  index: PropTypes.number,
  initialAction: PropTypes.string,
};

ParticipantsTable.displayName = 'ParticipantsTable';

export default ParticipantsTable;