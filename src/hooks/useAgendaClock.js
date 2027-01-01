import { useMemo } from 'react';
import { projectApi } from 'store/api/projectApi';
import { agendaClock } from 'utils/agendaClock';
import { projectZone } from 'utils/projectZone';
import useProjectId from './useProjectId';

const timezoneOf = ({ currentData }) => ({ timezone: currentData?.settings?.timezone });

/**
 * The clock of the project whose page is open: every hour and day of its sessions is shown and typed on it.
 *
 * It only reads the settings that the page asked for, and never asks itself. Every session card has this clock,
 * and the list draws its cards anew at each change in the store: a question for each card would be such a change.
 */
const useAgendaClock = () => {
  const projectId = useProjectId();
  const { timezone } = projectApi.endpoints.getProjectSettings.useQueryState(projectId, { skip: !projectId, selectFromResult: timezoneOf });
  return useMemo(() => agendaClock(projectZone(timezone).timeZone), [timezone]);
};

export default useAgendaClock;
