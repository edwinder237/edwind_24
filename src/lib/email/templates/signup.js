/**
 * Sign-up email templates: the code that proves an address, and what somebody gets who has an account
 * already. The code is the only thing filled in.
 */
import { appAddress } from '../../appAddress.js';

const page = (title, content) => `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8">
        <title>${title}</title>
      </head>
      <body style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; background-color: #f8f9fa;">
        <div style="background: white; border-radius: 8px; overflow: hidden;">
          <div style="background: #02174C; color: white; padding: 20px 30px;">
            <h1 style="margin: 0; font-size: 22px;">${title}</h1>
          </div>
          <div style="padding: 30px;">${content}</div>
        </div>
      </body>
    </html>`;

const paragraphs = (lines) => lines.map((line) => `<p style="margin: 0 0 16px;">${line}</p>`).join('');
const NOT_YOU = 'If this wasn\'t you, you can ignore this email. Nothing was changed.';

/**
 * @param {string} code - Six digits
 * @param {'sign-up'|'sign-in'} [where] - On which page it is typed in
 */
export function generateSignupCodeEmail(code, where = 'sign-up') {
  const title = 'Confirm your email address';
  const how = `Type this code on the ${where} page. It works for 10 minutes.`;
  const keep = 'We never ask for this code by phone or by email. Don\'t give it to anybody.';
  return {
    subject: `${title} for EDBAHN`,
    text: [how, code, keep, NOT_YOU].join('\n\n'),
    html: page(title, `${paragraphs([how])}<p style="margin: 0 0 16px; font-size: 32px; font-weight: bold; letter-spacing: 6px;">${code}</p>${paragraphs([keep, NOT_YOU])}`),
  };
}

export function generateSignupAccountEmail() {
  const title = 'You already have an EDBAHN account';
  const signIn = `${appAddress()}/api/auth/login`;
  const why = 'Somebody asked to sign up with this email address. There already is an account or an invitation for it, so you don\'t need a new one.';
  const invited = 'Were you invited? Then use the link in your invitation.';
  return {
    subject: title,
    text: [why, `Sign in here: ${signIn}`, invited, NOT_YOU].join('\n\n'),
    html: page(title, paragraphs([why, `<a href="${signIn}" style="color: #1976d2;">Sign in here</a>`, invited, NOT_YOU])),
  };
}
