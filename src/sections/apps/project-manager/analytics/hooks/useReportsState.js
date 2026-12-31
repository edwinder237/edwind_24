import { useState } from 'react';
import { paramsOf } from '../utils/reportRequests';

const NO_FILTERS = {
  courses: [],
  participants: [],
  instructors: [],
  trainingRecipients: [],
  companies: [],
  projects: [],
  startDate: '',
  endDate: '',
  status: [],
  topics: [],
  assessments: []
};

export const useReportsState = () => {
  const [filters, setFilters] = useState(NO_FILTERS);
  // The filters of the report on the screen. Those above it can be changed without another run
  const [report, setReport] = useState(null);
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState('completionDate');
  const [sortOrder, setSortOrder] = useState('desc');
  const [groupBy, setGroupBy] = useState('none');
  const [filtersExpanded, setFiltersExpanded] = useState(true);

  const handleFilterChange = (filterType, value) => setFilters((prev) => ({ ...prev, [filterType]: value }));

  const clearFilters = () => {
    setFilters(NO_FILTERS);
    setReport(null);
  };

  const runReport = () => {
    setReport(paramsOf(filters));
    setPage(1);
    setFiltersExpanded(false);
  };

  const getActiveFilterCount = () =>
    Object.values(filters).reduce((count, filter) => count + (Array.isArray(filter) ? filter.length : Number(Boolean(filter))), 0);

  const handleSort = (property) => {
    setSortOrder(sortBy === property && sortOrder === 'asc' ? 'desc' : 'asc');
    setSortBy(property);
    setPage(1);
  };

  return {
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
  };
};
