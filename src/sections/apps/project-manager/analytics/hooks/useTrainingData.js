import { useState, useEffect, useCallback } from 'react';
import axios from 'utils/axios';
import { askRecords, askSummary, reasonOf } from '../utils/reportRequests';
import { RECORDS_ON_SCREEN } from '../../../../../lib/training/reportRules.js';

const NO_OPTIONS = { courses: [], participants: [], instructors: [], trainingRecipients: [], topics: [], statusOptions: [], companies: [], assessments: [] };

/**
 * What the report shows. `report` is what was run: its filters, a new object for each run; null shows nothing.
 * One page of its records is read, and its totals and groups over all of them. What was read stays on the
 * screen until the next answer is there; an answer that comes too late is left out.
 */
export const useTrainingData = (report, { page, sortBy, sortOrder, groupBy }) => {
  const [filterOptions, setFilterOptions] = useState(NO_OPTIONS);
  const [optionsError, setOptionsError] = useState(null);
  const [records, setRecords] = useState(null);
  const [summary, setSummary] = useState(null);

  useEffect(() => {
    axios.get('/api/training-records/filter-options')
      .then(({ data }) => setFilterOptions(data.data))
      .catch((error) => {
        console.error('Error fetching filter options:', error);
        setOptionsError(reasonOf(error));
      });
  }, []);

  /** Reads something for this run and keeps it with what was asked */
  const read = useCallback((request, setAnswer, asked) => {
    let isLate = false;
    request
      .then((answer) => { if (!isLate) setAnswer({ ...answer, ...asked }); })
      .catch((error) => {
        console.error('Error fetching training records:', error);
        if (!isLate) setAnswer({ error: reasonOf(error), ...asked });
      });
    return () => { isLate = true; };
  }, []);

  useEffect(() => {
    if (!report) return undefined;
    return read(askRecords({ ...report, page, limit: RECORDS_ON_SCREEN, sortBy, sortOrder }), setRecords, { report, page, sortBy, sortOrder });
  }, [read, report, page, sortBy, sortOrder]);

  useEffect(() => {
    if (!report) return undefined;
    return read(askSummary({ ...report, ...(groupBy !== 'none' && { groupBy }) }), setSummary, { report, groupBy });
  }, [read, report, groupBy]);

  const answers = [records, summary].map((answer) => (report && answer?.report === report ? answer : null));
  const isRead = answers.every(Boolean);
  const error = answers.find((answer) => answer?.error)?.error ?? null;
  return {
    filterOptions,
    error: error ?? optionsError,
    /** Nothing of this run yet */
    loading: Boolean(report) && !isRead && !error,
    /** Something of this run, while the next page, order or grouping is read */
    updating: isRead && !error && (records.page !== page || records.sortBy !== sortBy || records.sortOrder !== sortOrder || summary.groupBy !== groupBy),
    records: isRead && !error ? records : null,
    summary: isRead && !error ? summary : null
  };
};
