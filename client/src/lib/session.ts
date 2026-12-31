import { createContext, useContext } from 'react';

/** What pages know about sign-in. Kept apart from Clerk so public pages can read it before (or without) Clerk loading. */
export interface Session {
  isLoaded: boolean;
  isSignedIn: boolean;
}
export const SessionContext = createContext<Session>({ isLoaded: true, isSignedIn: false });
export const useSession = () => useContext(SessionContext);
