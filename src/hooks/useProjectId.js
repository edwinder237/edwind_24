import { useRouter } from 'next/router';

/**
 * The number of the project whose page is open, read from the address (null while there is none).
 * Everything the project page saves, sends or removes takes the project's number from here,
 * never from a store: a store can still hold the project that was open before.
 */
const useProjectId = () => {
  const { query } = useRouter();
  return Number.parseInt(query.id, 10) || null;
};

export default useProjectId;
