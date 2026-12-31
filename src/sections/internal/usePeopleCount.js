import { useGetPeopleCountQuery } from 'store/api/ownerConsoleApi';

/**
 * How many people go and how many stay when an organization is switched off or deleted, asked when a
 * window about it opens. `counts` is null until they are there; `failed` when they could not be counted.
 */
export default function usePeopleCount(organizationId) {
  const answer = useGetPeopleCountQuery(organizationId, { skip: !organizationId, refetchOnMountOrArgChange: true });
  // Only this organization's answer, and only this window's: an earlier one is not shown while it is asked again
  const fresh = Boolean(organizationId) && !answer.isFetching;
  return { counts: (fresh && answer.currentData) || null, failed: fresh && answer.isError };
}
