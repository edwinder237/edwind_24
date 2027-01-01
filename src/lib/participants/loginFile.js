/** The file of tool logins: its columns, and what its page of instructions says about them */
export const LOGIN_COLUMNS = ['email', 'externalId', 'firstName', 'lastName', 'toolId', 'username', 'accessCode'];
export const REQUIRED_LOGIN_COLUMNS = ['email', 'toolId', 'username', 'accessCode'];

export const LOGIN_INSTRUCTIONS = [
  'Bulk Credential Upload Instructions',
  '',
  `Required columns: ${REQUIRED_LOGIN_COLUMNS.join(', ')}`,
  `Reference columns (pre-filled): ${LOGIN_COLUMNS.filter((column) => !REQUIRED_LOGIN_COLUMNS.includes(column)).join(', ')}`,
  '',
  'Notes:',
  '- Every row needs an email, and it must match an existing participant in the project',
  '- toolId must match an ID from the "Tool Templates" sheet',
  '- Each row creates one tool access record',
  '- A participant can have multiple rows for multiple tools (duplicate the row)',
  '- Duplicates (same tool + username for same participant) will be skipped'
];
