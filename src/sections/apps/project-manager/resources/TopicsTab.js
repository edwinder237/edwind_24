import { useState, useEffect, useMemo } from 'react';
import { useDispatch } from 'react-redux';

// material-ui
import {
  Box,
  Typography,
  Button,
  Dialog,
  TextField,
  Chip,
  IconButton,
  Tooltip,
  Alert,
  Skeleton
} from '@mui/material';
import { EditOutlined, DeleteOutlined } from '@ant-design/icons';

// project import
import ScrollX from 'components/ScrollX';
import AppTable, { SelectionCell, SelectionHeader } from 'components/AppTable';
import { DataTableSkeleton } from 'components/DataTable';
import MainCard from 'components/MainCard';
import AlertTopicDelete from 'sections/apps/project-manager/resources/AlertTopicDelete';
import { openSnackbar } from 'store/reducers/snackbar';
import { useGetTopicsQuery, useCreateTopicMutation, useUpdateTopicMutation, useDeleteTopicMutation } from 'store/api/configurationApi';
import { refusalOf } from 'store/api/organizationApi';

// assets
import { PlusOutlined } from '@ant-design/icons';

// ==============================|| TOPICS TAB ||============================== //

const NO_TOPICS = [];
const BY_TITLE = { id: 'title', desc: false };

function TopicsTab() {
  const dispatch = useDispatch();
  const [open, setOpen] = useState(false);
  const [editingTopic, setEditingTopic] = useState(null);
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    color: '',
    icon: ''
  });
  const [errorMessage, setErrorMessage] = useState('');

  // The topics, asked each time the tab opens and after each saved change, with the loader each time, as before
  const topicsAnswer = useGetTopicsQuery(undefined, { refetchOnMountOrArgChange: true });
  // The same list and the same sort for every render of the same answer: the table resets only for a new one
  const topics = useMemo(() => topicsAnswer.data ?? NO_TOPICS, [topicsAnswer.data]);
  const loading = topicsAnswer.isFetching || topicsAnswer.isUninitialized;
  const [createTopic] = useCreateTopicMutation();
  const [updateTopic] = useUpdateTopicMutation();
  const [deleteTopic] = useDeleteTopicMutation();

  // Delete alert state
  const [deleteAlert, setDeleteAlert] = useState({
    open: false,
    title: '',
    usageCount: 0,
    topicId: null
  });

  useEffect(() => {
    if (!topicsAnswer.error) return;
    console.error('Failed to fetch topics:', topicsAnswer.error);
    const message = refusalOf(topicsAnswer.error, 'Failed to load topics');
    setErrorMessage(message);
    dispatch(
      openSnackbar({
        open: true,
        message,
        variant: 'alert',
        alert: { color: 'error' }
      })
    );
  }, [topicsAnswer.error, dispatch]);

  const handleAdd = () => {
    setEditingTopic(null);
    setFormData({ title: '', description: '', color: '', icon: '' });
    setErrorMessage('');
    setOpen(true);
  };

  const handleEdit = (topic) => {
    setEditingTopic(topic);
    setFormData({
      title: topic.title || '',
      description: topic.description || '',
      color: topic.color || '',
      icon: topic.icon || ''
    });
    setErrorMessage('');
    setOpen(true);
  };

  const handleDelete = (topic) => {
    setDeleteAlert({
      open: true,
      title: topic.title,
      usageCount: topic.usageCount || 0,
      topicId: topic.id
    });
  };

  const handleDeleteConfirm = async (confirmed) => {
    if (confirmed && deleteAlert.topicId) {
      try {
        // The topics, and the projects' settings where open, are asked again after it
        await deleteTopic(deleteAlert.topicId).unwrap();
        setErrorMessage('');
        dispatch(
          openSnackbar({
            open: true,
            message: `Topic "${deleteAlert.title}" deleted successfully`,
            variant: 'alert',
            alert: { color: 'success' }
          })
        );
      } catch (error) {
        console.error('Failed to delete topic:', error);
        const message = refusalOf(error, 'Failed to delete topic');
        setErrorMessage(message);
        dispatch(
          openSnackbar({
            open: true,
            message,
            variant: 'alert',
            alert: { color: 'error' }
          })
        );
      }
    }

    setDeleteAlert({
      open: false,
      title: '',
      usageCount: 0,
      topicId: null
    });
  };

  const handleSubmit = async () => {
    if (!formData.title?.trim()) {
      setErrorMessage('Topic title is required');
      return;
    }

    try {
      setErrorMessage('');

      // The topics, and the projects' settings where open, are asked again after it
      if (editingTopic) {
        await updateTopic({ id: editingTopic.id, body: formData }).unwrap();
      } else {
        await createTopic(formData).unwrap();
      }

      setOpen(false);
      setFormData({ title: '', description: '', color: '', icon: '' });
      setEditingTopic(null);

      dispatch(
        openSnackbar({
          open: true,
          message: editingTopic
            ? `Topic "${formData.title}" updated successfully`
            : `Topic "${formData.title}" created successfully`,
          variant: 'alert',
          alert: { color: 'success' }
        })
      );
    } catch (error) {
      // The window stays open with what was typed
      console.error('Failed to save topic:', error);
      const message = refusalOf(error, 'Failed to save topic');
      setErrorMessage(message);
      dispatch(
        openSnackbar({
          open: true,
          message,
          variant: 'alert',
          alert: { color: 'error' }
        })
      );
    }
  };

  const handleClose = () => {
    setOpen(false);
    setFormData({ title: '', description: '', color: '', icon: '' });
    setEditingTopic(null);
    setErrorMessage('');
  };

  // Table columns configuration
  const columns = useMemo(
    () => [
      {
        Header: SelectionHeader,
        accessor: 'selection',
        Cell: SelectionCell,
        disableSortBy: true,
        disableFilters: true,
      },
      {
        Header: 'ID',
        accessor: 'id',
        className: 'cell-center',
        Cell: ({ value }) => (
          <Typography variant="body2" sx={{
            color: "text.secondary"
          }}>
            #{value}
          </Typography>
        ),
      },
      {
        Header: 'Topic Title',
        accessor: 'title',
        Cell: ({ row }) => (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            {row.original.icon && (
              <span style={{ fontSize: '16px' }}>{row.original.icon}</span>
            )}
            <Chip
              label={row.original.title}
              variant="outlined"
              size="small"
              sx={{
                borderColor: row.original.color || 'primary.main',
                color: row.original.color || 'primary.main',
              }}
            />
          </Box>
        ),
      },
      {
        Header: 'Description',
        accessor: 'description',
        Cell: ({ value }) => (
          <Typography variant="body2" sx={{
            color: "text.secondary"
          }}>
            {value || 'No description'}
          </Typography>
        ),
      },
      {
        Header: 'Usage Count',
        accessor: 'usageCount',
        className: 'cell-center',
        Cell: ({ value }) => (
          <Typography variant="body2">
            {value || 0} courses/modules
          </Typography>
        ),
      },
      {
        Header: 'Actions',
        accessor: 'actions',
        disableSortBy: true,
        disableFilters: true,
        className: 'cell-center',
        Cell: ({ row }) => (
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Tooltip title="Edit topic">
              <IconButton
                size="small"
                onClick={(e) => {
                  e.stopPropagation();
                  handleEdit(row.original);
                }}
              >
                <EditOutlined />
              </IconButton>
            </Tooltip>
            <Tooltip title="Delete topic">
              <IconButton
                size="small"
                color="error"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDelete(row.original);
                }}
              >
                <DeleteOutlined />
              </IconButton>
            </Tooltip>
          </Box>
        ),
      },
    ],
    []
  );

  if (loading) {
    return (
      <>
        <Box sx={{ mb: 3 }}>
          <Skeleton variant="text" width={600} height={24} />
        </Box>
        <DataTableSkeleton rows={10} columns={5} />
      </>
    );
  }

  return (
    <>
      <MainCard
        title="Topics Management"
        content={false}
        secondary={
          <Button
            variant="contained"
            startIcon={<PlusOutlined />}
            onClick={handleAdd}
          >
            Add Topic
          </Button>
        }
      >
        {errorMessage && !open && (
          <Alert severity="error" sx={{ m: 2 }}>
            {errorMessage}
          </Alert>
        )}

        <ScrollX>
          <AppTable
            columns={columns}
            data={topics}
            handleAdd={handleAdd}
            addButtonText="Add Topic"
            showAddButton={false}
            csvFilename="topics-export.csv"
            emptyMessage={loading ? "Loading topics..." : "No topics available. Click 'Add Topic' to create your first topic."}
            initialPageSize={25}
            initialSortBy={BY_TITLE}
          />
        </ScrollX>
      </MainCard>

      {/* Add/Edit Dialog */}
      <Dialog
        open={open}
        onClose={handleClose}
        maxWidth="sm"
        fullWidth
        scroll="body"
        sx={{
          '& .MuiDialog-paper': {
            overflow: 'visible',
            maxHeight: '90vh',
            width: '100%',
            maxWidth: '500px',
            margin: 'auto'
          },
          '& .MuiDialog-container': {
            alignItems: 'center'
          }
        }}
      >
        <MainCard
          title={editingTopic ? 'Edit Topic' : 'Add New Topic'}
          content={false}
          secondary={
            <Button onClick={handleClose} color="secondary">
              ✕
            </Button>
          }
          sx={{
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            '& .MuiCardContent-root': {
              flex: 1,
              overflow: 'auto',
              maxHeight: 'calc(90vh - 64px)'
            }
          }}
        >
          <Box sx={{ p: 3, overflow: 'auto', maxHeight: 'inherit' }}>
            {errorMessage && (
              <Alert severity="error" sx={{ mb: 3 }}>
                {errorMessage}
              </Alert>
            )}

            <TextField
              autoFocus
              label="Topic Title"
              fullWidth
              variant="outlined"
              value={formData.title}
              onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value.toUpperCase() }))}
              placeholder="Enter topic name (e.g., DATA SCIENCE, WEB DEVELOPMENT, etc.)"
              sx={{ mb: 3 }}
              slotProps={{
                htmlInput: { style: { textTransform: 'uppercase' } }
              }}
            />

            <TextField
              label="Description"
              fullWidth
              variant="outlined"
              multiline
              rows={3}
              value={formData.description}
              onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
              placeholder="Brief description of the topic (optional)"
              sx={{ mb: 3 }}
            />

            <Box sx={{ display: 'flex', gap: 2, mb: 3 }}>
              <TextField
                label="Icon/Emoji"
                variant="outlined"
                value={formData.icon}
                onChange={(e) => setFormData(prev => ({ ...prev, icon: e.target.value }))}
                placeholder="🌐"
                sx={{ width: '120px' }}
                helperText="Emoji or icon"
                slotProps={{
                  htmlInput: { maxLength: 2, style: { textAlign: 'center', fontSize: '18px' } }
                }}
              />
              <TextField
                label="Color (Hex)"
                variant="outlined"
                value={formData.color}
                onChange={(e) => setFormData(prev => ({ ...prev, color: e.target.value }))}
                placeholder="#1976d2"
                sx={{ flex: 1 }}
                helperText="Hex color code for visual identification"
              />
            </Box>

            {/* Preview */}
            {(formData.title || formData.icon || formData.color) && (
              <Box sx={{ mb: 3, p: 2, bgcolor: 'grey.50', borderRadius: 1 }}>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>Preview:</Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  {formData.icon && (
                    <span style={{ fontSize: '16px' }}>{formData.icon}</span>
                  )}
                  <Chip
                    label={formData.title || 'Topic Title'}
                    variant="outlined"
                    size="small"
                    sx={{
                      borderColor: formData.color || 'primary.main',
                      color: formData.color || 'primary.main',
                    }}
                  />
                </Box>
                {formData.description && (
                  <Typography
                    variant="body2"
                    sx={{
                      color: "text.secondary",
                      mt: 1
                    }}>
                    {formData.description}
                  </Typography>
                )}
              </Box>
            )}

            <Box sx={{ display: 'flex', gap: 2, justifyContent: 'flex-end' }}>
              <Button onClick={handleClose} color="secondary" variant="outlined">
                Cancel
              </Button>
              <Button
                onClick={handleSubmit}
                variant="contained"
                disabled={!formData.title?.trim() || loading}
                startIcon={loading ? null : <PlusOutlined />}
              >
                {loading ? 'Saving...' : (editingTopic ? 'Update Topic' : 'Create Topic')}
              </Button>
            </Box>
          </Box>
        </MainCard>
      </Dialog>

      {/* Delete Alert */}
      <AlertTopicDelete
        title={deleteAlert.title}
        usageCount={deleteAlert.usageCount}
        open={deleteAlert.open}
        handleClose={handleDeleteConfirm}
      />
    </>
  );
}

export default TopicsTab;
