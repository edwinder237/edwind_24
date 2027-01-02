/**
 * Next.js loads the other pages of the menu ahead of time. When a file of them doesn't come (no connection for a
 * moment), its script tag stays in the page. A part that is loaded when it is opened, and needs the same file, finds
 * that tag, takes the file for one that is on its way, and waits for two minutes with nothing to be seen.
 * So a tag whose file didn't come is taken away, and the next one to need the file asks for it again.
 */
if (typeof window !== 'undefined') {
  window.addEventListener('error', ({ target }) => {
    if (target?.tagName === 'SCRIPT' && target.src.includes('/_next/static/chunks/')) target.remove();
  }, true); // such an error doesn't bubble
}
