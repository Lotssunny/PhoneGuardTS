import { auth } from '../config/firebase';

export const clearAuthState = async (): Promise<void> => {
  try {
    console.log('🧹 Clearing authentication state...');
    
    // Sign out from Firebase
    await auth.signOut();
    
    // Clear browser storage
    if (typeof window !== 'undefined' && window.localStorage) {
      // Clear all Firebase-related items from localStorage
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        if (key && (
          key.includes('firebase') || 
          key.includes('auth') || 
          key.includes('Firebase') ||
          key.includes('idToken') ||
          key.includes('refreshToken')
        )) {
          keysToRemove.push(key);
        }
      }
      
      keysToRemove.forEach(key => {
        window.localStorage.removeItem(key);
        console.log('🗑️ Removed from localStorage:', key);
      });
    }
    
    // Clear sessionStorage
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.clear();
      console.log('🗑️ Cleared sessionStorage');
    }
    
    console.log('✅ Authentication state cleared');
  } catch (error) {
    console.error('❌ Error clearing auth state:', error);
    throw error;
  }
};

export const getAuthDebugInfo = (): object => {
  const user = auth.currentUser;
  return {
    hasUser: !!user,
    userEmail: user?.email || 'No email',
    userId: user?.uid || 'No ID',
    isAnonymous: user?.isAnonymous || false,
    emailVerified: user?.emailVerified || false,
    authInitialized: !!auth,
    // Check if there's any Firebase data in localStorage
    hasLocalStorage: typeof window !== 'undefined' && !!window.localStorage,
    firebaseKeysInStorage: typeof window !== 'undefined' ? 
      Array.from({ length: window.localStorage?.length || 0 })
        .map((_, i) => window.localStorage?.key(i))
        .filter(key => key && key.includes('firebase')) : []
  };
};

export const printAuthDebugInfo = (): void => {
  const debugInfo = getAuthDebugInfo();
  console.log('🔍 Auth Debug Info:', JSON.stringify(debugInfo, null, 2));
};

// One-click solution to reset everything
export const resetAppAuth = async (): Promise<void> => {
  try {
    console.log('🔄 Resetting app authentication...');
    
    // Step 1: Sign out from Firebase
    await auth.signOut();
    
    // Step 2: Clear all storage
    if (typeof window !== 'undefined') {
      // Clear localStorage
      if (window.localStorage) {
        window.localStorage.clear();
        console.log('✅ Cleared localStorage');
      }
      
      // Clear sessionStorage
      if (window.sessionStorage) {
        window.sessionStorage.clear();
        console.log('✅ Cleared sessionStorage');
      }
      
      // Clear cookies (Firebase might use them)
      document.cookie.split(';').forEach(cookie => {
        const eqPos = cookie.indexOf('=');
        const name = eqPos > -1 ? cookie.substr(0, eqPos).trim() : cookie.trim();
        document.cookie = name + '=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
        document.cookie = name + '=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;domain=' + window.location.hostname;
        document.cookie = name + '=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;domain=.' + window.location.hostname;
      });
      console.log('✅ Cleared cookies');
    }
    
    console.log('🎉 App authentication reset complete!');
    
    // Reload the page to ensure clean state
    if (typeof window !== 'undefined') {
      setTimeout(() => {
        window.location.reload();
      }, 1000);
    }
    
  } catch (error) {
    console.error('❌ Error resetting app auth:', error);
    throw error;
  }
};