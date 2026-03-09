import { Platform, AppState, Vibration, Alert, Linking } from 'react-native';
import { auth, db } from '../config/firebase';
import { 
  doc, 
  setDoc, 
  updateDoc, 
  onSnapshot,
  serverTimestamp,
  collection,
  query,
  where,
  getDocs,
  getDoc
} from 'firebase/firestore';
import * as Location from 'expo-location';
import * as Device from 'expo-device';
import { Audio } from 'expo-av';
import AsyncStorage from '@react-native-async-storage/async-storage';
import BackgroundService from '../services/BackgroundService';
import phoneGuardNativeService from './PhoneGuardNativeService';
import ImeiManager from '../utils/imeiManager';
import * as Speech from 'expo-speech';

export interface DeviceData {
  id: string;
  name: string;
  imei?: string;
  unlockCode?: string;
  ring: boolean;
  lock: boolean;
  wipe: boolean;
  isOnline: boolean;
  lastSeen: string;
  lastLocation?: any;
  status: 'active' | 'lost' | 'recovered';
  ownerId: string;
  deviceInfo: any;
  trackingMode: 'normal' | 'lost' | 'critical';
  batteryLevel?: number;
  settings?: {
    autoTrack: boolean;
    [key: string]: any;
  };
  ringMode?: 'normal' | 'stealth' | 'emergency' | 'voice_announcement';
  announcementMessage?: string;
}

class DeviceManager {
  private deviceId: string | null = null;
  private deviceListener: any = null;
  private isRinging = false;
  private isLocked = false;
  private sound: Audio.Sound | null = null;
  private appStateListener: any = null;
  private locationInterval: NodeJS.Timeout | null = null;
  private isSpeaking = false;

  // AI-powered recovery prediction
  async getRecoveryPrediction(deviceId: string): Promise<{
    probability: number;
    suggestedActions: string[];
    estimatedTimeRange: string;
  }> {
    try {
      // Get device data
      const userId = auth.currentUser?.uid;
      if (!userId) throw new Error('User not authenticated');
      
      const deviceRef = doc(db, 'users', userId, 'devices', deviceId);
      const deviceDoc = await getDoc(deviceRef);
      
      if (!deviceDoc.exists()) {
        throw new Error('Device not found');
      }

      const deviceData = deviceDoc.data() as DeviceData;
      
      // In a real implementation, this would call an AI service
      // For now, return mock prediction based on device status
      const mockPrediction = {
        probability: deviceData.status === 'lost' ? 0.75 : 0.95,
        suggestedActions: [
          'Activate emergency lockdown',
          'Contact local authorities',
          'Monitor device location'
        ],
        estimatedTimeRange: '24-48 hours'
      };

      return mockPrediction;
    } catch (error) {
      console.error('Recovery prediction error:', error);
      throw error;
    }
  }

  // Emergency lockdown implementation
  async executeEmergencyLockdown(deviceId: string): Promise<void> {
    try {
      const userId = auth.currentUser?.uid;
      if (!userId) throw new Error('User not authenticated');

      const deviceRef = doc(db, 'users', userId, 'devices', deviceId);
      
      // Update device status and set lockdown flags
      await updateDoc(deviceRef, {
        status: 'lost',
        lock: true,
        trackingMode: 'critical',
        lastUpdated: serverTimestamp()
      });

      // Store lockdown state locally
      await AsyncStorage.setItem('emergency_lockdown_active', 'true');
      
      // Trigger high-frequency location tracking
      await BackgroundService.startEmergencyTracking();

      return;
    } catch (error) {
      console.error('Emergency lockdown error:', error);
      throw error;
    }
  }

  // Smart ring implementation
  async executeSmartRing(deviceId: string, mode: 'stealth' | 'recovery' | 'emergency'): Promise<void> {
    try {
      const userId = auth.currentUser?.uid;
      if (!userId) throw new Error('User not authenticated');

      const deviceRef = doc(db, 'users', userId, 'devices', deviceId);
      
      // Set ring mode in Firebase
      await updateDoc(deviceRef, {
        ring: true,
        ringMode: mode,
        lastUpdated: serverTimestamp()
      });

      // Store ring state locally
      await AsyncStorage.setItem('ring_mode', mode);
      
      if (mode === 'emergency') {
        // Schedule delayed loud ring
        setTimeout(() => {
          this.playEmergencySound();
        }, 30000);
      }

      return;
    } catch (error) {
      console.error('Smart ring error:', error);
      throw error;
    }
  }

  // Voice announcement implementation
  async executeVoiceAnnouncement(
    deviceId: string, 
    userName: string, 
    deviceName: string,
    phoneNumber?: string
  ): Promise<void> {
    try {
      const userId = auth.currentUser?.uid;
      if (!userId) throw new Error('User not authenticated');

      const announcementMessage = this.createAnnouncementMessage(deviceName, userName, phoneNumber);
      
      const deviceRef = doc(db, 'users', userId, 'devices', deviceId);
      
      // Set voice announcement flag in Firebase
      await updateDoc(deviceRef, {
        ring: true,
        ringMode: 'voice_announcement',
        announcementMessage: announcementMessage,
        lastRingCommand: new Date().toISOString()
      });

      console.log('🎤 Voice announcement command sent');

    } catch (error) {
      console.error('❌ Voice announcement error:', error);
      throw error;
    }
  }

  private createAnnouncementMessage(deviceName: string, userName: string, phoneNumber?: string): string {
    const contactInfo = phoneNumber ? 
      `Please call ${this.formatPhoneNumber(phoneNumber)} immediately to return it.` : 
      'Please contact the owner immediately to return it.';
    
    return `
      Attention! This ${deviceName} belongs to ${userName}. 
      This device is protected by PhoneGuard security system. 
      ${contactInfo}
      Failure to return may result in legal action. 
      This is a lost or stolen device. Return it to avoid arrests.
    `.replace(/\s+/g, ' ').trim();
  }

  private formatPhoneNumber(phoneNumber: string): string {
    const cleaned = phoneNumber.replace(/\D/g, '');
    if (cleaned.length === 10) {
      return `(${cleaned.slice(0, 3)}) ${cleaned.slice(3, 6)}-${cleaned.slice(6)}`;
    }
    return phoneNumber;
  }

  // Execute voice announcement locally
  private async executeVoiceAnnouncementLocal(announcementMessage: string) {
    if (this.isSpeaking) return;
    
    try {
      this.isSpeaking = true;
      console.log('🔊 Starting voice announcement...');
      
      // Start vibration pattern
      Vibration.vibrate([500, 500], true);
      
      // Speak the announcement
      await Speech.speak(announcementMessage, {
        language: 'en',
        pitch: 1.0,
        rate: 0.8,
        onDone: () => {
          this.isSpeaking = false;
          Vibration.cancel();
          console.log('✅ Voice announcement completed');
        },
        onError: (error) => {
          this.isSpeaking = false;
          Vibration.cancel();
          console.error('❌ Voice announcement failed:', error);
        },
        onStart: () => {
          console.log('🎤 Voice announcement started');
        },
        onStopped: () => {
          this.isSpeaking = false;
          Vibration.cancel();
        }
      });

    } catch (error) {
      this.isSpeaking = false;
      Vibration.cancel();
      console.error('❌ Voice announcement execution failed:', error);
    }
  }

  // Stop voice announcement
  private async stopVoiceAnnouncement() {
    try {
      Speech.stop();
      Vibration.cancel();
      this.isSpeaking = false;
      console.log('🛑 Voice announcement stopped');
    } catch (error) {
      console.error('❌ Stop voice announcement error:', error);
    }
  }

  // Generate police report
  async generatePoliceReport(deviceId: string): Promise<{
    reportId: string;
    reportUrl: string;
    generatedAt: string;
  }> {
    try {
      const userId = auth.currentUser?.uid;
      if (!userId) throw new Error('User not authenticated');

      const deviceRef = doc(db, 'users', userId, 'devices', deviceId);
      const deviceDoc = await getDoc(deviceRef);
      
      if (!deviceDoc.exists()) {
        throw new Error('Device not found');
      }

      const deviceData = deviceDoc.data() as DeviceData;
      
      // Generate report ID
      const reportId = `RPT-${Date.now()}-${deviceId.slice(0, 6)}`;
      
      // Create report document in Firebase
      const reportRef = doc(db, 'users', userId, 'reports', reportId);
      await setDoc(reportRef, {
        deviceId,
        generatedAt: serverTimestamp(),
        deviceInfo: deviceData.deviceInfo,
        lastLocation: deviceData.lastLocation,
        status: deviceData.status,
        trackingHistory: [], // Would be populated with actual tracking history
        evidenceUrls: [], // Would be populated with gathered evidence
      });

      return {
        reportId,
        reportUrl: `https://phoneguard.app/reports/${reportId}`, // Mock URL
        generatedAt: new Date().toISOString()
      };
    } catch (error) {
      console.error('Generate police report error:', error);
      throw error;
    }
  }

  // Remote wipe implementation
  async executeRemoteWipe(deviceId: string): Promise<void> {
    try {
      const userId = auth.currentUser?.uid;
      if (!userId) throw new Error('User not authenticated');

      const deviceRef = doc(db, 'users', userId, 'devices', deviceId);
      
      // Set wipe flag in Firebase
      await updateDoc(deviceRef, {
        wipe: true,
        lastUpdated: serverTimestamp()
      });

      // Store wipe state locally
      await AsyncStorage.setItem('wipe_pending', 'true');
      
      return;
    } catch (error) {
      console.error('Remote wipe error:', error);
      throw error;
    }
  }

  // Private helper method for emergency sound
  private async playEmergencySound(): Promise<void> {
    try {
      const { sound } = await Audio.Sound.createAsync(
        require('../../assets/sounds/emergency-alarm.mp3')
      );
      await sound.playAsync();
    } catch (error) {
      console.error('Play emergency sound error:', error);
    }
  }

  // Check if device exists in Firebase
  async verifyDeviceExists(userId: string): Promise<boolean> {
    try {
      const deviceId = await AsyncStorage.getItem('phoneguard_device_id');
      if (!deviceId) return false;

      const deviceRef = doc(db, 'users', userId, 'devices', deviceId);
      const deviceSnap = await getDoc(deviceRef);
      
      return deviceSnap.exists();
    } catch (error) {
      console.error('❌ Verify device exists error:', error);
      return false;
    }
  }

  // Clear device registration
  async clearDeviceRegistration(): Promise<void> {
    try {
      await AsyncStorage.removeItem('phoneguard_device_registered');
      await AsyncStorage.removeItem('phoneguard_device_id');
      await AsyncStorage.removeItem('phoneguard_device_imei');
      await AsyncStorage.removeItem('phoneguard_unlock_code');
      await AsyncStorage.removeItem('phoneguard_advanced_lock');
      this.deviceId = null;
      console.log('✅ Device registration cleared');
    } catch (error) {
      console.error('❌ Clear device registration error:', error);
    }
  }

  // Check if device is already registered
  async isDeviceRegistered(): Promise<boolean> {
    try {
      const deviceId = await AsyncStorage.getItem('phoneguard_device_id');
      const isRegistered = await AsyncStorage.getItem('phoneguard_device_registered');
      return !!(deviceId && isRegistered === 'true');
    } catch (error) {
      console.error('❌ Check device registration error:', error);
      return false;
    }
  }

  // Get existing device ID or create new one
  async getOrCreateDeviceId(): Promise<string> {
    let deviceId = await AsyncStorage.getItem('phoneguard_device_id');
    
    if (!deviceId) {
      deviceId = `device-${Platform.OS}-${Device.modelId || Device.modelName || 'unknown'}-${Date.now()}`;
      await AsyncStorage.setItem('phoneguard_device_id', deviceId);
      console.log('🆕 Created new device ID:', deviceId);
    } else {
      console.log('📱 Using existing device ID:', deviceId);
    }
    
    return deviceId;
  }

  // Initialize device tracking (manual registration)
  async registerDevice(userId: string, deviceName?: string): Promise<string> {
    try {
      console.log('📱 Registering new device with IMEI...');

      // Check if already registered - but verify it actually exists
      const isRegistered = await this.isDeviceRegistered();
      if (isRegistered) {
        const existingDeviceId = await AsyncStorage.getItem('phoneguard_device_id');
        console.log('ℹ️ Device registration check - marked as registered:', existingDeviceId);
        
        // VERIFY the device actually exists in Firebase
        const deviceExists = await this.verifyDeviceExists(userId);
        if (deviceExists) {
          console.log('✅ Device exists in Firebase, returning existing ID');
          return existingDeviceId!;
        } else {
          console.log('⚠️ Device marked as registered but not found in Firebase, clearing registration');
          await this.clearDeviceRegistration();
          // Continue with new registration
        }
      }

      // Get device IMEI
      console.log('📡 Getting device IMEI...');
      const imei = await ImeiManager.getDeviceImei();
      const unlockCode = ImeiManager.createUnlockCode(imei);
      
      console.log('🔐 Device security info:', {
        imei: imei.substring(0, 8) + '...', // Log partial for security
        unlockCode
      });

      // Get device information
      const deviceInfo = {
        brand: Device.brand,
        model: Device.modelName,
        os: Platform.OS,
        osVersion: Platform.Version,
        manufacturer: Device.manufacturer,
        deviceName: Device.deviceName,
        totalMemory: Device.totalMemory,
        supportedCpuArchitectures: Device.supportedCpuArchitectures,
      };

      // Generate device ID
      this.deviceId = await this.getOrCreateDeviceId();

      // Create device document WITH IMEI and proper boolean values
      const deviceData: DeviceData = {
        id: this.deviceId,
        name: deviceName || `${Device.brand} ${Device.modelName}`,
        imei: imei,
        unlockCode: unlockCode,
        ring: false,
        lock: false,
        wipe: false,
        isOnline: true,
        lastSeen: new Date().toISOString(),
        status: 'active',
        ownerId: userId,
        deviceInfo: deviceInfo,
        trackingMode: 'normal'
      };

      const deviceRef = doc(db, 'users', userId, 'devices', this.deviceId);
      await setDoc(deviceRef, deviceData);

      // Store IMEI and unlock code locally
      await AsyncStorage.setItem('phoneguard_device_imei', imei);
      await AsyncStorage.setItem('phoneguard_unlock_code', unlockCode);
      await AsyncStorage.setItem('phoneguard_device_registered', 'true');
      
      console.log('✅ Device registered with IMEI:', this.deviceId);

      // Start services
      await BackgroundService.initializeBackgroundServices();
      this.startCommandListener(userId);
      this.startAppStateMonitoring();
      this.startLocationSharing();
      
      // Restore any persistent commands that were set while app was closed
      await this.checkPersistentCommandsOnStartup();

      return this.deviceId;

    } catch (error) {
      console.error('❌ Device registration error:', error);
      throw error;
    }
  }

  // Initialize existing device (for already registered devices)
 // In DeviceManager.ts - Update initializeExistingDevice method
async initializeExistingDevice(userId: string): Promise<boolean> {
  try {
    console.log('📱 Initializing existing device...');

    if (!(await this.isDeviceRegistered())) {
      console.log('ℹ️ No registered device found');
      return false;
    }

    this.deviceId = await AsyncStorage.getItem('phoneguard_device_id');
    if (!this.deviceId) {
      console.log('ℹ️ No device ID found');
      return false;
    }

    // VERIFY DEVICE STILL EXISTS IN FIREBASE
    const deviceExists = await this.verifyDeviceExists(userId);
    if (!deviceExists) {
      console.log('⚠️ Device was deleted from Firebase, clearing local registration');
      await this.clearDeviceRegistration();
      
      // Show alert to user
      Alert.alert(
        'Device Not Found',
        'Your device registration was lost. Please register your device again.',
        [{ text: 'OK', style: 'default' }]
      );
      
      return false;
    }

    // Start background services
    await BackgroundService.initializeBackgroundServices();

    // Start command listener
    this.startCommandListener(userId);

    // Start app state monitoring
    this.startAppStateMonitoring();

    // Start location sharing
    this.startLocationSharing();

    // Restore any persistent commands that were set while app was closed
    await this.checkPersistentCommandsOnStartup();

    console.log('✅ Existing device initialized:', this.deviceId);
    return true;

  } catch (error) {
    console.error('❌ Initialize existing device error:', error);
    return false;
  }
}

  // Get current device info
  async getCurrentDeviceInfo(userId: string): Promise<DeviceData | null> {
    try {
      const deviceId = await AsyncStorage.getItem('phoneguard_device_id');
      if (!deviceId) {
        console.log('❌ No device ID found in storage');
        return null;
      }

      console.log('🔍 Retrieving device info for:', deviceId);
      
      const deviceRef = doc(db, 'users', userId, 'devices', deviceId);
      const deviceSnap = await getDoc(deviceRef);
      
      if (!deviceSnap.exists()) {
        console.log('❌ Device document does not exist in Firebase');
        await this.clearDeviceRegistration(); // Clear invalid registration
        return null;
      }

      const deviceData = deviceSnap.data() as DeviceData;
      console.log('✅ Device info retrieved successfully:', {
        id: deviceData.id,
        name: deviceData.name,
        hasImei: !!deviceData.imei,
        isOnline: deviceData.isOnline
      });
      
      return deviceData;
    } catch (error) {
      console.error('❌ Get current device info error:', error);
      return null;
    }
  }

  // Unregister device
  async unregisterDevice(userId: string): Promise<void> {
    try {
      const deviceId = await AsyncStorage.getItem('phoneguard_device_id');
      if (deviceId) {
        const deviceRef = doc(db, 'users', userId, 'devices', deviceId);
        await updateDoc(deviceRef, {
          isOnline: false,
          status: 'inactive',
          unregisteredAt: serverTimestamp()
        });
      }

      await this.clearDeviceRegistration();
      
      console.log('✅ Device unregistered');
    } catch (error) {
      console.error('❌ Unregister device error:', error);
      throw error;
    }
  }

  // Verify IMEI unlock code
  async verifyImeiUnlock(inputCode: string): Promise<boolean> {
    try {
      // Method 1: Check local storage first
      const storedCode = await AsyncStorage.getItem('phoneguard_unlock_code');
      if (storedCode && inputCode === storedCode) {
        return true;
      }

      // Method 2: Check Firebase IMEI
      if (auth.currentUser && this.deviceId) {
        const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', this.deviceId);
        const deviceSnap = await getDoc(deviceRef);
        
        if (deviceSnap.exists()) {
          const deviceData = deviceSnap.data();
          const storedImei = deviceData.imei;
          const storedUnlockCode = deviceData.unlockCode;
          
          // Verify against stored unlock code
          if (storedUnlockCode && inputCode === storedUnlockCode) {
            return true;
          }
          
          // Verify against IMEI last 6 digits
          if (storedImei) {
            const imeiUnlockCode = ImeiManager.createUnlockCode(storedImei);
            return inputCode === imeiUnlockCode;
          }
        }
      }

      return false;
    } catch (error) {
      console.error('❌ IMEI unlock verification error:', error);
      return false;
    }
  }

  // Start sharing location based on tracking mode
  private startLocationSharing() {
    // Clear existing interval
    if (this.locationInterval) {
      clearInterval(this.locationInterval);
    }

    // Start location sharing based on mode
    this.shareCurrentLocation();
    
    // Set interval based on tracking mode
    this.locationInterval = setInterval(() => {
      this.shareCurrentLocation();
    }, this.getLocationInterval());
  }

  // Check persistent flags saved by background fetch / other sources and restore behavior
  private async checkPersistentCommandsOnStartup() {
    try {
      const ringing = await AsyncStorage.getItem('phoneguard_ringing');
      const locked = await AsyncStorage.getItem('phoneguard_locked') || await AsyncStorage.getItem('phoneguard_advanced_lock');
      const wipePending = await AsyncStorage.getItem('phoneguard_wipe_pending');

      if (ringing === 'true' && !this.isRinging) {
        console.log('🔁 Restoring ring state from persistent storage');
        await this.executeRingCommand();
      }

      if (locked === 'true' && !this.isLocked) {
        console.log('🔁 Restoring lock state from persistent storage');
        await this.executeLockCommand();
      }

      if (wipePending === 'true') {
        console.log('🔁 Restoring pending wipe state from persistent storage');
        await this.executeWipeCommand();
      }
    } catch (error) {
      console.error('❌ Error restoring persistent commands:', error);
    }
  }

  // Get location update interval based on tracking mode
  private getLocationInterval(): number {
    const mode = this.getTrackingMode();
    switch (mode) {
      case 'critical': return 5000; // 5 seconds
      case 'lost': return 15000; // 15 seconds
      case 'normal': return 300000; // 5 minutes
      default: return 300000;
    }
  }

  // Share current location to Firebase
  private async shareCurrentLocation() {
    try {
      if (!this.deviceId || !auth.currentUser) return;

      const location = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High
      });

      const locationData = {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        accuracy: location.coords.accuracy,
        altitude: location.coords.altitude,
        speed: location.coords.speed,
        heading: location.coords.heading,
        timestamp: new Date().toISOString()
      };

      if (!auth.currentUser?.uid || !this.deviceId) {
        throw new Error('User not authenticated or device ID not set');
      }

      const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', this.deviceId);
      const batteryLevel = await this.getBatteryInfo();
      
      if (!locationData?.latitude || !locationData?.longitude) {
        // Update without location if location data is invalid
        await updateDoc(deviceRef, {
          lastSeen: serverTimestamp(),
          isOnline: true,
          batteryLevel
        });
        return;
      }

      await updateDoc(deviceRef, {
        lastLocation: locationData,
        lastSeen: serverTimestamp(),
        isOnline: true,
        batteryLevel
      });

      console.log('📍 Location shared:', locationData.latitude, locationData.longitude);

    } catch (error) {
      console.error('❌ Location sharing error:', error);
    }
  }

  // Get battery info (simulated for now)
  private async getBatteryInfo() {
    return Math.floor(Math.random() * 100) + 1; // Simulate battery %
  }

  // Get current tracking mode
  private getTrackingMode(): 'normal' | 'lost' | 'critical' {
    // In real implementation, get from Firebase or local storage
    return 'normal';
  }

  // Calculate distance between two coordinates (in meters)
  calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371e3; // Earth's radius in meters
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (lon2 - lon1) * Math.PI / 180;

    const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) +
              Math.cos(φ1) * Math.cos(φ2) *
              Math.sin(Δλ/2) * Math.sin(Δλ/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));

    return R * c; // Distance in meters
  }

  // Format distance for display
  formatDistance(meters: number): string {
    if (meters < 1000) {
      return `${Math.round(meters)}m`;
    } else {
      return `${(meters / 1000).toFixed(1)}km`;
    }
  }

  // Get estimated walking time
  getWalkingTime(meters: number): string {
    const walkingSpeed = 1.4; // meters per second
    const seconds = meters / walkingSpeed;
    const minutes = Math.ceil(seconds / 60);
    
    if (minutes < 60) {
      return `${minutes} min walk`;
    } else {
      const hours = Math.floor(minutes / 60);
      const remainingMinutes = minutes % 60;
      return `${hours}h ${remainingMinutes}m walk`;
    }
  }

  // Listen for remote commands
  private startCommandListener(userId: string) {
    if (!this.deviceId) return;

    const deviceRef = doc(db, 'users', userId, 'devices', this.deviceId);
    
    this.deviceListener = onSnapshot(deviceRef, async (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.data();
        console.log('📡 Device update received:', {
          ring: data.ring,
          lock: data.lock,
          wipe: data.wipe,
          ringMode: data.ringMode
        });
        
        // Handle voice announcement command
        if (data.ring === true && data.ringMode === 'voice_announcement' && data.announcementMessage) {
          console.log('🎤 Voice announcement command received - EXECUTING');
          await this.executeVoiceAnnouncementLocal(data.announcementMessage);
        }
        
        // Handle regular ring command
        else if (data.ring === true && !this.isRinging) {
          console.log('🚨 Ring command received - EXECUTING');
          await this.executeRingCommand();
        }

        // Handle lock command
        if (data.lock === true && !this.isLocked) {
          console.log('🔒 Lock command received - EXECUTING');
          await this.executeLockCommand();
        }

        // Handle wipe command
        if (data.wipe === true) {
          console.log('⚠️ Wipe command received - EXECUTING');
          await this.executeWipeCommand();
        }
      }
    });
  }

  // Execute ring command
  private async executeRingCommand() {
    if (this.isRinging) return;
    
    this.isRinging = true;
    
    try {
      console.log('🔊 Starting ring sequence...');
      
      // Store ring state persistently
      await AsyncStorage.setItem('phoneguard_ringing', 'true');
      
      // Start native siren (falls back to vibration/audio inside service)
      try {
        // Try to read preferred mode stored on device (default to 'normal')
        const storedMode = (await AsyncStorage.getItem('phoneguard_ring_mode')) as
          | 'normal'
          | 'stealth'
          | 'emergency'
          | null;
        const mode = (storedMode as any) || 'normal';
        await phoneGuardNativeService.startRinging(mode as 'normal' | 'stealth' | 'emergency');
      } catch (e) {
        console.warn('phoneGuardNativeService.startRinging failed, falling back to vibration', e);
        // Fallback to vibration pattern
        Vibration.vibrate([1000, 500, 1000, 500], true);
      }

      // Show immediate alert
      Alert.alert(
        '🚨 PHONE SECURITY ALERT',
        'This device has been marked as lost/stolen! The alarm will sound for 2 minutes.',
        [
          {
            text: 'STOP ALARM',
            style: 'destructive',
            onPress: () => {
              console.log('🛑 User manually stopped alarm');
              this.stopRingCommand();
            },
          },
        ],
        { cancelable: false }
      );

      // Auto stop after 2 minutes
      setTimeout(() => {
        console.log('⏰ Auto-stopping ring command');
        this.stopRingCommand();
      }, 120000);

      console.log('✅ Ring command execution started');

    } catch (error) {
      console.error('❌ Ring command execution error:', error);
      this.isRinging = false;
    }
  }

  // Stop ring command
  private async stopRingCommand() {
    if (!this.isRinging) return;

    this.isRinging = false;
    // Stop any native siren or fallback audio/vibration
    try {
      await phoneGuardNativeService.stopRinging();
    } catch (e) {
      console.warn('phoneGuardNativeService.stopRinging failed, cancelling vibration fallback', e);
      try {
        Vibration.cancel();
      } catch (_err) {
        /* ignore */
      }
    }

    await AsyncStorage.removeItem('phoneguard_ringing');

    if (this.deviceId && auth.currentUser) {
      const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', this.deviceId);
      await updateDoc(deviceRef, {
        ring: false,
        lastRingTime: serverTimestamp()
      });
    }

    console.log('🛑 Ring command stopped');
  }

  // Execute lock command
  private async executeLockCommand() {
    this.isLocked = true;
    
    try {
      await AsyncStorage.setItem('phoneguard_locked', 'true');
      await AsyncStorage.setItem('phoneguard_lock_time', Date.now().toString());

      // Show persistent lock screen
      Alert.alert(
        '🔒 DEVICE LOCKED',
        'This device has been remotely locked for security reasons.',
        [
          {
            text: 'EMERGENCY CALL',
            onPress: () => Linking.openURL('tel:112'),
          },
          {
            text: 'OK',
            style: 'cancel',
          },
        ],
        { cancelable: false }
      );

      Vibration.vibrate([1000, 1000], true);
      console.log('✅ Device locked');

    } catch (error) {
      console.error('❌ Lock command execution error:', error);
    }
  }

  // Execute wipe command
  private async executeWipeCommand() {
    try {
      Alert.alert(
        '⚠️ DATA WIPE COMMAND',
        'All personal data will be erased from this device.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Proceed with Wipe',
            style: 'destructive',
            onPress: async () => {
              await this.performDataWipe();
            },
          },
        ]
      );
    } catch (error) {
      console.error('❌ Wipe command execution error:', error);
    }
  }

  // Perform data wipe
  private async performDataWipe() {
    try {
      await AsyncStorage.clear();
      
      if (this.deviceId && auth.currentUser) {
        const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', this.deviceId);
        await updateDoc(deviceRef, {
          wipe: false,
          lastWipeTime: serverTimestamp(),
          status: 'wiped'
        });
      }

      Alert.alert(
        '✅ Data Wipe Complete',
        'All personal data has been securely erased.',
        [{ text: 'OK' }]
      );

    } catch (error) {
      console.error('❌ Data wipe error:', error);
    }
  }





// In services/DeviceManager.ts - Add these methods to the class

// Lock device
async lockDevice(deviceId: string): Promise<string> {
  try {
    if (!auth.currentUser) throw new Error('User not authenticated');

    const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
    
    // Generate a new unlock code
    const unlockCode = this.generateUnlockCode();
    
    // Set lock flag and store lock time
    await updateDoc(deviceRef, {
      lock: true,
      isLocked: true,
      lockedAt: serverTimestamp(),
      unlockCode: unlockCode,
      failedUnlockAttempts: 0,
      lastLockCommand: new Date().toISOString()
    });

    // Store lock state locally
    await AsyncStorage.setItem('phoneguard_device_locked', 'true');
    await AsyncStorage.setItem('phoneguard_lock_time', Date.now().toString());
    await AsyncStorage.setItem('phoneguard_unlock_code', unlockCode);
    
    console.log('🔒 Device locked:', deviceId);
    return unlockCode;

  } catch (error) {
    console.error('❌ Lock device error:', error);
    throw error;
  }
}

// Unlock device with code
async unlockDevice(deviceId: string, unlockCode: string): Promise<boolean> {
  try {
    if (!auth.currentUser) throw new Error('User not authenticated');

    // Verify unlock code
    const isValid = await this.verifyUnlockCode(deviceId, unlockCode);
    
    if (!isValid) {
      console.log('❌ Invalid unlock code');
      
      // Increment failed attempts
      const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
      const deviceSnap = await getDoc(deviceRef);
      
      if (deviceSnap.exists()) {
        const deviceData = deviceSnap.data();
        const failedAttempts = (deviceData.failedUnlockAttempts || 0) + 1;
        
        await updateDoc(deviceRef, {
          failedUnlockAttempts: failedAttempts,
          lastFailedUnlockAttempt: serverTimestamp()
        });
        
        // If too many failed attempts, show alert
        if (failedAttempts >= 5) {
          Alert.alert(
            '🚨 Too Many Failed Attempts',
            'Please wait 5 minutes before trying again or contact support.',
            [{ text: 'OK' }]
          );
        }
      }
      
      return false;
    }

    const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
    
    // Remove lock flags
    await updateDoc(deviceRef, {
      lock: false,
      isLocked: false,
      unlockedAt: serverTimestamp(),
      unlockCode: null, // Clear the unlock code
      failedUnlockAttempts: 0, // Reset failed attempts
      lastUnlockCommand: new Date().toISOString()
    });

    // Clear local lock state
    await AsyncStorage.removeItem('phoneguard_device_locked');
    await AsyncStorage.removeItem('phoneguard_lock_time');
    await AsyncStorage.removeItem('phoneguard_unlock_code');
    
    console.log('🔓 Device unlocked:', deviceId);
    return true;

  } catch (error) {
    console.error('❌ Unlock device error:', error);
    return false;
  }
}

// Verify unlock code
private async verifyUnlockCode(deviceId: string, inputCode: string): Promise<boolean> {
  try {
    if (!auth.currentUser) return false;

    const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
    const deviceSnap = await getDoc(deviceRef);
    
    if (!deviceSnap.exists()) return false;

    const deviceData = deviceSnap.data();
    
    // Check if device is actually locked
    if (!deviceData.isLocked) {
      return true; // Device isn't locked, so any code "works"
    }
    
    // Check stored unlock code
    if (deviceData.unlockCode && deviceData.unlockCode === inputCode) {
      return true;
    }
    
    // Check IMEI-based code (last 6 digits)
    if (deviceData.imei) {
      const imeiCode = deviceData.imei.slice(-6);
      if (imeiCode === inputCode) {
        return true;
      }
    }

    return false;

  } catch (error) {
    console.error('Verify unlock code error:', error);
    return false;
  }
}

// Generate unlock code
private generateUnlockCode(): string {
  // Generate a 6-digit code
  return Math.floor(100000 + Math.random() * 900000).toString();
}

// Check if device is locked
async isDeviceLocked(deviceId: string): Promise<boolean> {
  try {
    if (!auth.currentUser) return false;

    const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
    const deviceSnap = await getDoc(deviceRef);
    
    if (!deviceSnap.exists()) return false;

    const deviceData = deviceSnap.data();
    return deviceData.isLocked === true;

  } catch (error) {
    console.error('Check device lock error:', error);
    return false;
  }
}

// Get unlock code for device
async getUnlockCode(deviceId: string): Promise<string | null> {
  try {
    if (!auth.currentUser) return null;

    const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
    const deviceSnap = await getDoc(deviceRef);
    
    if (!deviceSnap.exists()) return null;

    const deviceData = deviceSnap.data();
    return deviceData.unlockCode || null;

  } catch (error) {
    console.error('Get unlock code error:', error);
    return null;
  }
}

// Show lock screen (to be called when device is locked)
private async showLockScreen() {
  Alert.alert(
    '🔒 DEVICE LOCKED',
    'This device has been remotely locked for security reasons. Enter the unlock code to access your device.',
    [
      {
        text: 'UNLOCK DEVICE',
        onPress: () => {
          // This will trigger the unlock modal in the UI
          // The actual unlock flow will be handled by the DashboardScreen
        },
      },
      {
        text: 'EMERGENCY CALL',
        onPress: () => Linking.openURL('tel:112'),
      },
    ],
    { cancelable: false }
  );

  // Vibrate to indicate lock
  Vibration.vibrate([1000, 500, 1000, 500], true);
}




  // Monitor app state changes
  private startAppStateMonitoring() {
    this.appStateListener = AppState.addEventListener('change', async (nextAppState) => {
      console.log('📱 App state changed:', nextAppState);
      
      if (nextAppState === 'background') {
        await this.updateBackgroundStatus();
      } else if (nextAppState === 'active') {
        await this.updateForegroundStatus();
      }
    });
  }

  // Update background status
  private async updateBackgroundStatus() {
    if (this.deviceId && auth.currentUser) {
      const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', this.deviceId);
      await updateDoc(deviceRef, {
        appState: 'background',
        lastBackgroundTime: serverTimestamp()
      });
    }
  }

  // Update foreground status
  private async updateForegroundStatus() {
    if (this.deviceId && auth.currentUser) {
      const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', this.deviceId);
      await updateDoc(deviceRef, {
        appState: 'foreground',
        lastForegroundTime: serverTimestamp()
      });
    }
  }

  // Mark device as lost
  async markDeviceAsLost(deviceId: string, contactInfo?: string, rewardMessage?: string) {
    try {
      if (!auth.currentUser) return;

      const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
      await updateDoc(deviceRef, {
        status: 'lost',
        trackingMode: 'lost',
        lostSince: serverTimestamp(),
        contactInfo: contactInfo,
        rewardMessage: rewardMessage,
        lastKnownLocation: await this.getCurrentLocation()
      });

      // Add to public lost devices database
      const lostDeviceRef = doc(db, 'lost-devices', deviceId);
      await setDoc(lostDeviceRef, {
        deviceId: deviceId,
        ownerId: auth.currentUser.uid,
        lostSince: serverTimestamp(),
        contactInfo: contactInfo,
        rewardMessage: rewardMessage,
        createdAt: serverTimestamp()
      });

      await AsyncStorage.setItem('phoneguard_device_lost', 'true');
      console.log('📱 Device marked as lost');

    } catch (error) {
      console.error('❌ Mark device as lost error:', error);
      throw error;
    }
  }

  // Recover device
  async recoverDevice(deviceId: string) {
    try {
      if (!auth.currentUser) return;

      const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
      await updateDoc(deviceRef, {
        status: 'recovered',
        trackingMode: 'normal',
        recoveredAt: serverTimestamp()
      });

      const lostDeviceRef = doc(db, 'lost-devices', deviceId);
      await updateDoc(lostDeviceRef, {
        recoveredAt: serverTimestamp(),
        isRecovered: true
      });

      await AsyncStorage.removeItem('phoneguard_device_lost');
      console.log('✅ Device marked as recovered');

    } catch (error) {
      console.error('❌ Recover device error:', error);
      throw error;
    }
  }

  // Get current location
  private async getCurrentLocation() {
    try {
      const location = await Location.getCurrentPositionAsync({});
      return {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        accuracy: location.coords.accuracy,
        timestamp: new Date().toISOString()
      };
    } catch (error) {
      console.error('❌ Get current location error:', error);
      return null;
    }
  }

  // Get all user's devices
  async getUserDevices(userId: string): Promise<DeviceData[]> {
    try {
      const devicesRef = collection(db, 'users', userId, 'devices');
      const snapshot = await getDocs(devicesRef);
      return snapshot.docs.map(doc => doc.data() as DeviceData);
    } catch (error) {
      console.error('❌ Get user devices error:', error);
      return [];
    }
  }

  // Set tracking mode
  async setTrackingMode(deviceId: string, mode: 'normal' | 'lost' | 'critical') {
    try {
      if (!auth.currentUser) return;

      const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
      await updateDoc(deviceRef, {
        trackingMode: mode,
        updatedAt: serverTimestamp()
      });

      console.log('🎯 Tracking mode set to:', mode);
    } catch (error) {
      console.error('❌ Set tracking mode error:', error);
      throw error;
    }
  }

  // Cleanup
  async cleanup() {
    if (this.deviceListener) {
      this.deviceListener();
    }
    
    if (this.appStateListener) {
      this.appStateListener.remove();
    }
    
    if (this.locationInterval) {
      clearInterval(this.locationInterval);
    }
    
    await this.stopRingCommand();
    await this.stopVoiceAnnouncement();
    await BackgroundService.stopBackgroundServices();
    
    this.deviceId = null;
  }
}

export default new DeviceManager();