/**
 * The hidden block added to each email so that similar emails are not
 * collapsed into one thread. No imports, so unit tests load it directly.
 */

/**
 * Create hidden content to prevent Gmail from collapsing emails
 * This generates unique invisible content that makes each email unique
 * @param {string} context - Context string (e.g., participant name)
 * @returns {string} HTML for hidden unique content
 */
export function createHiddenUniqueContent(context = '') {
  // The context carries names and titles: it goes into the page as text
  context = String(context ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[character]));
  const timestamp = new Date().toISOString();
  const uniqueId = Math.random().toString(36).substring(2, 15);

  return `
    <!-- Unique content to prevent Gmail threading/collapsing -->
    <div style="display: none; opacity: 0; color: transparent; height: 0; width: 0; font-size: 0; line-height: 0; max-height: 0; max-width: 0; mso-hide: all;">
      ${context.replace(/\s+/g, '-')}-${uniqueId}-${timestamp}-${Math.random().toString(36).substring(2, 15)}
    </div>
    <!-- Additional unique preheader text -->
    <div style="display: none; font-size: 1px; color: #ffffff; line-height: 1px; max-height: 0px; max-width: 0px; opacity: 0; overflow: hidden;">
      ${context} - Generated on ${new Date().toLocaleString()} - ID: ${uniqueId}
    </div>
  `;
}
