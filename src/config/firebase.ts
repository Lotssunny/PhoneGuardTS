import { initializeApp } from 'firebase/app';
import { initializeAuth, browserLocalPersistence } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Your Firebase config
const firebaseConfig = {
  apiKey: "AIzaSyCVffDU6QdYxerqOFDnQx6qaQbxjF4TLEg",
  authDomain: "phoneguard-5d9a9.firebaseapp.com",
  projectId: "phoneguard-5d9a9",
  storageBucket: "phoneguard-5d9a9.firebasestorage.app",
  messagingSenderId: "227637574505",
  appId: "1:227637574505:web:805fcd9e8db10b8f8f9bf8",
  measurementId: "G-TNC3D1DBPV"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Initialize Firebase services with persistence
// Initialize Firebase Auth with local persistence
export const auth = initializeAuth(app, {
  persistence: browserLocalPersistence
});
export const db = getFirestore(app);
// Initialize Storage
const storageBucket = firebaseConfig.storageBucket;
if (!storageBucket) {
  throw new Error('Storage bucket is not configured in Firebase config');
}

export const storage = getStorage(app);

// Verify storage configuration is loaded
console.log('Firebase Storage Configuration:', {
  bucket: storageBucket,
  storageUrl: `gs://${storageBucket}`,
  apiKey: firebaseConfig.apiKey,
  projectId: firebaseConfig.projectId
});

export default app;