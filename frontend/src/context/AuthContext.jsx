import React, { createContext, useContext, useEffect, useState } from 'react';
import { auth, db } from '../lib/firebase';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';

const AuthContext = createContext();

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser]               = useState(null);
  const [userProfile, setUserProfile] = useState(null);
  // role comes from the Firebase ID token custom claims (getIdTokenResult),
  // NOT from the Firestore document, so it reflects what the backend enforces.
  const [role, setRole]               = useState(null);
  // loading stays TRUE until the full async sequence (auth check + claims fetch
  // + Firestore fetch) has resolved at least once.
  const [loading, setLoading]         = useState(true);

  useEffect(() => {
    let isMounted = true;

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!isMounted) return;

      if (firebaseUser) {
        try {
          // Force-refresh so we always get the latest custom claims
          // (role, org_id) written by the backend after account creation.
          const tokenResult = await firebaseUser.getIdTokenResult(/* forceRefresh */ true);
          const claimedRole = tokenResult.claims.role || null;

          // Also fetch the Firestore profile for display fields (name, etc.).
          const userRef  = doc(db, 'users', firebaseUser.uid);
          const userSnap = await getDoc(userRef);

          if (!isMounted) return;

          setRole(claimedRole);
          setUserProfile(userSnap.exists() ? userSnap.data() : null);
        } catch (err) {
          console.error('[AuthContext] token/profile fetch failed:', err);
          if (!isMounted) return;
          setRole(null);
          setUserProfile(null);
        }

        setUser(firebaseUser);
        setLoading(false);
      } else {
        setUser(null);
        setUserProfile(null);
        setRole(null);
        setLoading(false);
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  const logout = () => signOut(auth);

  const refreshProfile = async () => {
    if (!user) return;
    try {
      const tokenResult = await user.getIdTokenResult(true);
      setRole(tokenResult.claims.role || null);
      const userRef  = doc(db, 'users', user.uid);
      const userSnap = await getDoc(userRef);
      setUserProfile(userSnap.exists() ? userSnap.data() : null);
    } catch (err) {
      console.error('[AuthContext] refreshProfile failed:', err);
    }
  };

  const value = {
    user,
    userProfile,
    role,       // from token claims — use this for routing/guard decisions
    loading,
    logout,
    refreshProfile,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};
