import { createContext, useContext } from 'react';
import type { SessionUser } from '@pharmapro/contracts';

export interface AuthContextValue {
  user: SessionUser;
  isAdmin: boolean;
  signOut: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth outside AuthContext');
  return value;
}
