import { PROJECT_STATUS_CONFIG } from '../constants/index.js';

/** The label and the colour of a saved status. One that the app doesn't have (older projects can) is in planning */
export const projectStatusConfig = (saved) => PROJECT_STATUS_CONFIG.find(({ value }) => value === saved) ?? PROJECT_STATUS_CONFIG[0];
