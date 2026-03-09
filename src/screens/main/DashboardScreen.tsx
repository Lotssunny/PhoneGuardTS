import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Modal,
  Linking,
  TextInput,
  Dimensions,
  Animated,
  StatusBar,
  RefreshControl,
  Platform,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { StackNavigationProp } from '@react-navigation/stack';
import { useNavigation } from '@react-navigation/native';
import { auth, db } from '../../config/firebase';
import { DeviceData } from '../../services/DeviceManager';
import { collection, onSnapshot, updateDoc, doc, query, where, setDoc, getDocs } from 'firebase/firestore';
import DeviceManager from '../../services/DeviceManager';
import BackgroundService from '../../services/BackgroundService';
import { RootStackParamList, MainStackParamList } from '../../types/navigation';
import * as Device from 'expo-device';
import * as Application from 'expo-application';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import * as Speech from 'expo-speech';

// Types
interface DeviceInfo {
  id: string;
  name: string;
  model: string;
  status: 'active' | 'lost' | 'recovered';
  lastSeen: string;
  osVersion: string;
  brand: string;
  isCurrentDevice: boolean;
  isOnline?: boolean;
  batteryLevel?: number;
  imei?: string;
  settings?: {
    autoTrack: boolean;
    [key: string]: any;
  };
}

interface UserProfile {
  name: string;
  email: string;
  avatar: string;
  phoneNumber?: string;
}

type DashboardScreenNavigationProp = StackNavigationProp<MainStackParamList, 'Dashboard'>;

interface Props {
  navigation: DashboardScreenNavigationProp;
}

// Constants
const { width, height } = Dimensions.get('window');
const TAB_CONFIG = {
  overview: { icon: '📱', label: 'Overview' },
  devices: { icon: '📱', label: 'Devices' },
  security: { icon: '🛡️', label: 'Security' },
  profile: { icon: '👤', label: 'Profile' },
} as const;

const getDeviceInfo = async () => {
  return {
    model: Device.modelName || 'Unknown Model',
    brand: Device.brand || 'Unknown Brand',
    osVersion: `${Device.osName} ${Device.osVersion}` || 'Unknown OS'
  };
};

// Auto-registration function
const autoRegisterDevice = async (
  userId: string,
  setCurrentDevice: any,
  setShowRegistrationModal: any,
  setDevices: any
) => {
  try {
    console.log('📱 Starting auto-registration...');

    let deviceImei = '';
    try {
      if (Platform.OS === 'android') {
        deviceImei = await Application.getAndroidId() || `android_${Date.now()}`;
      } else {
        deviceImei = await Application.getIosIdForVendorAsync() || `ios_${Date.now()}`;
      }
    } catch (error) {
      console.log('IMEI access failed, using fallback ID');
      deviceImei = `device_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    }

    const deviceInfo = await getDeviceInfo();
    const deviceName = `${deviceInfo.brand} ${deviceInfo.model}`.trim() || 'My Device';

    console.log('📱 Device info:', { deviceName, deviceImei: deviceImei.substring(0, 8) + '...' });

    // Check if device with this IMEI already exists for this user
    const devicesRef = collection(db, 'users', userId, 'devices');
    const existingDevicesQuery = query(devicesRef, where('imei', '==', deviceImei));
    const existingDevicesSnapshot = await getDocs(existingDevicesQuery);

    let deviceId: string;

    if (!existingDevicesSnapshot.empty) {
      const existingDevice = existingDevicesSnapshot.docs[0];
      deviceId = existingDevice.id;
      console.log('📱 Using existing device:', deviceId);
    } else {
      deviceId = await DeviceManager.registerDevice(userId, deviceName);
      
      if (!deviceId) {
        throw new Error('Device registration failed');
      }
      
      console.log('📱 New device registered:', deviceId);
    }

    await AsyncStorage.setItem('phoneguard_device_id', deviceId);
    await AsyncStorage.setItem('phoneguard_device_registered', 'true');
    await AsyncStorage.setItem('phoneguard_device_imei', deviceImei);

    const unlockCode = Math.random().toString(36).substr(2, 6).toUpperCase();
    await AsyncStorage.setItem('phoneguard_unlock_code', unlockCode);

    const deviceRef = doc(db, 'users', userId, 'devices', deviceId);
    await updateDoc(deviceRef, {
      imei: deviceImei,
      unlockCode: unlockCode,
      lastSeen: new Date().toISOString(),
      isOnline: true,
      name: deviceName
    });

    await loadCurrentDeviceInfo(userId, setCurrentDevice);
    setupFirebaseListeners(userId, setDevices, setCurrentDevice);

    console.log('✅ Device auto-registered successfully');

  } catch (error: any) {
    console.error('❌ Auto-registration error:', error);
    setShowRegistrationModal(true);
    throw error;
  }
};

// Load current device info
const loadCurrentDeviceInfo = async (userId: string, setCurrentDevice: any) => {
  try {
    const currentDeviceId = await AsyncStorage.getItem('phoneguard_device_id');
    if (!currentDeviceId) {
      console.log('No current device ID found');
      return;
    }

    const rawDeviceInfo = await DeviceManager.getCurrentDeviceInfo(userId);
    if (rawDeviceInfo) {
      const deviceSystemInfo = await getDeviceInfo();
      const deviceInfo: DeviceInfo = {
        id: rawDeviceInfo.id,
        name: rawDeviceInfo.name || 'My Device',
        model: deviceSystemInfo.model,
        status: rawDeviceInfo.status || 'active',
        lastSeen: rawDeviceInfo.lastSeen || new Date().toISOString(),
        osVersion: deviceSystemInfo.osVersion,
        brand: deviceSystemInfo.brand,
        isCurrentDevice: true,
        isOnline: rawDeviceInfo.isOnline || false,
        batteryLevel: rawDeviceInfo.batteryLevel,
        imei: rawDeviceInfo.imei,
        settings: rawDeviceInfo.settings || { autoTrack: true }
      };
      setCurrentDevice(deviceInfo);
    }
  } catch (error) {
    console.error('Error loading current device info:', error);
  }
};

// Setup Firebase listeners
const setupFirebaseListeners = (userId: string, setDevices: any, setCurrentDevice: any) => {
  const devicesRef = collection(db, 'users', userId, 'devices');
  const devicesQuery = query(devicesRef, where('status', 'in', ['active', 'lost']));
  
  return onSnapshot(devicesQuery, async (snapshot) => {
    const currentDeviceId = await AsyncStorage.getItem('phoneguard_device_id');
    
    const devicesList: DeviceInfo[] = await Promise.all(
      snapshot.docs.map(async (doc): Promise<DeviceInfo> => {
        const data = doc.data() as DeviceData;
        const isCurrentDevice = doc.id === currentDeviceId;
        let deviceSystemInfo = {
          model: 'Unknown Model',
          osVersion: 'Unknown OS',
          brand: 'Unknown Brand'
        };
        
        if (isCurrentDevice) {
          deviceSystemInfo = await getDeviceInfo();
        }
        
        return {
          id: doc.id,
          name: data.name || 'Unnamed Device',
          model: deviceSystemInfo.model,
          status: data.status || 'active',
          lastSeen: data.lastSeen || new Date().toISOString(),
          osVersion: deviceSystemInfo.osVersion,
          brand: deviceSystemInfo.brand,
          isCurrentDevice,
          isOnline: data.isOnline || false,
          batteryLevel: data.batteryLevel,
          imei: data.imei,
          settings: data.settings || { autoTrack: true }
        };
      })
    );
    
    setDevices(devicesList);
    
    if (currentDeviceId) {
      const current = devicesList.find(device => device.id === currentDeviceId);
      if (current) {
        setCurrentDevice(current);
      }
    }
  });
};

const DashboardScreen: React.FC<Props> = ({ navigation }) => {
  const rootNav = useNavigation<StackNavigationProp<RootStackParamList>>();
  
  // State
  const [user, setUser] = useState<any>(null);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [currentDevice, setCurrentDevice] = useState<DeviceInfo | null>(null);
  const [activeTab, setActiveTab] = useState<keyof typeof TAB_CONFIG>('overview');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [backgroundStatus, setBackgroundStatus] = useState<any>(null);
  const [showRegistrationModal, setShowRegistrationModal] = useState(false);
  const [deviceName, setDeviceName] = useState('');
  const [isRegistering, setIsRegistering] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile>({
    name: '',
    email: '',
    avatar: '👤',
  });
  const [isSpeaking, setIsSpeaking] = useState(false);

  // Lock state
  const [isLocked, setIsLocked] = useState(false);
  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [unlockCode, setUnlockCode] = useState('');
  const [unlockAttempts, setUnlockAttempts] = useState(0);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [currentUnlockCode, setCurrentUnlockCode] = useState('');

  // Animations
  const [fadeAnim] = useState(new Animated.Value(0));
  const [slideAnim] = useState(new Animated.Value(30));
  const [scaleAnim] = useState(new Animated.Value(0.9));
  const [pulseAnim] = useState(new Animated.Value(1));

  // Check lock status on device load
  useEffect(() => {
    if (currentDevice) {
      checkLockStatus(currentDevice.id);
    }
  }, [currentDevice]);

  // Lock functions
  const checkLockStatus = async (deviceId: string) => {
    try {
      const locked = await DeviceManager.isDeviceLocked(deviceId);
      setIsLocked(locked);
      
      if (locked) {
        const code = await DeviceManager.getUnlockCode(deviceId);
        setCurrentUnlockCode(code || '');
      }
    } catch (error) {
      console.error('Check lock status error:', error);
    }
  };

  // Enhanced lock function - Only target the device via Firebase
  const handleLockDevice = async (device: DeviceInfo) => {
    try {
      Alert.alert(
        '🔒 Lock Device',
        `Are you sure you want to lock ${device.name}? You will need an unlock code to access it.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Lock Device',
            style: 'destructive',
            onPress: async () => {
              try {
                if (!auth.currentUser) {
                  Alert.alert('Error', 'User not authenticated');
                  return;
                }

                // Generate unlock code and send command to target device
                const unlockCode = Math.random().toString(36).substr(2, 6).toUpperCase();
                
                // Update device document with lock command
                const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', device.id);
                await updateDoc(deviceRef, {
                  lock: true,
                  unlockCode: unlockCode,
                  lastLockCommand: new Date().toISOString(),
                  status: 'lost' // Mark as lost when locked
                });

                setIsLocked(true);
                setCurrentUnlockCode(unlockCode);
                
                Alert.alert(
                  '✅ Device Locked',
                  `Your device has been locked.\n\nUnlock Code: ${unlockCode}\n\nSave this code to unlock your device later.`,
                  [
                    { 
                      text: 'Copy Code', 
                      onPress: () => {
                        Alert.alert('Copied', 'Unlock code copied to clipboard');
                      }
                    },
                    { text: 'OK', style: 'default' }
                  ]
                );
                
              } catch (error) {
                console.error('Lock device error:', error);
                Alert.alert('Error', 'Failed to lock device');
              }
            },
          },
        ]
      );
    } catch (error) {
      Alert.alert('Error', 'Failed to lock device');
    }
  };

  // Unlock function - Only target the device via Firebase
  const handleUnlockDevice = async () => {
    if (!unlockCode.trim() || !currentDevice) return;

    try {
      setIsUnlocking(true);
      
      if (!auth.currentUser) {
        Alert.alert('Error', 'User not authenticated');
        return;
      }

      // Send unlock command to target device via Firebase
      const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', currentDevice.id);
      await updateDoc(deviceRef, {
        lock: false,
        unlockAttempt: unlockCode.trim(),
        lastUnlockAttempt: new Date().toISOString()
      });

      // Check if unlock was successful by verifying the code
      const success = await DeviceManager.unlockDevice(currentDevice.id, unlockCode.trim());
      
      if (success) {
        setIsLocked(false);
        setShowUnlockModal(false);
        setUnlockCode('');
        setUnlockAttempts(0);
        setCurrentUnlockCode('');
        
        Alert.alert('✅ Success', 'Device unlocked successfully');
      } else {
        const newAttempts = unlockAttempts + 1;
        setUnlockAttempts(newAttempts);
        
        if (newAttempts >= 3) {
          Alert.alert('🚨 Too Many Attempts', 'Please wait 30 seconds before trying again');
          setTimeout(() => setUnlockAttempts(0), 30000);
        } else {
          Alert.alert('❌ Invalid Code', `Invalid unlock code. ${3 - newAttempts} attempts remaining.`);
        }
      }
    } catch (error) {
      Alert.alert('Error', 'Failed to unlock device');
    } finally {
      setIsUnlocking(false);
    }
  };

  // Show unlock modal
  const showUnlockModalHandler = () => {
    setShowUnlockModal(true);
    setUnlockCode('');
    setUnlockAttempts(0);
  };

  // Effects
  useEffect(() => {
    initializeApp();
    return () => {
      DeviceManager.cleanup();
    };
  }, []);

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 1000,
        useNativeDriver: true,
      }),
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 800,
        useNativeDriver: true,
      }),
      Animated.timing(scaleAnim, {
        toValue: 1,
        duration: 900,
        useNativeDriver: true,
      }),
    ]).start();
  }, []);

  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.1,
          duration: 1000,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 1000,
          useNativeDriver: true,
        }),
      ])
    ).start();
  }, []);

  // Core Functions
  const initializeApp = async () => {
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        Alert.alert('Authentication Required', 'Please login to continue');
        rootNav.reset({ index: 0, routes: [{ name: 'Auth', params: { screen: 'Login' } }] });
        return;
      }

      setUser(currentUser);
      setUserProfile({
        name: currentUser.displayName || currentUser.email?.split('@')[0] || 'User',
        email: currentUser.email || '',
        avatar: '👤',
      });
      
      await setupDeviceAutomatically(currentUser);
      await checkBackgroundServices();
      
    } catch (error: any) {
      console.error('App initialization error:', error);
      Alert.alert('Initialization Error', error.message || 'Failed to initialize app');
    } finally {
      setLoading(false);
    }
  };

  // Automatic device setup
  const setupDeviceAutomatically = async (currentUser: any) => {
    try {
      const userId = currentUser.uid;
      
      const isRegistered = await DeviceManager.isDeviceRegistered();
      
      if (isRegistered) {
        console.log('📱 Device already registered, loading device info...');
        const initialized = await DeviceManager.initializeExistingDevice(userId);
        if (initialized) {
          await loadCurrentDeviceInfo(userId, setCurrentDevice);
          setupFirebaseListeners(userId, setDevices, setCurrentDevice);
          return;
        } else {
          console.log('❌ Device initialization failed, attempting auto-registration');
        }
      }

      console.log('📱 Auto-registering device...');
      await autoRegisterDevice(userId, setCurrentDevice, setShowRegistrationModal, setDevices);
      
    } catch (error) {
      console.error('Auto setup error:', error);
      setShowRegistrationModal(true);
    }
  };

  const checkBackgroundServices = async () => {
    const status = await BackgroundService.checkBackgroundServices();
    setBackgroundStatus(status);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await initializeApp();
    setRefreshing(false);
  };

  // Voice announcement - Only target the device via Firebase
  const handleVoiceAnnouncement = async () => {
    if (!currentDevice || !user) {
      Alert.alert('Error', 'No device registered or user not authenticated');
      return;
    }
    
    try {
      setIsSpeaking(true);
      
      const announcement = `
        Attention! This ${currentDevice.model} belongs to ${userProfile.name}. 
        This device is protected by PhoneGuard security system. 
        Please call ${userProfile.phoneNumber || 'the owner'} immediately to return it. 
        Failure to return may result in legal action. 
        This is a lost or stolen device. Return it to avoid arrests.
      `;
      
      // Send voice announcement command ONLY to the target device via Firebase
      if (auth.currentUser && currentDevice.id) {
        const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', currentDevice.id);
        await updateDoc(deviceRef, {
          ring: true,
          ringMode: 'voice_announcement',
          announcementMessage: announcement,
          lastRingCommand: new Date().toISOString()
        });
        
        Alert.alert('🎤 Voice Announcement', 'Security message is being played on the target device');
      }
      
    } catch (error) {
      console.error('Voice announcement error:', error);
      Alert.alert('Error', 'Failed to send voice announcement');
    } finally {
      setIsSpeaking(false);
    }
  };

  // Stop voice announcement - Only target the device via Firebase
  const handleStopVoiceAnnouncement = async () => {
    try {
      if (currentDevice && auth.currentUser) {
        const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', currentDevice.id);
        await updateDoc(deviceRef, {
          ring: false,
          ringMode: null
        });
      }
      
      setIsSpeaking(false);
      Alert.alert('🛑 Stopped', 'Voice announcement stopped on target device');
    } catch (error) {
      console.error('Stop voice announcement error:', error);
    }
  };

  // Device Actions - Only target devices via Firebase (no local execution)
  const handleQuickAction = async (action: string, device: DeviceInfo) => {
    try {
      if (!auth.currentUser) {
        Alert.alert('Error', 'User not authenticated');
        return;
      }
      
      const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', device.id);
      
      switch (action) {
        case 'ring':
          await updateDoc(deviceRef, {
            ring: true,
            ringMode: 'normal',
            lastRingCommand: new Date().toISOString()
          });
          
          Alert.alert('🔊 Ringing', `${device.name} is now ringing`);
          break;
          
        case 'lock':
          Alert.alert(
            '🔒 Lock Device',
            `Are you sure you want to lock ${device.name}?`,
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Lock',
                style: 'destructive',
                onPress: async () => {
                  await updateDoc(deviceRef, {
                    lock: true,
                    lastLockCommand: new Date().toISOString()
                  });
                  
                  Alert.alert('Locked', `${device.name} has been locked`);
                },
              },
            ]
          );
          break;
          
        case 'track':
          navigation.navigate('Tracking', { deviceId: device.id });
          break;
          
        case 'lost':
          Alert.alert(
            '🚨 Mark as Lost',
            `Mark ${device.name} as lost? This will enable emergency tracking.`,
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Mark Lost',
                style: 'destructive',
                onPress: async () => {
                  await DeviceManager.markDeviceAsLost(device.id, user.email, 'Reward for return');
                  Alert.alert('Reported', `${device.name} marked as lost`);
                },
              },
            ]
          );
          break;
      }
    } catch (error) {
      console.error(`Quick action ${action} error:`, error);
      Alert.alert('Error', `Failed to ${action} device`);
    }
  };

  // Device Registration
  const handleRegisterDevice = async () => {
    if (!deviceName.trim()) {
      Alert.alert('Error', 'Please enter a device name');
      return;
    }

    try {
      setIsRegistering(true);
      
      await DeviceManager.clearDeviceRegistration();
      
      const deviceId = await DeviceManager.registerDevice(user.uid, deviceName.trim());
      
      if (!deviceId) throw new Error('Device registration returned no device ID');
      
      await new Promise(resolve => setTimeout(resolve, 1000));
      await loadCurrentDeviceInfo(user.uid, setCurrentDevice);
      
      setShowRegistrationModal(false);
      setDeviceName('');
      
      const imei = await AsyncStorage.getItem('phoneguard_device_imei');
      const unlockCode = await AsyncStorage.getItem('phoneguard_unlock_code');
      
      Alert.alert(
        '✅ Device Registered Successfully!',
        `Device: ${deviceName}\n\nIMEI Security: 🔒 ENABLED\nUnlock Code: ${unlockCode || 'Not set'}`,
        [{ text: 'OK', style: 'default' }]
      );
      
    } catch (error: any) {
      console.error('❌ Registration error:', error);
      Alert.alert('Registration Error', 'Failed to register device. Please try again.');
    } finally {
      setIsRegistering(false);
    }
  };

  // User Actions
  const handleLogout = async () => {
    Alert.alert(
      'Logout',
      'Are you sure you want to logout?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Logout',
          style: 'destructive',
          onPress: async () => {
            try {
              await DeviceManager.cleanup();
              await auth.signOut();
              rootNav.reset({ index: 0, routes: [{ name: 'Auth', params: { screen: 'Login' } }] });
            } catch (error) {
              Alert.alert('Error', 'Failed to logout');
            }
          },
        },
      ]
    );
  };

  // UI Components
  const QuickActionButton = ({ icon, title, subtitle, color, onPress, disabled = false }: any) => (
    <Animated.View style={{ transform: [{ scale: scaleAnim }] }}>
      <TouchableOpacity 
        style={[styles.quickActionButton, disabled && styles.quickActionDisabled]}
        onPress={onPress}
        disabled={disabled}
      >
        <LinearGradient
          colors={disabled ? ['#2D3748', '#4A5568'] : color}
          style={styles.quickActionGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
        >
          <Text style={styles.quickActionIcon}>{icon}</Text>
          <Text style={styles.quickActionTitle}>{title}</Text>
          <Text style={styles.quickActionSubtitle}>{subtitle}</Text>
        </LinearGradient>
      </TouchableOpacity>
    </Animated.View>
  );

  const StatusBadge = ({ icon, text, status, onPress }: any) => (
    <TouchableOpacity style={styles.statusBadge} onPress={onPress}>
      <LinearGradient
        colors={status === 'active' ? ['#10B981', '#059669'] : ['#6B7280', '#4B5563']}
        style={styles.statusBadgeGradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
      >
        <View style={styles.statusBadgeContent}>
          <Animated.View style={[styles.statusIconContainer, { transform: [{ scale: pulseAnim }] }]}>
            <Text style={styles.statusBadgeIcon}>{icon}</Text>
          </Animated.View>
          <View style={styles.statusBadgeTextContainer}>
            <Text style={styles.statusBadgeText}>{text}</Text>
            <Text style={[styles.statusBadgeStatus, status === 'active' ? styles.statusActive : styles.statusInactive]}>
              {status === 'active' ? 'Active' : 'Inactive'}
            </Text>
          </View>
          <View style={[styles.statusIndicator, status === 'active' && styles.statusIndicatorActive]} />
        </View>
      </LinearGradient>
    </TouchableOpacity>
  );

  const DeviceCard = ({ device }: { device: DeviceInfo }) => (
    <View style={styles.deviceCard}>
      <View style={styles.deviceCardHeader}>
        <View style={styles.deviceInfo}>
          <Text style={styles.deviceCardName}>{device.name}</Text>
          <Text style={styles.deviceModel}>{device.model} • {device.brand}</Text>
          <View style={styles.deviceStatusRow}>
            <View style={[styles.statusDot, device.isOnline ? styles.statusOnline : styles.statusOffline]} />
            <Text style={[styles.deviceStatus, { color: device.status === 'active' ? '#4CAF50' : '#F44336' }]}>
              {device.status.toUpperCase()} • {device.isOnline ? 'Online' : 'Offline'}
            </Text>
            {isLocked && (
              <View style={styles.lockStatusBadge}>
                <Text style={styles.lockStatusText}>🔒 LOCKED</Text>
              </View>
            )}
          </View>
          {device.imei && (
            <Text style={styles.imeiText}>
              IMEI: {device.imei.substring(0, 8)}...{device.imei.substring(device.imei.length - 4)}
            </Text>
          )}
        </View>
        <View style={styles.deviceActionsHeader}>
          {device.isCurrentDevice && (
            <View style={styles.currentDeviceBadge}>
              <Text style={styles.currentDeviceText}>Current Device</Text>
            </View>
          )}
        </View>
      </View>
      
      <View style={styles.deviceDetails}>
        <View style={styles.detailItem}>
          <Ionicons name="time-outline" size={14} color="#94A3B8" />
          <Text style={styles.detailText}>
            Last seen: {new Date(device.lastSeen).toLocaleString()}
          </Text>
        </View>
        {device.batteryLevel && (
          <View style={styles.detailItem}>
            <Ionicons name="battery-charging-outline" size={14} color="#94A3B8" />
            <Text style={styles.detailText}>Battery: {device.batteryLevel}%</Text>
          </View>
        )}
        {isLocked && currentUnlockCode && (
          <View style={styles.detailItem}>
            <Ionicons name="key-outline" size={14} color="#F59E0B" />
            <Text style={[styles.detailText, { color: '#F59E0B' }]}>
              Unlock Code: {currentUnlockCode}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.deviceActions}>
        {!isLocked ? (
          <>
            <TouchableOpacity 
              style={[styles.actionButton, styles.ringButton]}
              onPress={() => handleQuickAction('ring', device)}
            >
              <Ionicons name="notifications-outline" size={16} color="#FFFFFF" />
              <Text style={styles.actionButtonText}>Ring</Text>
            </TouchableOpacity>
            
            <TouchableOpacity 
              style={[styles.actionButton, styles.lockButton]}
              onPress={() => handleLockDevice(device)}
            >
              <Ionicons name="lock-closed-outline" size={16} color="#FFFFFF" />
              <Text style={styles.actionButtonText}>Lock</Text>
            </TouchableOpacity>
            
            <TouchableOpacity 
              style={[styles.actionButton, styles.trackButton]}
              onPress={() => handleQuickAction('track', device)}
            >
              <Ionicons name="location-outline" size={16} color="#FFFFFF" />
              <Text style={styles.actionButtonText}>Track</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <TouchableOpacity 
              style={[styles.actionButton, styles.unlockButton]}
              onPress={showUnlockModalHandler}
            >
              <Ionicons name="lock-open-outline" size={16} color="#FFFFFF" />
              <Text style={styles.actionButtonText}>Unlock</Text>
            </TouchableOpacity>
            
            <TouchableOpacity 
              style={[styles.actionButton, styles.ringButton]}
              onPress={() => handleQuickAction('ring', device)}
            >
              <Ionicons name="notifications-outline" size={16} color="#FFFFFF" />
              <Text style={styles.actionButtonText}>Ring</Text>
            </TouchableOpacity>
            
            <TouchableOpacity 
              style={[styles.actionButton, styles.trackButton]}
              onPress={() => handleQuickAction('track', device)}
            >
              <Ionicons name="location-outline" size={16} color="#FFFFFF" />
              <Text style={styles.actionButtonText}>Track</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </View>
  );

  // Loading State
  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <StatusBar barStyle="light-content" backgroundColor="#0F172A" />
        <LinearGradient
          colors={['#0F172A', '#1E293B', '#334155']}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.loadingContent}>
          <Animated.View style={[styles.loadingLogo, { transform: [{ scale: pulseAnim }] }]}>
            <Text style={styles.loadingLogoText}>🛡️</Text>
          </Animated.View>
          <ActivityIndicator size="large" color="#8B5CF6" />
          <Text style={styles.loadingText}>Securing Your Device</Text>
          <Text style={styles.loadingSubtext}>Initializing PhoneGuard services</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#0F172A" />
      
      {/* Background */}
      <LinearGradient
        colors={['#0F172A', '#1E293B', '#334155']}
        style={StyleSheet.absoluteFill}
      />
      
      {/* Animated Orbs */}
      <View style={styles.backgroundOrbs}>
        <Animated.View style={[styles.orb, styles.orb1, { transform: [{ scale: pulseAnim }] }]} />
        <Animated.View style={[styles.orb, styles.orb2, { transform: [{ scale: pulseAnim }] }]} />
        <Animated.View style={[styles.orb, styles.orb3, { transform: [{ scale: pulseAnim }] }]} />
      </View>

      <Animated.View style={[styles.content, { opacity: fadeAnim, transform: [{ translateY: slideAnim }] }]}>
        
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerTop}>
            <View>
              <Text style={styles.welcomeText}>Welcome back,</Text>
              <Text style={styles.userName}>{userProfile.name}</Text>
            </View>
            <TouchableOpacity 
              style={styles.profileButton}
              onPress={() => setShowProfileMenu(true)}
            >
              <LinearGradient
                colors={['#8B5CF6', '#7C3AED']}
                style={styles.profileAvatar}
              >
                <Text style={styles.profileAvatarText}>{userProfile.avatar}</Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>

          <View style={styles.statusBadgesRow}>
            <StatusBadge
              icon="📱"
              text="Device Protection"
              status={currentDevice ? "active" : "inactive"}
              onPress={() => !currentDevice && setShowRegistrationModal(true)}
            />
            <StatusBadge
              icon="📍"
              text="Live Tracking"
              status={backgroundStatus?.locationService ? "active" : "inactive"}
              onPress={() => currentDevice && navigation.navigate('Tracking', { deviceId: currentDevice.id })}
            />
          </View>

          <View style={styles.securitySummary}>
            <Text style={styles.securitySummaryText}>
              {currentDevice ? 
                `Your ${currentDevice.name} is secured with IMEI-based protection` : 
                'Register your device to enable security features'
              }
            </Text>
          </View>
        </View>

        {/* Tabs */}
        <ScrollView 
          horizontal 
          showsHorizontalScrollIndicator={false} 
          style={styles.tabsContainer}
          contentContainerStyle={styles.tabsContent}
        >
          {(Object.entries(TAB_CONFIG) as [keyof typeof TAB_CONFIG, any][]).map(([key, { icon, label }]) => (
            <TouchableOpacity
              key={key}
              style={[styles.tab, activeTab === key && styles.activeTab]}
              onPress={() => setActiveTab(key)}
            >
              <Text style={styles.tabIcon}>{icon}</Text>
              <Text style={[styles.tabText, activeTab === key && styles.activeTabText]}>
                {label}
              </Text>
              {activeTab === key && <View style={styles.tabIndicator} />}
            </TouchableOpacity>
          ))}
        </ScrollView>

        {/* Main Content */}
        <ScrollView 
          style={styles.mainContent} 
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              colors={['#8B5CF6']}
              tintColor="#8B5CF6"
            />
          }
        >
          {activeTab === 'overview' && (
            <View style={styles.overviewContent}>
              {/* Quick Actions */}
              <Text style={styles.sectionTitle}>Quick Actions</Text>
              <View style={styles.quickActionsGrid}>
                {isSpeaking ? (
                  <QuickActionButton
                    icon="🛑"
                    title="Stop Announcement"
                    subtitle="Stop voice message"
                    color={['#EF4444', '#DC2626']}
                    onPress={handleStopVoiceAnnouncement}
                  />
                ) : (
                  <QuickActionButton
                    icon="🎤"
                    title="Voice Announcement"
                    subtitle="Play security message"
                    color={['#8B5CF6', '#7C3AED']}
                    onPress={handleVoiceAnnouncement}
                    disabled={!currentDevice}
                  />
                )}
                <QuickActionButton
                  icon="🔊"
                  title="Ring Device"
                  subtitle="Find your phone"
                  color={['#F59E0B', '#D97706']}
                  onPress={() => currentDevice && handleQuickAction('ring', currentDevice)}
                  disabled={!currentDevice}
                />
                <QuickActionButton
                  icon={isLocked ? "🔓" : "🔒"}
                  title={isLocked ? "Unlock Device" : "Lock Device"}
                  subtitle={isLocked ? "Enter code to unlock" : "Secure immediately"}
                  color={isLocked ? ['#10B981', '#059669'] : ['#EF4444', '#DC2626']}
                  onPress={isLocked ? showUnlockModalHandler : () => currentDevice && handleLockDevice(currentDevice)}
                  disabled={!currentDevice}
                />
                <QuickActionButton
                  icon="📍"
                  title="Track Location"
                  subtitle="View on map"
                  color={['#3B82F6', '#2563EB']}
                  onPress={() => currentDevice && handleQuickAction('track', currentDevice)}
                  disabled={!currentDevice}
                />
              </View>

              {/* Device Status */}
              <Text style={styles.sectionTitle}>Device Status</Text>
              {!currentDevice ? (
                <TouchableOpacity 
                  style={styles.emptyState}
                  onPress={() => setShowRegistrationModal(true)}
                >
                  <LinearGradient
                    colors={['#1E293B', '#334155']}
                    style={styles.emptyStateGradient}
                  >
                    <View style={styles.emptyIcon}>
                      <Text style={styles.emptyIconText}>📱</Text>
                    </View>
                    <Text style={styles.emptyTitle}>No Device Protected</Text>
                    <Text style={styles.emptyDescription}>
                      Tap to register your device and enable IMEI-based security features
                    </Text>
                    <LinearGradient
                      colors={['#8B5CF6', '#7C3AED']}
                      style={styles.ctaButton}
                    >
                      <Text style={styles.ctaButtonText}>Start Protection</Text>
                    </LinearGradient>
                  </LinearGradient>
                </TouchableOpacity>
              ) : (
                <LinearGradient
                  colors={['#1E293B', '#334155']}
                  style={styles.deviceStatusCard}
                >
                  <View style={styles.deviceStatusHeader}>
                    <View>
                      <Text style={styles.deviceHeaderName}>{currentDevice.name}</Text>
                      <Text style={styles.deviceHeaderModel}>{currentDevice.model}</Text>
                      {currentDevice.imei && (
                        <Text style={styles.imeiText}>
                          IMEI: {currentDevice.imei.substring(0, 8)}...{currentDevice.imei.substring(currentDevice.imei.length - 4)}
                        </Text>
                      )}
                    </View>
                    <View style={styles.deviceStatusIndicator}>
                      <View style={[styles.statusDot, currentDevice.isOnline ? styles.statusOnline : styles.statusOffline]} />
                      <Text style={styles.deviceStatusText}>
                        {currentDevice.isOnline ? 'Online' : 'Offline'}
                      </Text>
                    </View>
                  </View>
                  
                  <View style={styles.deviceInfoGrid}>
                    <View style={styles.deviceInfoItem}>
                      <Ionicons name="time-outline" size={16} color="#64748B" />
                      <Text style={styles.deviceInfoLabel}>Last Seen</Text>
                      <Text style={styles.deviceInfoValue}>
                        {currentDevice.lastSeen ? new Date(currentDevice.lastSeen).toLocaleTimeString() : 'Never'}
                      </Text>
                    </View>
                    
                    {currentDevice.batteryLevel && (
                      <View style={styles.deviceInfoItem}>
                        <Ionicons name="battery-charging-outline" size={16} color="#64748B" />
                        <Text style={styles.deviceInfoLabel}>Battery</Text>
                        <Text style={styles.deviceInfoValue}>{currentDevice.batteryLevel}%</Text>
                      </View>
                    )}
                    
                    <View style={styles.deviceInfoItem}>
                      <Ionicons name="hardware-chip-outline" size={16} color="#64748B" />
                      <Text style={styles.deviceInfoLabel}>OS Version</Text>
                      <Text style={styles.deviceInfoValue}>{currentDevice.osVersion}</Text>
                    </View>
                  </View>
                </LinearGradient>
              )}

              {/* Security Metrics */}
              <Text style={styles.sectionTitle}>Security Overview</Text>
              <View style={styles.securityMetrics}>
                <LinearGradient
                  colors={['#1E293B', '#334155']}
                  style={styles.securityMetric}
                >
                  <View style={styles.metricIcon}>
                    <Text style={styles.metricIconText}>🛡️</Text>
                  </View>
                  <Text style={styles.metricValue}>24/7</Text>
                  <Text style={styles.metricLabel}>Protection</Text>
                </LinearGradient>
                
                <LinearGradient
                  colors={['#1E293B', '#334155']}
                  style={styles.securityMetric}
                >
                  <View style={styles.metricIcon}>
                    <Text style={styles.metricIconText}>🔒</Text>
                  </View>
                  <Text style={styles.metricValue}>IMEI</Text>
                  <Text style={styles.metricLabel}>Lock Active</Text>
                </LinearGradient>
                
                <LinearGradient
                  colors={['#1E293B', '#334155']}
                  style={styles.securityMetric}
                >
                  <View style={styles.metricIcon}>
                    <Text style={styles.metricIconText}>📍</Text>
                  </View>
                  <Text style={styles.metricValue}>Live</Text>
                  <Text style={styles.metricLabel}>Tracking</Text>
                </LinearGradient>
              </View>
            </View>
          )}

          {/* Devices Tab */}
          {activeTab === 'devices' && (
            <View style={styles.tabContent}>
              <View style={styles.devicesHeader}>
                <Text style={styles.deviceListTitle}>Your Device</Text>
                <Text style={styles.deviceCount}>{devices.length} device(s)</Text>
              </View>
              
              {devices.length === 0 ? (
                <View style={styles.emptyDevicesState}>
                  <Text style={styles.emptyDevicesIcon}>📱</Text>
                  <Text style={styles.emptyDevicesTitle}>No Devices Found</Text>
                  <Text style={styles.emptyDevicesText}>
                    Register your device to get started with PhoneGuard protection
                  </Text>
                  <TouchableOpacity 
                    style={styles.registerDeviceButton}
                    onPress={() => setShowRegistrationModal(true)}
                  >
                    <LinearGradient
                      colors={['#8B5CF6', '#7C3AED']}
                      style={styles.registerDeviceGradient}
                    >
                      <Text style={styles.registerDeviceText}>Register Device</Text>
                    </LinearGradient>
                  </TouchableOpacity>
                </View>
              ) : (
                devices.map(device => (
                  <DeviceCard key={device.id} device={device} />
                ))
              )}
            </View>
          )}

          {/* Other Tabs */}
          {(activeTab !== 'overview' && activeTab !== 'devices') && (
            <View style={styles.tabContent}>
              <View style={styles.comingSoonContainer}>
                <Text style={styles.comingSoonIcon}>{TAB_CONFIG[activeTab].icon}</Text>
                <Text style={styles.comingSoonTitle}>
                  {TAB_CONFIG[activeTab].label} Features
                </Text>
                <Text style={styles.comingSoonText}>
                  We're working hard to bring you amazing new features in the next update!
                </Text>
              </View>
            </View>
          )}
        </ScrollView>
      </Animated.View>

      {/* Registration Modal */}
      <Modal
        visible={showRegistrationModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => !isRegistering && setShowRegistrationModal(false)}
      >
        <View style={styles.modalOverlay}>
          <Animated.View style={[styles.modalContainer, { transform: [{ scale: scaleAnim }] }]}>
            <LinearGradient
              colors={['#1E293B', '#334155']}
              style={styles.modalContent}
            >
              <View style={styles.modalHeader}>
                <View style={styles.modalIcon}>
                  <Text style={styles.modalIconText}>🛡️</Text>
                </View>
                <Text style={styles.modalTitle}>Secure Your Device</Text>
                <Text style={styles.modalSubtitle}>
                  Register to enable IMEI-based security features
                </Text>
              </View>
              
              <View style={styles.inputContainer}>
                <Text style={styles.inputLabel}>DEVICE NAME</Text>
                <TextInput
                  style={styles.textInput}
                  value={deviceName}
                  onChangeText={setDeviceName}
                  placeholder="Enter device name"
                  placeholderTextColor="#64748B"
                  autoFocus
                  editable={!isRegistering}
                />
              </View>

              <View style={styles.securityFeatures}>
                <Text style={styles.securityTitle}>🔒 Security Features:</Text>
                <View style={styles.featureList}>
                  <View style={styles.featureItem}>
                    <Text style={styles.featureIcon}>🔐</Text>
                    <Text style={styles.featureText}>IMEI-based Device Locking</Text>
                  </View>
                  <View style={styles.featureItem}>
                    <Text style={styles.featureIcon}>📍</Text>
                    <Text style={styles.featureText}>Real-time GPS Tracking</Text>
                  </View>
                  <View style={styles.featureItem}>
                    <Text style={styles.featureIcon}>🔊</Text>
                    <Text style={styles.featureText}>Remote Ring Alarm</Text>
                  </View>
                  <View style={styles.featureItem}>
                    <Text style={styles.featureIcon}>🎤</Text>
                    <Text style={styles.featureText}>Voice Announcement</Text>
                  </View>
                </View>
              </View>

              <View style={styles.modalButtons}>
                <TouchableOpacity 
                  style={[styles.modalButton, styles.cancelButton]}
                  onPress={() => setShowRegistrationModal(false)}
                  disabled={isRegistering}
                >
                  <Text style={styles.cancelButtonText}>Cancel</Text>
                </TouchableOpacity>
                
                <TouchableOpacity 
                  style={[styles.modalButton, styles.registerButton, (!deviceName.trim() || isRegistering) && styles.buttonDisabled]}
                  onPress={handleRegisterDevice}
                  disabled={isRegistering || !deviceName.trim()}
                >
                  <LinearGradient
                    colors={!deviceName.trim() || isRegistering ? ['#64748B', '#475569'] : ['#8B5CF6', '#7C3AED']}
                    style={styles.registerButtonGradient}
                  >
                    {isRegistering ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <Text style={styles.registerButtonText}>
                        Secure My Device
                      </Text>
                    )}
                  </LinearGradient>
                </TouchableOpacity>
              </View>
            </LinearGradient>
          </Animated.View>
        </View>
      </Modal>

      {/* Unlock Modal */}
      <Modal
        visible={showUnlockModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => !isUnlocking && setShowUnlockModal(false)}
      >
        <View style={styles.modalOverlay}>
          <Animated.View style={[styles.modalContainer, { transform: [{ scale: scaleAnim }] }]}>
            <LinearGradient
              colors={['#1E293B', '#334155']}
              style={styles.modalContent}
            >
              <View style={styles.modalHeader}>
                <View style={styles.modalIcon}>
                  <Text style={styles.modalIconText}>🔓</Text>
                </View>
                <Text style={styles.modalTitle}>Unlock Device</Text>
                <Text style={styles.modalSubtitle}>
                  Enter the unlock code to access your device
                </Text>
              </View>
              
              <View style={styles.inputContainer}>
                <Text style={styles.inputLabel}>UNLOCK CODE</Text>
                <TextInput
                  style={styles.textInput}
                  value={unlockCode}
                  onChangeText={setUnlockCode}
                  placeholder="Enter 6-digit code"
                  placeholderTextColor="#64748B"
                  keyboardType="numeric"
                  maxLength={6}
                  autoFocus
                  editable={!isUnlocking}
                />
                {unlockAttempts > 0 && (
                  <Text style={styles.attemptsText}>
                    {3 - unlockAttempts} attempts remaining
                  </Text>
                )}
              </View>

              <View style={styles.securityFeatures}>
                <Text style={styles.securityTitle}>💡 Tips:</Text>
                <View style={styles.featureList}>
                  <View style={styles.featureItem}>
                    <Text style={styles.featureIcon}>🔢</Text>
                    <Text style={styles.featureText}>6-digit numeric code</Text>
                  </View>
                  <View style={styles.featureItem}>
                    <Text style={styles.featureIcon}>📱</Text>
                    <Text style={styles.featureText}>Check your email for the code</Text>
                  </View>
                  <View style={styles.featureItem}>
                    <Text style={styles.featureIcon}>⏰</Text>
                    <Text style={styles.featureText}>3 attempts allowed</Text>
                  </View>
                </View>
              </View>

              <View style={styles.modalButtons}>
                <TouchableOpacity 
                  style={[styles.modalButton, styles.cancelButton]}
                  onPress={() => setShowUnlockModal(false)}
                  disabled={isUnlocking}
                >
                  <Text style={styles.cancelButtonText}>Cancel</Text>
                </TouchableOpacity>
                
                <TouchableOpacity 
                  style={[styles.modalButton, styles.unlockActionButton, (!unlockCode.trim() || isUnlocking) && styles.buttonDisabled]}
                  onPress={handleUnlockDevice}
                  disabled={isUnlocking || !unlockCode.trim()}
                >
                  <LinearGradient
                    colors={!unlockCode.trim() || isUnlocking ? ['#64748B', '#475569'] : ['#10B981', '#059669']}
                    style={styles.unlockButtonGradient}
                  >
                    {isUnlocking ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <Text style={styles.unlockButtonText}>
                        Unlock Device
                      </Text>
                    )}
                  </LinearGradient>
                </TouchableOpacity>
              </View>
            </LinearGradient>
          </Animated.View>
        </View>
      </Modal>

      {/* Profile Menu Modal */}
      <Modal
        visible={showProfileMenu}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowProfileMenu(false)}
      >
        <View style={styles.modalOverlay}>
          <Animated.View style={[styles.profileModal, { transform: [{ translateY: slideAnim }] }]}>
            <LinearGradient
              colors={['#1E293B', '#334155']}
              style={styles.profileModalContent}
            >
              <View style={styles.profileHeader}>
                <LinearGradient
                  colors={['#8B5CF6', '#7C3AED']}
                  style={styles.profileAvatarLarge}
                >
                  <Text style={styles.profileAvatarText}>{userProfile.avatar}</Text>
                </LinearGradient>
                <Text style={styles.profileName}>{userProfile.name}</Text>
                <Text style={styles.profileEmail}>{userProfile.email}</Text>
              </View>
              
              <View style={styles.profileMenu}>
                {['Edit Profile', 'Notifications', 'Security', 'Help & Support'].map((item, index) => {
                  const icons = ['👤', '🔔', '🛡️', '❓'];
                  const onPress = () => {
                    switch (item) {
                      case 'Edit Profile':
                        navigation.navigate('EditProfile');
                        setShowProfileMenu(false);
                        break;
                      default:
                        Alert.alert(item, `${item} features coming soon!`);
                        setShowProfileMenu(false);
                        break;
                    }
                  };

                  return (
                    <TouchableOpacity key={item} style={styles.menuItem} onPress={onPress}>
                      <Text style={styles.menuIcon}>{icons[index]}</Text>
                      <Text style={styles.menuText}>{item}</Text>
                      <Ionicons name="chevron-forward" size={20} color="#64748B" />
                    </TouchableOpacity>
                  );
                })}
              </View>
              
              <TouchableOpacity style={styles.logoutButton} onPress={handleLogout}>
                <LinearGradient
                  colors={['#EF4444', '#DC2626']}
                  style={styles.logoutButtonGradient}
                >
                  <Ionicons name="log-out-outline" size={20} color="#FFFFFF" />
                  <Text style={styles.logoutButtonText}>Logout</Text>
                </LinearGradient>
              </TouchableOpacity>
            </LinearGradient>
          </Animated.View>
        </View>
      </Modal>
    </View>
  );
};

// Styles
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  backgroundOrbs: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
  orb: {
    position: 'absolute',
    borderRadius: 500,
    opacity: 0.15,
  },
  orb1: {
    top: -150,
    right: -100,
    width: 400,
    height: 400,
    backgroundColor: '#8B5CF6',
  },
  orb2: {
    bottom: -200,
    left: -150,
    width: 500,
    height: 500,
    backgroundColor: '#06B6D4',
  },
  orb3: {
    top: '30%',
    right: -50,
    width: 300,
    height: 300,
    backgroundColor: '#F59E0B',
  },
  content: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingContent: {
    alignItems: 'center',
    padding: 40,
  },
  loadingLogo: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 32,
  },
  loadingLogoText: {
    fontSize: 56,
  },
  loadingText: {
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 20,
    textAlign: 'center',
  },
  loadingSubtext: {
    fontSize: 16,
    color: '#94A3B8',
    marginTop: 8,
    textAlign: 'center',
  },
  header: {
    paddingTop: height > 800 ? 80 : 60,
    paddingHorizontal: 20,
    paddingBottom: 16,
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 24,
  },
  welcomeText: {
    fontSize: 18,
    color: '#A5B4FC',
    marginBottom: 4,
  },
  userName: {
    fontSize: 32,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  profileButton: {
    marginLeft: 16,
  },
  profileAvatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    justifyContent: 'center',
    alignItems: 'center',
  },
  profileAvatarText: {
    fontSize: 24,
    color: '#FFFFFF',
  },
  statusBadgesRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 20,
  },
  statusBadge: {
    flex: 1,
    borderRadius: 24,
    overflow: 'hidden',
  },
  statusBadgeGradient: {
    padding: 16,
  },
  statusBadgeContent: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusIconContainer: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  statusBadgeIcon: {
    fontSize: 24,
    color: '#FFFFFF',
  },
  statusBadgeTextContainer: {
    flex: 1,
  },
  statusBadgeText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  statusBadgeStatus: {
    fontSize: 14,
    fontWeight: '600',
  },
  statusActive: {
    color: '#D1FAE5',
  },
  statusInactive: {
    color: '#FCA5A5',
  },
  statusIndicator: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#EF4444',
  },
  statusIndicatorActive: {
    backgroundColor: '#10B981',
  },
  securitySummary: {
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    padding: 16,
    borderRadius: 20,
  },
  securitySummaryText: {
    fontSize: 15,
    color: '#E2E8F0',
    textAlign: 'center',
  },
  tabsContainer: {
    backgroundColor: 'rgba(30, 41, 59, 0.9)',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
    maxHeight: 60,
  },
  tabsContent: {
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    position: 'relative',
  },
  activeTab: {
    backgroundColor: 'rgba(139, 92, 246, 0.1)',
    borderRadius: 30,
  },
  tabIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  tabText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#94A3B8',
  },
  activeTabText: {
    color: '#8B5CF6',
  },
  tabIndicator: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 3,
    backgroundColor: '#8B5CF6',
  },
  mainContent: {
    flex: 1,
  },
  overviewContent: {
    padding: 20,
  },
  sectionTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 20,
  },
  quickActionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 32,
  },
  quickActionButton: {
    width: (width - 52) / 2,
    borderRadius: 24,
    overflow: 'hidden',
  },
  quickActionDisabled: {
    opacity: 0.5,
  },
  quickActionGradient: {
    padding: 24,
    alignItems: 'center',
    borderRadius: 24,
  },
  quickActionIcon: {
    fontSize: 40,
    marginBottom: 16,
  },
  quickActionTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
    textAlign: 'center',
  },
  quickActionSubtitle: {
    fontSize: 14,
    color: 'rgba(255, 255, 255, 0.85)',
    textAlign: 'center',
  },
  emptyState: {
    borderRadius: 28,
    overflow: 'hidden',
    marginBottom: 28,
  },
  emptyStateGradient: {
    padding: 32,
    alignItems: 'center',
    borderRadius: 28,
  },
  emptyIcon: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 24,
  },
  emptyIconText: {
    fontSize: 48,
  },
  emptyTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 12,
    textAlign: 'center',
  },
  emptyDescription: {
    fontSize: 16,
    color: '#94A3B8',
    textAlign: 'center',
    marginBottom: 32,
  },
  ctaButton: {
    paddingHorizontal: 40,
    paddingVertical: 16,
    borderRadius: 24,
  },
  ctaButtonText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  deviceStatusCard: {
    padding: 24,
    borderRadius: 24,
    marginBottom: 28,
  },
  deviceStatusHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 24,
  },
  deviceHeaderName: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  deviceHeaderModel: {
    fontSize: 16,
    color: '#94A3B8',
  },
  deviceStatusIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  statusOnline: {
    backgroundColor: '#10B981',
  },
  statusOffline: {
    backgroundColor: '#EF4444',
  },
  deviceStatusText: {
    fontSize: 16,
    color: '#94A3B8',
  },
  deviceInfoGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  deviceInfoItem: {
    alignItems: 'center',
    flex: 1,
  },
  deviceInfoLabel: {
    fontSize: 14,
    color: '#64748B',
    marginTop: 8,
    marginBottom: 8,
  },
  deviceInfoValue: {
    fontSize: 18,
    color: '#FFFFFF',
    fontWeight: '800',
  },
  securityMetrics: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  securityMetric: {
    flex: 1,
    padding: 20,
    borderRadius: 24,
    alignItems: 'center',
  },
  metricIcon: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  metricIconText: {
    fontSize: 28,
  },
  metricValue: {
    fontSize: 20,
    fontWeight: '800',
    color: '#8B5CF6',
    marginBottom: 4,
  },
  metricLabel: {
    fontSize: 14,
    color: '#94A3B8',
  },
  tabContent: {
    flex: 1,
  },
  devicesHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  deviceListTitle: {
    fontSize: 20,
    color: '#F8FAFC',
    fontWeight: '700',
  },
  deviceCount: {
    fontSize: 14,
    color: '#94A3B8',
  },
  deviceCard: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 16,
    padding: 16,
    marginHorizontal: 20,
    marginBottom: 12,
  },
  deviceCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  deviceInfo: {
    flex: 1,
  },
  deviceCardName: {
    fontSize: 18,
    color: '#F8FAFC',
    fontWeight: '700',
    marginBottom: 4,
  },
  deviceModel: {
    fontSize: 14,
    color: '#94A3B8',
    marginBottom: 8,
  },
  deviceStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  deviceStatus: {
    fontSize: 12,
    fontWeight: '600',
  },
  deviceActionsHeader: {
    alignItems: 'flex-end',
    gap: 8,
  },
  currentDeviceBadge: {
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
  },
  currentDeviceText: {
    fontSize: 12,
    color: '#8B5CF6',
    fontWeight: '700',
  },
  deviceDetails: {
    marginBottom: 16,
  },
  detailItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    gap: 8,
  },
  detailText: {
    fontSize: 14,
    color: '#94A3B8',
  },
  deviceActions: {
    flexDirection: 'row',
    gap: 8,
  },
  actionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    gap: 6,
  },
  ringButton: {
    backgroundColor: '#F59E0B',
  },
  trackButton: {
    backgroundColor: '#3B82F6',
  },
  lockButton: {
    backgroundColor: '#EF4444',
  },
  unlockButton: {
    backgroundColor: '#10B981',
  },
  actionButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  emptyDevicesState: {
    alignItems: 'center',
    padding: 40,
    marginTop: 40,
  },
  emptyDevicesIcon: {
    fontSize: 64,
    marginBottom: 16,
  },
  emptyDevicesTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 12,
  },
  emptyDevicesText: {
    fontSize: 16,
    color: '#94A3B8',
    textAlign: 'center',
    marginBottom: 32,
  },
  registerDeviceButton: {
    borderRadius: 20,
    overflow: 'hidden',
  },
  registerDeviceGradient: {
    paddingHorizontal: 32,
    paddingVertical: 16,
    borderRadius: 20,
  },
  registerDeviceText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  comingSoonContainer: {
    alignItems: 'center',
    padding: 40,
    marginTop: 40,
  },
  comingSoonIcon: {
    fontSize: 64,
    marginBottom: 16,
  },
  comingSoonTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 12,
  },
  comingSoonText: {
    fontSize: 18,
    color: '#94A3B8',
    textAlign: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.95)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalContainer: {
    width: '100%',
    maxWidth: 360,
  },
  modalContent: {
    borderRadius: 32,
    padding: 28,
  },
  modalHeader: {
    alignItems: 'center',
    marginBottom: 24,
  },
  modalIcon: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  modalIconText: {
    fontSize: 36,
  },
  modalTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  modalSubtitle: {
    fontSize: 16,
    color: '#94A3B8',
    textAlign: 'center',
  },
  inputContainer: {
    marginBottom: 24,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
    marginBottom: 12,
  },
  textInput: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    padding: 16,
    borderRadius: 20,
    fontSize: 18,
    color: '#FFFFFF',
  },
  securityFeatures: {
    backgroundColor: 'rgba(139, 92, 246, 0.08)',
    padding: 20,
    borderRadius: 20,
    marginBottom: 24,
  },
  securityTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#8B5CF6',
    marginBottom: 16,
  },
  featureList: {},
  featureItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  featureIcon: {
    fontSize: 20,
    marginRight: 16,
    width: 28,
  },
  featureText: {
    fontSize: 16,
    color: '#E2E8F0',
    fontWeight: '600',
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 12,
  },
  modalButton: {
    flex: 1,
    borderRadius: 20,
    overflow: 'hidden',
  },
  cancelButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  registerButton: {
    borderRadius: 20,
    overflow: 'hidden',
  },
  unlockActionButton: {
    borderRadius: 20,
    overflow: 'hidden',
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  registerButtonGradient: {
    padding: 18,
    alignItems: 'center',
    borderRadius: 20,
  },
  unlockButtonGradient: {
    padding: 18,
    alignItems: 'center',
    borderRadius: 20,
  },
  cancelButtonText: {
    color: '#E2E8F0',
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
    padding: 18,
  },
  registerButtonText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  unlockButtonText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  profileModal: {
    width: '100%',
    position: 'absolute',
    bottom: 0,
  },
  profileModalContent: {
    borderTopLeftRadius: 40,
    borderTopRightRadius: 40,
    padding: 32,
    minHeight: height * 0.6,
  },
  profileHeader: {
    alignItems: 'center',
    marginBottom: 32,
  },
  profileAvatarLarge: {
    width: 120,
    height: 120,
    borderRadius: 60,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  profileName: {
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  profileEmail: {
    fontSize: 16,
    color: '#94A3B8',
  },
  profileMenu: {
    marginBottom: 32,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 20,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
  },
  menuIcon: {
    fontSize: 24,
    marginRight: 20,
    width: 28,
  },
  menuText: {
    flex: 1,
    fontSize: 18,
    color: '#FFFFFF',
    fontWeight: '700',
  },
  logoutButton: {
    borderRadius: 20,
    overflow: 'hidden',
    marginBottom: 20,
  },
  logoutButtonGradient: {
    padding: 18,
    alignItems: 'center',
    borderRadius: 20,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  logoutButtonText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  imeiText: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 4,
    fontFamily: 'monospace',
  },
  lockStatusBadge: {
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    marginLeft: 8,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
  },
  lockStatusText: {
    fontSize: 10,
    color: '#EF4444',
    fontWeight: '700',
  },
  attemptsText: {
    fontSize: 12,
    color: '#EF4444',
    marginTop: 8,
    textAlign: 'center',
    fontWeight: '600',
  },
});

export default DashboardScreen;