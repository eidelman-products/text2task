/** The only account fields Settings › Account renders. */
export type AccountProfile = {
  name: string;
  email: string;
  memberSince: string | null;
  signedInWithGoogle: boolean;
  /** The saved business name, or the name share links fall back to today. */
  businessName: string;
};
