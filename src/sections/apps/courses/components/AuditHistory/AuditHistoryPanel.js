import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Box,
  Typography,
  Paper,
  Tabs,
  Tab,
  CircularProgress,
  Alert,
  Button,
  Stack,
  Chip,
  Divider,
} from '@mui/material';
import {
  History as HistoryIcon,
  Refresh as RefreshIcon,
  School as CourseIcon,
  ViewModule as ModuleIcon,
  Assignment as ActivityIcon,
  Event as EventIcon,
} from '@mui/icons-material';
import axios from 'utils/axios';
import { browserTimeZone } from 'utils/projectZone';
import { refusalText } from 'utils/refusalText';
import AuditLogEntry from './AuditLogEntry';
import AuditLogFilters from './AuditLogFilters';

const ITEMS_PER_PAGE = 20;

/**
 * The changes of a course
 * @param {Object} course - The saved course: when it is another one, its history is read again
 * @param {boolean} isOpen - Whether the panel can be seen: only then is anything asked
 */
const AuditHistoryPanel = ({ course, isOpen }) => {
  const courseId = course?.id;
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [courseInfo, setCourseInfo] = useState(null);
  const [pagination, setPagination] = useState({ total: 0, hasMore: false });
  const [activeTab, setActiveTab] = useState(0);
  const [filters, setFilters] = useState({
    entityType: '',
    actionType: '',
    startDate: '',
    endDate: '',
  });

  // Tab to entity type mapping
  const tabEntityType = ['', 'course', 'module', 'activity', 'event'];

  const asked = useRef(0);

  /** Reads the changes after the first `skip` ones, which are on the screen already. An answer that came too late is left out */
  const fetchHistory = useCallback(async (skip = 0) => {
    if (!courseId) return;
    const question = ++asked.current;

    try {
      setLoading(true);
      setError(null);

      const entityType = tabEntityType[activeTab] || filters.entityType;

      const params = new URLSearchParams({
        limit: ITEMS_PER_PAGE,
        offset: skip,
        timezone: browserTimeZone(),
      });

      if (entityType) params.append('entityType', entityType);
      if (filters.actionType) params.append('actionType', filters.actionType);
      if (filters.startDate) params.append('startDate', filters.startDate);
      if (filters.endDate) params.append('endDate', filters.endDate);

      const response = await axios.get(`/api/courses/${courseId}/audit-history?${params}`);
      if (question !== asked.current) return;

      if (response.data.success) {
        setCourseInfo(response.data.course);
        setPagination(response.data.pagination);

        setHistory((shown) => [...shown.slice(0, skip), ...response.data.history]);
      } else {
        setError(response.data.message || 'Failed to fetch audit history');
      }
    } catch (err) {
      if (question !== asked.current) return;
      console.error('Error fetching audit history:', err);
      setError(refusalText(err, 'Failed to fetch audit history'));
    } finally {
      if (question === asked.current) setLoading(false);
    }
  }, [courseId, activeTab, filters]);

  useEffect(() => {
    if (isOpen) fetchHistory();
  }, [isOpen, course, fetchHistory]);

  const handleTabChange = (event, newValue) => {
    setActiveTab(newValue);
  };

  const handleFilterChange = (newFilters) => {
    setFilters(newFilters);
  };

  const handleClearFilters = () => {
    setFilters({
      entityType: '',
      actionType: '',
      startDate: '',
      endDate: '',
    });
  };

  const handleLoadMore = () => {
    fetchHistory(history.length);
  };

  const handleRefresh = () => {
    fetchHistory();
  };

  return (
    <Box>
      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3 }}>
        <Stack direction="row" spacing={2} sx={{
          alignItems: "center"
        }}>
          <HistoryIcon sx={{ fontSize: 28, color: 'primary.main' }} />
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 600 }}>
              Audit History
            </Typography>
            {courseInfo && (
              <Stack direction="row" spacing={1} sx={{
                alignItems: "center"
              }}>
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>
                  {courseInfo.title}
                </Typography>
                {courseInfo.version && (
                  <Chip
                    label={`v${courseInfo.version}`}
                    size="small"
                    color="primary"
                    variant="outlined"
                    sx={{ height: 20 }}
                  />
                )}
              </Stack>
            )}
          </Box>
        </Stack>

        <Button
          variant="outlined"
          size="small"
          startIcon={<RefreshIcon />}
          onClick={handleRefresh}
          disabled={loading}
        >
          Refresh
        </Button>
      </Box>

      {/* Tabs */}
      <Paper elevation={0} sx={{ borderBottom: 1, borderColor: 'divider', mb: 2 }}>
        <Tabs value={activeTab} onChange={handleTabChange} aria-label="audit history tabs" variant="scrollable" allowScrollButtonsMobile>
          <Tab icon={<HistoryIcon />} iconPosition="start" label="All" />
          <Tab icon={<CourseIcon />} iconPosition="start" label="Course" />
          <Tab icon={<ModuleIcon />} iconPosition="start" label="Modules" />
          <Tab icon={<ActivityIcon />} iconPosition="start" label="Activities" />
          <Tab icon={<EventIcon />} iconPosition="start" label="Events" />
        </Tabs>
      </Paper>

      {/* Filters (only show on All tab) */}
      {activeTab === 0 && (
        <AuditLogFilters
          filters={filters}
          onFilterChange={handleFilterChange}
          onClearFilters={handleClearFilters}
        />
      )}

      {/* Summary */}
      <Typography
        variant="body2"
        sx={{
          color: "text.secondary",
          mb: 2
        }}>
        {pagination.total} change{pagination.total !== 1 ? 's' : ''} recorded
      </Typography>

      <Divider sx={{ mb: 2 }} />

      {/* Error State */}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {/* Loading State (initial) */}
      {loading && history.length === 0 && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress />
        </Box>
      )}

      {/* Empty State */}
      {!loading && history.length === 0 && !error && (
        <Paper
          elevation={0}
          sx={{
            p: 4,
            textAlign: 'center',
            bgcolor: 'grey.50',
            borderRadius: 2,
          }}
        >
          <HistoryIcon sx={{ fontSize: 48, color: 'text.secondary', mb: 2 }} />
          <Typography variant="h6" sx={{
            color: "text.secondary"
          }}>
            No history found
          </Typography>
          <Typography variant="body2" sx={{
            color: "text.secondary"
          }}>
            Changes to this course will appear here
          </Typography>
        </Paper>
      )}

      {/* History List */}
      <Box>
        {history.map((entry) => (
          <AuditLogEntry key={entry.id} entry={entry} />
        ))}
      </Box>

      {/* Load More */}
      {pagination.hasMore && (
        <Box sx={{ display: 'flex', justifyContent: 'center', mt: 3 }}>
          <Button
            variant="outlined"
            onClick={handleLoadMore}
            disabled={loading}
            startIcon={loading && <CircularProgress size={16} />}
          >
            {loading ? 'Loading...' : 'Load More'}
          </Button>
        </Box>
      )}
    </Box>
  );
};

export default AuditHistoryPanel;
