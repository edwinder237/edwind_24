/**
 * Never show an answer from before a change.
 *
 * Redux Toolkit 1.9 dropped a refresh while the same question was still waiting for its answer, so this wrapper
 * asked such a question once more. Redux Toolkit 2 does it itself: a question that was on its way when a change
 * named it is asked again once its answer is in (invalidationBehavior 'immediately', in projectApi.js). The
 * wrapper now only counts saved changes, for the screens that tell it of one.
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

  return ask(args, api, options);
};
