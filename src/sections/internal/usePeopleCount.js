import { useEffect, useState } from 'react';
import axios from 'utils/axios';

/**
 * How many people go and how many stay when an organization is switched off or deleted, asked when a
 * window about it opens. `counts` is null until they are there; `failed` when they could not be counted.
 */
export default function usePeopleCount(organizationId) {
  const [answer, setAnswer] = useState({});

  useEffect(() => {
    if (!organizationId) return undefined;
    let isOpen = true;
    setAnswer({});
    axios.get(`/api/internal/organizations/${organizationId}/people`)
      .then(({ data }) => isOpen && setAnswer({ organizationId, counts: data }))
      .catch(() => isOpen && setAnswer({ organizationId, failed: true }));
    return () => { isOpen = false; };
  }, [organizationId]);

  const isCurrent = answer.organizationId === organizationId;
  return { counts: (isCurrent && answer.counts) || null, failed: isCurrent && answer.failed === true };
}
