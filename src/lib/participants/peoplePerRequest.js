/**
 * The most people that one request to import people may hold. The window sends a longer file in parts of this size.
 * A request may take 15 seconds, and a person takes up to 8 questions to the database: 50 people stay far below that.
 */
export const PEOPLE_PER_REQUEST = 50;
