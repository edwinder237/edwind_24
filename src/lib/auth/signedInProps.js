import { attachVerifiedIdentity } from './sessionIdentity.js';

// What the check answers is for the API routes. A page just gets no values
const NO_ANSWER = { setHeader() {}, status() { return this; }, json() {} };

/**
 * getServerSideProps for a page behind a sign-in. The server gives the page its
 * values only after the same check as the API routes: a verified session of somebody
 * who is switched on, in an organization of theirs that is on. Otherwise the page gets
 * none, and AuthGuard sends the person where they belong, as on every other page.
 *
 * export const getServerSideProps = signedInProps(() => ({ value: process.env.VALUE || null }));
 */
export const signedInProps = (read) => async (context) => {
  attachVerifiedIdentity(context.req, context.res);
  // Loaded only now: it needs the key of the sign-in service, which isn't there while the app is built
  const { withOrgScope } = await import('../middleware/withOrgScope.js');
  let props = {};
  await withOrgScope(async () => { props = await read(context); })(context.req, NO_ANSWER);
  return { props };
};
