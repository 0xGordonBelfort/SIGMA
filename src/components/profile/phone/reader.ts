// Who is signed in, for a phone screen that is opened from many places and only wants their
// picture. PersonDrawerHost, in the app's layout, says who.

export interface ReaderCard {
  id: string;
  username: string;
  avatarUrl: string | null;
}

let now: ReaderCard | null = null;

export const setReader = (me: ReaderCard): void => void (now = me);
export const theReader = (): ReaderCard | null => now;
