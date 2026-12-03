import React, { createContext, useContext, useState } from 'react';
import { User } from '../types';
import { authApi } from '../services/api';
import {
  clearAuthSession,
  getStoredToken,
  getStoredUser,
  saveAuthSession,
} from '../utils/authStorage';

interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (username: string, password: string, rememberMe?: boolean) => Promise<User>;
  logout: () => void;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => getStoredUser());
  const [token, setToken] = useState<string | null>(() => getStoredToken());

  const login = async (u: string, p: string, rememberMe = true): Promise<User> => {
    const res = await authApi.login(u, p);
    setUser(res.user);
    setToken(res.access_token);
    saveAuthSession(res.user, res.access_token, rememberMe);
    return res.user;
  };

  const logout = () => {
    setUser(null);
    setToken(null);
    clearAuthSession();
  };

  return (
    <AuthContext.Provider value={{ user, token, login, logout, isAuthenticated: !!token }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
