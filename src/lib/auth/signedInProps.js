import { attachVerifiedIdentity, getVerifiedUserId } from './sessionIdentity.js';

/**
 * getServerSideProps for a page behind a sign-in. The server gives the page its
 * values only for a verified session. Without one the page gets none, and
 * AuthGuard sends the person to the sign-in, as on every other page.
 *
 * export const getServerSideProps = signedInProps(() => ({ value: process.env.VALUE || null }));
 */
export const signedInProps = (read) => async (context) => {
  attachVerifiedIdentity(context.req, context.res);
  return { props: getVerifiedUserId(context.req) ? await read(context) : {} };
};
