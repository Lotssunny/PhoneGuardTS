import React, { useState, useEffect } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createStackNavigator } from '@react-navigation/stack';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth } from './src/config/firebase';
import LoginScreen from './src/screens/auth/LoginScreen';
import RegisterScreen from './src/screens/auth/RegisterScreen';
import DashboardScreen from './src/screens/main/DashboardScreen';
import TrackingScreen from './src/screens/main/TrackingScreen';
import EditProfileScreen from './src/screens/main/EditProfileScreen';
import ImeiUnlockScreen from './src/components/ImeiUnlockScreen';
import { RootStackParamList, AuthStackParamList, MainStackParamList } from './src/types/navigation';
import { ActivityIndicator, View, Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, onSnapshot, updateDoc } from 'firebase/firestore';
import { db } from './src/config/firebase';


import 'react-native-gesture-handler';

const RootStack = createStackNavigator<RootStackParamList>();
const AuthStack = createStackNavigator<AuthStackParamList>();
const MainStack = createStackNavigator<MainStackParamList>();

function AuthNavigator() {
  return (
    <AuthStack.Navigator screenOptions={{ headerShown: false }}>
      <AuthStack.Screen 
        name="Login" 
        component={LoginScreen} 
      />
      <AuthStack.Screen 
        name="Register" 
        component={RegisterScreen}
        options={{
          headerShown: true,
          headerTitle: 'Create Account',
        }}
      />
    </AuthStack.Navigator>
  );
}

function MainNavigator() {
  return (
    <MainStack.Navigator screenOptions={{ headerShown: false }}>
      <MainStack.Screen 
        name="Dashboard" 
        component={DashboardScreen} 
      />
      <MainStack.Screen 
        name="Tracking" 
        component={TrackingScreen}
        options={{
          headerShown: true,
          headerTitle: 'Live Tracking',
        }} 
      />
      <MainStack.Screen 
        name="EditProfile" 
        component={EditProfileScreen}
        options={{
          headerShown: true,
          headerTitle: 'Edit Profile',
        }} 
      />
    </MainStack.Navigator>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [isDeviceLocked, setIsDeviceLocked] = useState(false);
  const [lockListener, setLockListener] = useState<(() => void) | null>(null);

  useEffect(() => {
    console.log('🔐 App starting - setting up auth listener...');
    
    // Listen for authentication state changes
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      console.log('🔄 Auth state changed:', user ? `User: ${user.email}` : 'No user');
      setUser(user);
      
      if (user) {
        // User signed in - check lock status and setup listener
        await checkLockStatus(user.uid);
        await setupLockListener(user.uid);
      } else {
        // User signed out - cleanup
        if (lockListener) {
          lockListener();
          setLockListener(null);
        }
        setIsDeviceLocked(false);
      }
      
      setLoading(false);
    });

    // Cleanup subscription
    return () => {
      unsubscribe();
      if (lockListener) {
        lockListener();
      }
    };
  }, []);

  // Check if device is currently locked
  const checkLockStatus = async (userId: string) => {
    try {
      // Check local storage first
      const lockState = await AsyncStorage.getItem('phoneguard_advanced_lock');
      const deviceId = await AsyncStorage.getItem('phoneguard_device_id');
      
      console.log('🔒 Checking lock status:', { lockState, deviceId });
      
      if (lockState === 'true' && deviceId) {
        setIsDeviceLocked(true);
      } else {
        setIsDeviceLocked(false);
      }
    } catch (error) {
      console.error('❌ Check lock status error:', error);
      setIsDeviceLocked(false);
    }
  };

  // Setup Firebase listener for lock commands
  const setupLockListener = async (userId: string) => {
    try {
      const deviceId = await AsyncStorage.getItem('phoneguard_device_id');
      if (!deviceId) {
        console.log('⚠️ No device ID found for lock listener');
        return;
      }

      console.log('📡 Setting up lock listener for device:', deviceId);
      
      const deviceRef = doc(db, 'users', userId, 'devices', deviceId);
      const unsubscribe = onSnapshot(deviceRef, async (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          console.log('📡 Lock status update:', { 
            lock: data?.lock,
            isCurrentlyLocked: isDeviceLocked 
          });
          
          // Handle lock command
          if (data?.lock === true && !isDeviceLocked) {
            console.log('🚨 LOCK COMMAND RECEIVED - ACTIVATING IMEI LOCK');
            await AsyncStorage.setItem('phoneguard_advanced_lock', 'true');
            setIsDeviceLocked(true);
          }
          
          // Handle unlock command
          if (data?.lock === false && isDeviceLocked) {
            console.log('🔓 UNLOCK COMMAND RECEIVED - DEACTIVATING LOCK');
            await AsyncStorage.removeItem('phoneguard_advanced_lock');
            setIsDeviceLocked(false);
          }
        }
      });

      setLockListener(() => unsubscribe);
      
    } catch (error) {
      console.error('❌ Setup lock listener error:', error);
    }
  };

  // Handle successful unlock
  const handleUnlock = async () => {
    try {
      console.log('🔓 Handling device unlock...');
      
      // Update local state
      await AsyncStorage.removeItem('phoneguard_advanced_lock');
      setIsDeviceLocked(false);
      
      // Update Firebase if user is logged in
      if (user) {
        const deviceId = await AsyncStorage.getItem('phoneguard_device_id');
        if (deviceId) {
          const deviceRef = doc(db, 'users', user.uid, 'devices', deviceId);
          await updateDoc(deviceRef, {
            lock: false,
            lastUnlocked: new Date().toISOString()
          });
          console.log('✅ Device unlocked and Firebase updated');
        }
      }
    } catch (error) {
      console.error('❌ Handle unlock error:', error);
    }
  };

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f5f5f5' }}>
        <ActivityIndicator size="large" color="#2196F3" />
        <Text style={{ marginTop: 16, fontSize: 16, color: '#666' }}>Loading PhoneGuard...</Text>
      </View>
    );
  }

  return (
    <NavigationContainer>
      {/* IMEI Unlock Screen - Shows on top of everything when device is locked */}
      <ImeiUnlockScreen 
        visible={isDeviceLocked} 
        onUnlock={handleUnlock} 
      />
      
      {/* Main Navigation - Only accessible when device is unlocked */}
      {!isDeviceLocked && (
        <RootStack.Navigator screenOptions={{ headerShown: false }}>
          {user ? (
            // User is signed in and device is unlocked
            <RootStack.Screen name="MainApp" component={MainNavigator} />
          ) : (
            // User is not signed in
            <RootStack.Screen name="Auth" component={AuthNavigator} />
          )}
        </RootStack.Navigator>
      )}
    </NavigationContainer>
  );
}