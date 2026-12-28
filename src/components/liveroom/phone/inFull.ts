/** A sample person's profile picture, large enough to fill a square of the video or a room's
 *  card. Anybody else's is as large as they gave it. */
export const inFull = (url: string | null): string | null => url?.replace(/(picsum\.photos\/seed\/[^/]+)\/\d+\/\d+$/, "$1/720/720") ?? null;
