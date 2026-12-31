/**
 * Turns for counting the limits of the sign-up. Each count needs one of the few connections to the
 * database that the whole app shares, so this machine does only a few at the same moment. Others wait
 * here for a short time, in memory and without a connection. Nobody can fill the queue alone: at most
 * one waits for the same caller or network. A second one for the same address doesn't wait at all:
 * that is somebody who clicked twice.
 */
export const TURNS_AT_ONCE = 2;
export const MOST_WAITING = 30;
/** In milliseconds */
export const LONGEST_WAIT = 1000;

const busy = [];
const queue = [];
const shares = (list, names) => list.some((one) => [...one.names, ...one.together].some((name) => names.includes(name)));
const canStart = ({ names, together }) => busy.length < TURNS_AT_ONCE && !shares(busy, [...names, ...together]);

function start(one) {
  busy.push(one);
  return () => {
    busy.splice(busy.indexOf(one), 1);
    // The one that waited longest goes first, unless its caller or network still has a turn
    for (const next of [...queue]) if (canStart(next)) next.go();
  };
}

/**
 * @param {string[]} names - Whose turn it is: the address first, then the caller and the network
 * @param {string[]} [together] - What only one has at a time, whoever it is; more than one waits for it
 * @returns {Promise<Function|null>} Ends the turn, always call it; null when there was none in time
 */
export async function takeTurn(names, together = []) {
  const one = { names, together };
  if (canStart(one)) return start(one);
  if (queue.length >= MOST_WAITING || shares(queue, names) || shares(busy, names.slice(0, 1))) return null;
  return new Promise((resolve) => {
    const leave = () => { clearTimeout(timer); queue.splice(queue.indexOf(one), 1); };
    const timer = setTimeout(() => { leave(); resolve(null); }, LONGEST_WAIT);
    one.go = () => { leave(); resolve(start(one)); };
    queue.push(one);
  });
}
