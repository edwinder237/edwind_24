/**
 * The most people that one request to import people may hold. The window sends a longer file in parts of this size.
 * A request may take 15 seconds, and a person takes up to 14 questions to the database: 50 people stay far below that.
 */
export const PEOPLE_PER_REQUEST = 50;

/** The most tool logins that one request may hold: they are saved in one step, and a request can be 1 MB large */
export const LOGINS_PER_REQUEST = 500;
