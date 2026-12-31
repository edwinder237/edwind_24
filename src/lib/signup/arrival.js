/**
 * A first sign-in with an address that the sign-in service doesn't call verified. An invited person
 * proves it with a code of ours, whatever the settings of that service are.
 *
 * Anybody can make an account there with somebody else's address. So everybody gets the same page, the
 * same words and an answer after the same time; only who reads the emails of that address learns
 * whether an organization waits for them. No record is made here, and there is no session: with the
 * right code they sign in once more, and then come in like everybody with a verified address.
 */
import prisma from '../prisma.js';
import { hash } from '../crypto/index.js';
import { finishEmailUsage } from '../usage/emailUsage.js';
import { toAddress } from '../users/addresses.js';
import { invitationService, reasonOf } from '../users/newUsers.js';
import { isExpected } from '../users/signInRecord.js';
import { readArrival } from './arrivalPass.js';
import { signInService } from './provenAddress.js';
import { cleanUpLimits, reserveEmail, SIGN_IN } from './signupLimits.js';
import { sendSignupMail } from './signupMail.js';

/** When the answer goes out after a code was asked for, in milliseconds, whatever was done until then */
export const ANSWER_AFTER = 3000;

/**
 * Whose first sign-in this browser is in the middle of, as the service has the account now.
 * @returns {Promise<{ pass: Object, account: Object }|{ refused: 'again'|'unavailable' }>} 'again': they
 *   sign in once more, because it took too long, or the account was changed or verified since
 */
export async function arrivalOf(req) {
  const pass = readArrival(req);
  if (!pass) return { refused: 'again' };
  try {
    const account = await signInService().userManagement.getUser(pass.userId);
    const isTheSame = !account.emailVerified && hash(toAddress(account.email)) === pass.address;
    return isTheSame ? { pass, account } : { refused: 'again' };
  } catch (error) {
    if (error?.status === 404) return { refused: 'again' };
    console.error('The sign-in service could not be asked about a first sign-in:', reasonOf(error));
    return { refused: 'unavailable' };
  }
}

/** Sends the code, if an organization here waits for this person and there is room. Nobody is told whether it did */
async function sendIfExpected(account, code) {
  try {
    if (!await isExpected(prisma, invitationService(), account)) return;
    const id = await reserveEmail(prisma, SIGN_IN);
    if (id === null) return;
    const { reason } = await sendSignupMail(account.email, code, SIGN_IN.name);
    if (reason) await finishEmailUsage({ db: prisma, id, emailsSent: 0, errorCode: reason });
  } catch (error) {
    console.error('Whether somebody gets a code could not be looked up:', reasonOf(error));
  }
}

/** Does all that, and is ready after the same time for everybody: nobody waits for what takes longer */
export async function sendArrivalCode(account, code) {
  Promise.all([sendIfExpected(account, code), cleanUpLimits(prisma)]); // what fails is written down there
  await new Promise((resolve) => { setTimeout(resolve, ANSWER_AFTER); });
}
