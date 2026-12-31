/**
 * The app's own address, for links in emails and for the way back from a payment or a sign-out.
 * On a developer's computer, where it isn't set, this computer.
 * @returns {string} Without a slash at the end
 */
export function appAddress() {
  return process.env.NEXT_PUBLIC_APP_URL || `http://localhost:${process.env.PORT || 8081}`;
}
