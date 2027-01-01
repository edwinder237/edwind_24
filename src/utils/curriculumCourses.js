import { refusalText } from './refusalText.js';

const CHANGES = {
  removed: { url: '/api/curriculums/remove-course', method: 'DELETE' },
  added: { url: '/api/curriculums/add-course', method: 'POST' }
};

/** Null when it was saved, otherwise why not */
const whyNot = async ({ url, method }, curriculumId, courseId) => {
  const general = 'this didn\'t work, please try again';
  try {
    const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ curriculumId, courseId }) });
    return response.ok ? null : refusalText({ status: response.status, data: await response.json() }, general);
  } catch (error) {
    console.error('A change of the courses of a curriculum got no answer:', error);
    return general;
  }
};

/**
 * Takes courses out of a curriculum and adds others, with a request for each. The server can refuse one and take the
 * next, and fetch doesn't throw for a refusal: so each answer is looked at.
 *
 * @param {number} curriculumId
 * @param {{ add?: number[], remove?: number[] }} changes - The numbers of the courses
 * @param {Array<{ id: number, title: string }>} courses - For their titles
 * @returns {Promise<{ done: string, notDone: string }>} For the person: "2 added, 1 removed", and
 *   "Not added: Statistics (Course not found)". Empty when there is nothing to say
 */
export async function changeCourses(curriculumId, { add = [], remove = [] }, courses) {
  const done = [];
  const notDone = [];
  for (const [what, ids] of [['removed', remove], ['added', add]]) {
    const reasons = await Promise.all(ids.map((id) => whyNot(CHANGES[what], curriculumId, id)));
    const saved = reasons.filter((reason) => reason === null).length;
    if (saved > 0) done.unshift(`${saved} ${what}`);
    for (const reason of new Set(reasons.filter((reason) => reason !== null))) {
      const titles = ids.filter((_, index) => reasons[index] === reason).map((id) => courses.find((course) => course.id === id)?.title ?? 'a course');
      notDone.push(`Not ${what}: ${titles.join(', ')} (${reason})`);
    }
  }
  return { done: done.join(', '), notDone: notDone.join('. ') };
}
