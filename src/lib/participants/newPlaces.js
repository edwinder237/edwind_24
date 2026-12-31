/**
 * How many of these people take a new place in the plan. The plan counts people who are in a project, each of them
 * once, also when they were taken out of it. So whoever is in one already takes no new place.
 *
 * @param {Object} db
 * @param {number} total - How many different people there are
 * @param {Object} known - What finds those of them who are on record
 * @returns {Promise<number>}
 */
export async function countNewPlaces(db, total, known) {
  return total - await db.participants.count({ where: { ...known, projects: { some: {} } } });
}
