/**
 * What the routes that make and change an assessment of a course accept of it.
 */

import { LONG, STAYS, number, oneOf, optional, text, yesNo } from '../api/accepts.js';
import { ValidationError } from '../errors/index.js';

/** Points: a score is recorded out of this many */
export const MAX_SCORE = number('The maximum score', { min: 0 });

/** Nothing can be recorded out of 0 points. Half a point is enough */
export function requirePoints(maxScore) {
  if (maxScore !== 0) return;
  const says = 'The maximum score has to be more than 0';
  throw new ValidationError(says, { fields: { maxScore: says } });
}

/** A percentage, whatever the maximum is: with 70, 14 of 20 points pass */
export const PASSING_SCORE = number('The passing score', { min: 0, max: 100 });

/** What may be left out. A new one is then as the database says: active, can be taken again, the latest score counts */
export const MAY_BE_LEFT_OUT = {
  description: optional(text('The description', { max: LONG })),
  isActive: optional(yesNo('Whether it is active'), { empty: STAYS }),
  assessmentOrder: optional(number('Its place in the order', { whole: true })),
  allowRetakes: optional(yesNo('Whether it can be taken again'), { empty: STAYS }),
  // Empty or 0: as many as somebody wants
  maxAttempts: optional(number('The number of attempts', { min: 0, whole: true })),
  scoreStrategy: optional(oneOf('The score strategy', ['latest', 'highest', 'average', 'first']), { empty: STAYS }),
};
