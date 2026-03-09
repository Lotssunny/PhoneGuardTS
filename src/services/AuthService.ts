import { 
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  updateProfile,
  User
} from 'firebase/auth';
import { doc, setDoc, getDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../config/firebase';

export interface UserData {
  uid: string;
  email: string;
  name: string;
  phoneNumber?: string;
  userSt: 'active' | 'inactive';
  settings: {
    autoTrack: boolean;
    backgroundTracking: boolean;
    emergencyAlerts: boolean;
    maxVolume: boolean;
    preventSleep: boolean;
    ringDuration: string;
  };
  createdAt: string;
  updatedAt: string;
}

class AuthService {
  // Register new user
  async registerUser(email: string, password: string, name: string, phoneNumber?: string): Promise<User> {
    try {
      console.log('🔐 Starting user registration...');
      
      // Create user with email and password
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
      const user = userCredential.user;
      
      console.log('✅ Firebase auth user created:', user.uid);

      // Update profile with display name
      await updateProfile(user, {
        displayName: name
      });

      // Create user document in Firestore
      const userData: UserData = {
        uid: user.uid,
        email: email.toLowerCase().trim(),
        name: name,
        phoneNumber: phoneNumber,
        userSt: 'active',
        settings: {
          autoTrack: true,
          backgroundTracking: true,
          emergencyAlerts: true,
          maxVolume: true,
          preventSleep: true,
          ringDuration: "30"
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      await setDoc(doc(db, 'users', user.uid), userData);
      console.log('✅ User document created in Firestore');

      return user;
    } catch (error: any) {
      console.error('❌ Registration error:', error);
      throw this.handleAuthError(error);
    }
  }

  // Login user
  async loginUser(email: string, password: string): Promise<User> {
    try {
      console.log('🔐 Attempting user login...');
      
      // Sign in with email and password first
      const userCredential = await signInWithEmailAndPassword(auth, email, password);
      const user = userCredential.user;

      console.log('✅ Login successful:', user.email);
      return user;
    } catch (error: any) {
      console.error('❌ Login error:', error);
      throw this.handleAuthError(error);
    }
  }

  // Reset password
  async resetPassword(email: string): Promise<void> {
    try {
      await sendPasswordResetEmail(auth, email);
      console.log('✅ Password reset email sent');
    } catch (error: any) {
      console.error('❌ Password reset error:', error);
      throw this.handleAuthError(error);
    }
  }

  // Logout user
  async logoutUser(): Promise<void> {
    try {
      await signOut(auth);
      console.log('✅ User logged out');
    } catch (error: any) {
      console.error('❌ Logout error:', error);
      throw error;
    }
  }

  // Get current user data
  async getCurrentUserData(uid: string): Promise<UserData | null> {
    try {
      const userDoc = await getDoc(doc(db, 'users', uid));
      if (userDoc.exists()) {
        return userDoc.data() as UserData;
      }
      return null;
    } catch (error) {
      console.error('❌ Get user data error:', error);
      throw error;
    }
  }

  // Update user profile
  async updateUserProfile(uid: string, updates: Partial<UserData>): Promise<void> {
    try {
      await updateDoc(doc(db, 'users', uid), {
        ...updates,
        updatedAt: new Date().toISOString()
      });
      console.log('✅ User profile updated');
    } catch (error) {
      console.error('❌ Update profile error:', error);
      throw error;
    }
  }

  // Handle authentication errors
  private handleAuthError(error: any): Error {
    console.log('Auth error code:', error.code);
    
    switch (error.code) {
      case 'auth/email-already-in-use':
        return new Error('An account with this email already exists. Please login instead.');
      
      case 'auth/invalid-email':
        return new Error('Please enter a valid email address.');
      
      case 'auth/weak-password':
        return new Error('Password should be at least 6 characters long.');
      
      case 'auth/user-not-found':
        return new Error('No account found with this email. Please register first.');
      
      case 'auth/wrong-password':
        return new Error('Incorrect password. Please try again.');
      
      case 'auth/too-many-requests':
        return new Error('Too many failed attempts. Please try again later.');
      
      case 'auth/network-request-failed':
        return new Error('Network error. Please check your internet connection.');
      
      case 'auth/invalid-credential':
        return new Error('Invalid email or password.');
      
      default:
        return new Error(error.message || 'Authentication failed. Please try again.');
    }
  }
}

// Create and export a single instance
const authService = new AuthService();
export default authService;