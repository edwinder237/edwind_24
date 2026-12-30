/**
 * The largest picture that can be uploaded through /api/images/upload.
 *
 * The host accepts request bodies up to 4.5 MB. The picture travels as
 * base64, which is a third larger, inside a small JSON body: 3 MB of picture
 * is about 4 MB on the way. Shared by the screen and the route, so the
 * screen refuses before uploading what the host would refuse.
 */
export const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
export const MAX_UPLOAD_LABEL = '3 MB';
