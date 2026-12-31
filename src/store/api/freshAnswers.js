/**
 * Never show an answer from before a change.
 *
 * The library drops a refresh while the same question is still waiting for its answer. Two changes
 * quickly after each other would leave the page with the answer from between them. So a question that
 * was already on its way when a change was saved is asked once more, and only the last answer counts.
 */
let saved = 0; // How many changes have been saved so far

/** For a change that a screen saves by itself, past the store */
export const changeSaved = () => { saved += 1; };

export const withFreshAnswers = (ask) => async (args, api, options) => {
  if (api.type === 'mutation') {
    try {
      return await ask(args, api, options);
    } finally {
      changeSaved();
    }
  }

  let answer;
  let before;
  do {
    before = saved;
    answer = await ask(args, api, options);
  } while (saved !== before);
  return answer;
};
