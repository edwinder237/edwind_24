/**
 * The address and the click of a link to a part of the public page. On that page it moves there; on any other page,
 * such as the sign-up page, it opens the public page at that part (see hooks/useOpenAtPart.js).
 * usage: <Link {...publicPagePart('pricing')}>Pricing</Link>
 */
const publicPagePart = (part) => ({
  href: `/#${part}`,
  onClick: (event) => {
    const here = document.getElementById(part);
    if (!here) return;
    event.preventDefault();
    here.scrollIntoView({ behavior: 'smooth' });
  }
});

export default publicPagePart;
