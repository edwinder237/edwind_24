import React, { useState } from 'react';
import {
  Grid,
  Typography,
  Box,
  Stack,
  Button,
  Alert,
  Fade,
  TablePagination
} from '@mui/material';
import {
  DownloadOutlined,
  PrintOutlined,
  VisibilityOutlined
} from '@mui/icons-material';

// project import
import Layout from 'layout';
import Page from 'components/Page';
import MainCard from 'components/MainCard';

// custom components
import ReportHeader from './components/ReportHeader';
import ReportFilters from './components/ReportFilters';
import LoadingState from './components/LoadingState';
import ResultsTable from './components/ResultsTable';
import TrainingSignOffSheet from './components/TrainingSignOffSheet';

// custom hooks and utilities
import { useReportsState } from 'sections/apps/project-manager/analytics/hooks/useReportsState';
import { useTrainingData } from 'sections/apps/project-manager/analytics/hooks/useTrainingData';
import { readAllRecords, reasonOf } from 'sections/apps/project-manager/analytics/utils/reportRequests';
import {
  sortRecords,
  getColumnOrder,
  describeRecords,
  isPartOf,
  generateSignOffSheetData,
  exportToCSV
} from 'sections/apps/project-manager/analytics/utils/dataProcessing';
import { MAX_EXPORTED, MAX_ON_SHEET, RECORDS_ON_SCREEN, TOO_MANY } from 'lib/training/reportRules';

// ==============================|| REPORTS ||============================== //

const Reports = () => {
  const {
    filters,
    report,
    page,
    sortBy,
    sortOrder,
    groupBy,
    filtersExpanded,
    handleFilterChange,
    clearFilters,
    runReport,
    getActiveFilterCount,
    handleSort,
    setPage,
    setGroupBy,
    setFiltersExpanded
  } = useReportsState();

  // Organization scoping is handled by the API middleware
  const { filterOptions, error, loading, updating, records, summary } = useTrainingData(report, { page, sortBy, sortOrder, groupBy });

  const [signOffDialogOpen, setSignOffDialogOpen] = useState(false);
  const [selectedSignOffData, setSelectedSignOffData] = useState(null);
  const [reading, setReading] = useState(null); // 'export' or 'sheet', while all their records are read
  const [readingError, setReadingError] = useState(null);

  const total = summary?.totals.totalRecords ?? 0;
  const recordCount = describeRecords(total, total);
  // The table shows what was read, also while another grouping is on its way
  const isGrouped = Boolean(summary) && summary.groupBy !== 'none';
  const rows = isGrouped ? summary.groups : records?.data;
  // The sheet is for one course: that of the first record on the screen
  const sheetCourse = records?.data.find(({ courseId }) => courseId !== null)?.courseId;

  /** Reads every record for an export or a sheet, and says so when that fails */
  const withAllRecords = async (what, params, max, use) => {
    setReading(what);
    setReadingError(null);
    try {
      const all = await readAllRecords(params, max);
      use(all.records, all.total);
    } catch (failure) {
      console.error('The records could not be read:', failure);
      setReadingError(reasonOf(failure));
    } finally {
      setReading(null);
    }
  };

  const handleExport = () => withAllRecords('export', report, MAX_EXPORTED, (all, count) => exportToCSV(sortRecords(all, sortBy, sortOrder), count));

  const handleSignOffSheet = () => withAllRecords('sheet', { ...report, courses: [sheetCourse] }, MAX_ON_SHEET, (all, count) => {
    const sheet = generateSignOffSheetData(sortRecords(all, sortBy, sortOrder), count);
    if (!sheet) return;
    setSelectedSignOffData(sheet);
    setSignOffDialogOpen(true);
  });

  return (
    <Page title="Training Reports">
      <Grid container spacing={3}>
        {/* Error Display */}
        {(error || readingError) && (
          <Grid item xs={12}>
            <Alert severity="error" sx={{ mb: 2 }}>
              {error || readingError}
            </Alert>
          </Grid>
        )}

        {/* Header */}
        <ReportHeader
          showResults={Boolean(summary)}
          recordCount={recordCount}
          getActiveFilterCount={getActiveFilterCount}
          filtersExpanded={filtersExpanded}
          setFiltersExpanded={setFiltersExpanded}
          clearFilters={clearFilters}
          applyFilters={() => { setReadingError(null); runReport(); }}
          loading={loading}
        />

        {/* Filters */}
        <ReportFilters
          filters={filters}
          filterOptions={filterOptions}
          handleFilterChange={handleFilterChange}
          getActiveFilterCount={getActiveFilterCount}
          filtersExpanded={filtersExpanded}
          groupBy={groupBy}
          setGroupBy={setGroupBy}
        />

        {/* Loading State */}
        {loading && <LoadingState />}

        {/* Results */}
        {summary && (
          <Fade in>
            <Grid item xs={12}>
              <MainCard sx={{ overflow: 'hidden' }}>
                <Box sx={{ 
                  backgroundColor: 'primary.lighter',
                  p: { xs: 2, md: 3 },
                  mb: 3
                }}>
                  <Stack
                    direction={{ xs: 'column', md: 'row' }}
                    spacing={2}
                    sx={{
                      alignItems: { xs: 'flex-start', md: 'center' },
                      justifyContent: "space-between"
                    }}>
                    <Box>
                      <Stack direction="row" spacing={2} sx={{
                        alignItems: "center"
                      }}>
                        <VisibilityOutlined color="primary" sx={{ fontSize: 28 }} />
                        <Box>
                          <Typography variant="h5" sx={{
                            fontWeight: "bold"
                          }}>
                            Training Results
                          </Typography>
                          <Typography variant="body2" sx={{
                            color: "text.secondary"
                          }}>
                            {recordCount} • {isGrouped ? `Grouped by ${summary.groupBy}` : 'Detailed view'}
                          </Typography>
                        </Box>
                      </Stack>
                    </Box>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ width: { xs: '100%', md: 'auto' } }}>
                      <Button
                        variant="outlined"
                        startIcon={<DownloadOutlined />}
                        size="medium"
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        disabled={total === 0 || reading !== null}
                        onClick={handleExport}
                      >
                        {reading === 'export' ? 'Exporting...' : 'Export CSV'}
                      </Button>
                      <Button
                        variant="contained"
                        startIcon={<PrintOutlined />}
                        size="medium"
                        onClick={handleSignOffSheet}
                        sx={{ width: { xs: '100%', sm: 'auto' } }}
                        disabled={!sheetCourse || reading !== null}
                      >
                        {reading === 'sheet' ? 'Preparing...' : 'Sign-off Sheet'}
                      </Button>
                    </Stack>
                  </Stack>
                </Box>

                {summary.tooMany && (
                  <Alert severity="warning" sx={{ mb: 2 }}>{TOO_MANY}</Alert>
                )}
                {isPartOf(MAX_EXPORTED, total) && (
                  <Alert severity="info" sx={{ mb: 2 }}>
                    {!summary.tooMany && `The totals and groups cover all ${total} records. `}An export holds the newest {MAX_EXPORTED}: use the filters for a smaller report.
                  </Alert>
                )}

                {total === 0 ? (
                  <Alert 
                    severity="info" 
                    sx={{ 
                      mb: 2,
                      '& .MuiAlert-message': {
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: '100%',
                        py: 2
                      }
                    }}
                  >
                    <Stack spacing={1} sx={{
                      alignItems: "center"
                    }}>
                      <Typography variant="h6">No Results Found</Typography>
                      <Typography variant="body2" sx={{
                        color: "text.secondary"
                      }}>
                        Try adjusting your filters or clearing them to see more results.
                      </Typography>
                    </Stack>
                  </Alert>
                ) : (
                  <Box sx={{ opacity: updating ? 0.5 : 1 }} aria-busy={updating}>
                    <ResultsTable
                      groupedResults={rows}
                      columnOrder={getColumnOrder(summary.groupBy)}
                      sortBy={sortBy}
                      sortOrder={sortOrder}
                      handleSort={handleSort}
                      groupBy={summary.groupBy}
                      summaryStats={summary.tooMany ? null : summary.totals}
                    />
                    {!isGrouped && !records.tooMany && records.pagination.total > RECORDS_ON_SCREEN && (
                      <TablePagination
                        component="div"
                        count={records.pagination.total}
                        page={records.page - 1}
                        onPageChange={(event, next) => setPage(next + 1)}
                        rowsPerPage={RECORDS_ON_SCREEN}
                        rowsPerPageOptions={[RECORDS_ON_SCREEN]}
                      />
                    )}
                  </Box>
                )}
              </MainCard>
            </Grid>
          </Fade>
        )}
      </Grid>

      {/* Training Sign-off Sheet Dialog */}
      <TrainingSignOffSheet
        open={signOffDialogOpen}
        onClose={() => setSignOffDialogOpen(false)}
        data={selectedSignOffData}
      />
    </Page>
  );
};

Reports.getLayout = function getLayout(page) {
  return <Layout>{page}</Layout>;
};

export default Reports;