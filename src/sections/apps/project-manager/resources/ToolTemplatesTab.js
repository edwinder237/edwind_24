import { useEffect, useMemo, useState } from 'react';
import { useDispatch } from 'react-redux';

// material-ui
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  Grid,
  IconButton,
  Skeleton,
  Stack,
  TextField,
  Tooltip,
  Typography
} from '@mui/material';

// project import
import DataTable, { DataTableSkeleton } from 'components/DataTable';
import MainCard from 'components/MainCard';
import DeleteCard from 'components/cards/DeleteCard';
import { openSnackbar } from 'store/reducers/snackbar';
import {
  useGetOrganizationToolsQuery,
  useCreateOrganizationToolMutation,
  useUpdateOrganizationToolMutation,
  useDeleteOrganizationToolMutation
} from 'store/api/configurationApi';
import { refusalOf, useWaitingSinceOpen } from 'store/api/organizationApi';

// assets
import { EditOutlined, DeleteOutlined, LinkOutlined } from '@ant-design/icons';

// ==============================|| TOOL TEMPLATES TAB ||============================== //

// A refusal shows the route's own words; with no answer at all, the tab's sentence for that, as before
const saidWhy = (error, general, network) => (typeof error?.status === 'number' ? refusalOf(error, general) : network);

function ToolTemplatesTab() {
  const dispatch = useDispatch();

  // The tool templates, asked each time the tab opens and after each saved change. The loader shows until
  // this visit's answer is there, as before; after a saved change the list is replaced when its new answer comes.
  const toolsAnswer = useGetOrganizationToolsQuery(undefined, { refetchOnMountOrArgChange: true });
  const tools = useMemo(() => toolsAnswer.data ?? [], [toolsAnswer.data]);
  const loading = useWaitingSinceOpen(toolsAnswer);
  const [createOrganizationTool] = useCreateOrganizationToolMutation();
  const [updateOrganizationTool] = useUpdateOrganizationToolMutation();
  const [deleteOrganizationTool] = useDeleteOrganizationToolMutation();

  // Edit dialog state
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editingTool, setEditingTool] = useState(null);
  const [editFormData, setEditFormData] = useState({
    name: '',
    toolType: '',
    toolUrl: '',
    toolDescription: ''
  });

  // Delete dialog state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [toolToDelete, setToolToDelete] = useState(null);

  useEffect(() => {
    if (!toolsAnswer.error) return;
    console.error('Error fetching tool templates:', toolsAnswer.error);
    dispatch(
      openSnackbar({
        open: true,
        message: refusalOf(toolsAnswer.error, 'Failed to load tool templates'),
        variant: 'alert',
        alert: { color: 'error' }
      })
    );
  }, [toolsAnswer.error, dispatch]);

  const columns = useMemo(
    () => [
      {
        Header: 'Tool Name',
        accessor: 'name'
      },
      {
        Header: 'Type',
        accessor: 'toolType',
        Cell: ({ value }) =>
          value ? (
            <Chip label={value} size="small" color="primary" variant="outlined" />
          ) : (
            '-'
          )
      },
      {
        Header: 'URL',
        accessor: 'toolUrl',
        Cell: ({ value }) =>
          value ? (
            <Tooltip title={value}>
              <Typography
                variant="body2"
                color="primary"
                component="a"
                href={value}
                target="_blank"
                rel="noopener noreferrer"
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 0.5,
                  maxWidth: 250,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  textDecoration: 'none',
                  '&:hover': { textDecoration: 'underline' }
                }}
              >
                <LinkOutlined style={{ fontSize: 14 }} />
                {value}
              </Typography>
            </Tooltip>
          ) : (
            '-'
          )
      },
      {
        Header: 'Description',
        accessor: 'toolDescription',
        Cell: ({ value }) => (
          <Typography
            variant="body2"
            sx={{
              color: "text.secondary",
              maxWidth: 300,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {value || '-'}
          </Typography>
        )
      }
    ],
    []
  );

  // Handle opening the edit dialog
  const handleEditTool = (tool) => {
    setEditingTool(tool);
    setEditFormData({
      name: tool.name || '',
      toolType: tool.toolType || '',
      toolUrl: tool.toolUrl || '',
      toolDescription: tool.toolDescription || ''
    });
    setEditDialogOpen(true);
  };

  // Handle creating a new tool
  const handleCreate = () => {
    setEditingTool(null);
    setEditFormData({
      name: '',
      toolType: '',
      toolUrl: '',
      toolDescription: ''
    });
    setEditDialogOpen(true);
  };

  // Handle closing the edit dialog
  const handleCloseEditDialog = () => {
    setEditDialogOpen(false);
    setEditingTool(null);
  };

  // Handle form field changes
  const handleEditFormChange = (field, value) => {
    setEditFormData((prev) => ({
      ...prev,
      [field]: value
    }));
  };

  // Handle saving the tool
  const handleSaveTool = async () => {
    if (!editFormData.name.trim()) return;

    try {
      // The tools, and the projects' participants where open, are asked again after it
      if (editingTool) {
        // Update existing tool
        await updateOrganizationTool({ id: editingTool.id, body: editFormData }).unwrap();
        dispatch(
          openSnackbar({
            open: true,
            message: `Tool "${editFormData.name}" updated successfully`,
            variant: 'alert',
            alert: { color: 'success' }
          })
        );
      } else {
        // Create new tool
        await createOrganizationTool(editFormData).unwrap();
        dispatch(
          openSnackbar({
            open: true,
            message: `Tool "${editFormData.name}" created successfully`,
            variant: 'alert',
            alert: { color: 'success' }
          })
        );
      }
      handleCloseEditDialog();
    } catch (error) {
      // The window stays open with what was typed
      console.error('Error saving tool:', error);
      dispatch(
        openSnackbar({
          open: true,
          message: saidWhy(error, editingTool ? 'Failed to update tool' : 'Failed to create tool', 'Failed to save tool'),
          variant: 'alert',
          alert: { color: 'error' }
        })
      );
    }
  };

  // Handle opening delete dialog
  const handleDeleteTool = (tool) => {
    setToolToDelete(tool);
    setDeleteDialogOpen(true);
  };

  // Handle closing delete dialog
  const handleCloseDeleteDialog = () => {
    setDeleteDialogOpen(false);
    setToolToDelete(null);
  };

  // Handle confirmed delete
  const handleConfirmDelete = async () => {
    if (!toolToDelete) return;

    try {
      // The tools, and the projects' participants where open, are asked again after it
      await deleteOrganizationTool(toolToDelete.id).unwrap();
      dispatch(
        openSnackbar({
          open: true,
          message: `Tool "${toolToDelete.name}" deleted successfully`,
          variant: 'alert',
          alert: { color: 'success' }
        })
      );
    } catch (error) {
      console.error('Error deleting tool:', error);
      dispatch(
        openSnackbar({
          open: true,
          message: refusalOf(error, 'Failed to delete tool'),
          variant: 'alert',
          alert: { color: 'error' }
        })
      );
    } finally {
      handleCloseDeleteDialog();
    }
  };

  const renderActions = (row) => (
    <Stack direction="row" spacing={0.5}>
      <Tooltip title="Edit">
        <IconButton
          size="small"
          color="primary"
          onClick={(e) => {
            e.stopPropagation();
            handleEditTool(row.original);
          }}
        >
          <EditOutlined />
        </IconButton>
      </Tooltip>
      <Tooltip title="Delete">
        <IconButton
          size="small"
          color="error"
          onClick={(e) => {
            e.stopPropagation();
            handleDeleteTool(row.original);
          }}
        >
          <DeleteOutlined />
        </IconButton>
      </Tooltip>
    </Stack>
  );

  if (loading) {
    return (
      <>
        <Box sx={{ mb: 3 }}>
          <Skeleton variant="text" width={600} height={24} />
        </Box>
        <DataTableSkeleton rows={10} columns={4} />
      </>
    );
  }

  return (
    <>
      <Box sx={{ mb: 3 }}>
        <Typography variant="body1" sx={{
          color: "text.secondary"
        }}>
          Manage your organization&apos;s tool templates. Define tools once (name, URL, description) and reuse them when assigning access to participants — only a username and password will be needed.
        </Typography>
      </Box>

      <DataTable
        columns={columns}
        data={tools}
        createButtonLabel="Add Tool"
        onCreate={handleCreate}
        renderActions={renderActions}
        csvFilename="tool-templates-export.csv"
        emptyMessage="No tool templates found. Add your first tool to get started."
        initialPageSize={10}
      />

      {/* Edit/Create Tool Dialog */}
      <Dialog open={editDialogOpen} onClose={handleCloseEditDialog} maxWidth="sm" fullWidth>
        <MainCard title={editingTool ? 'Edit Tool Template' : 'Add New Tool Template'} content={false} sx={{ m: 0 }}>
          <DialogContent>
            <Grid container spacing={2} sx={{ mt: 1 }}>
              <Grid
                size={{
                  xs: 12,
                  sm: 6
                }}>
                <TextField
                  fullWidth
                  label="Tool Name"
                  value={editFormData.name}
                  onChange={(e) => handleEditFormChange('name', e.target.value)}
                  required
                  placeholder="e.g., Salesforce CRM"
                />
              </Grid>
              <Grid
                size={{
                  xs: 12,
                  sm: 6
                }}>
                <TextField
                  fullWidth
                  label="Tool Type"
                  value={editFormData.toolType}
                  onChange={(e) => handleEditFormChange('toolType', e.target.value)}
                  placeholder="e.g., crm, lms, dashboard"
                />
              </Grid>
              <Grid size={12}>
                <TextField
                  fullWidth
                  label="Tool URL"
                  value={editFormData.toolUrl}
                  onChange={(e) => handleEditFormChange('toolUrl', e.target.value)}
                  placeholder="https://example.com"
                />
              </Grid>
              <Grid size={12}>
                <TextField
                  fullWidth
                  label="Description"
                  value={editFormData.toolDescription}
                  onChange={(e) => handleEditFormChange('toolDescription', e.target.value)}
                  multiline
                  rows={3}
                  placeholder="Brief description of this tool and how participants should use it"
                />
              </Grid>
            </Grid>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={handleCloseEditDialog} color="secondary">
              Cancel
            </Button>
            <Button onClick={handleSaveTool} variant="contained" disabled={!editFormData.name.trim()}>
              {editingTool ? 'Save Changes' : 'Create Tool'}
            </Button>
          </DialogActions>
        </MainCard>
      </Dialog>

      {/* Delete Tool Confirmation Dialog */}
      <DeleteCard
        open={deleteDialogOpen}
        onClose={handleCloseDeleteDialog}
        onDelete={handleConfirmDelete}
        title="Delete Tool Template"
        itemName={toolToDelete?.name}
        message={`Are you sure you want to delete "${toolToDelete?.name}"? Existing participant tool accesses will not be affected.`}
      />
    </>
  );
}

export default ToolTemplatesTab;
