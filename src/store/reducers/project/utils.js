import { refusalText } from 'utils/refusalText';

/** What a store keeps as its error: what its own code threw, the server's reason for a refusal, or the general text */
export const getErrorMessage = (error, generalText = 'An error occurred') =>
  error instanceof Error ? error.message : refusalText(error, generalText);
