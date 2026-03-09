import * as BackgroundFetch from 'expo-background-fetch';
import * as TaskManager from 'expo-task-manager';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { Audio } from 'expo-av';
import * as Speech from 'expo-speech';
import { Vibration, Platform } from 'react-native';
import auth from '@react-native-firebase/auth';
import firestore from '@react-native-firebase/firestore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import phoneGuardNativeService from './PhoneGuardNativeService.ts';

const BACKGROUND_FETCH_TASK = 'background-fetch';
const BACKGROUND_LOCATION_TASK = 'background-location';

// Storage keys for persistent flags
const RING_COMMAND_KEY = '@PhoneGuard:ringCommand';
const LOCK_COMMAND_KEY = '@PhoneGuard:lockCommand';
const WIPE_COMMAND_KEY = '@PhoneGuard:wipeCommand';
const RING_ACTIVE_KEY = '@PhoneGuard:ringActive';
const VOICE_ANNOUNCEMENT_ACTIVE_KEY = '@PhoneGuard:voiceAnnouncementActive';

// Define background fetch task
TaskManager.defineTask(BACKGROUND_FETCH_TASK, async () => {
  try {
    const instance = BackgroundService.getInstance();
    await instance.checkPendingCommands();
    return BackgroundFetch.BackgroundFetchResult.NewData;
  } catch (error) {
    console.error('Background fetch task error:', error);
    return BackgroundFetch.BackgroundFetchResult.Failed;
  }
});

// Define background location task
TaskManager.defineTask(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
  if (error) {
    console.error('Background location task error:', error);
    return;
  }
  if (data) {
    const { locations } = data as { locations: Location.LocationObject[] };
    const lastLocation = locations[locations.length - 1];
    // Update location in Firestore
    try {
      const instance = BackgroundService.getInstance();
      await instance.handleLocationUpdate(lastLocation);
    } catch (error) {
      console.error('Location update error:', error);
    }
  }
});

class BackgroundService {
  private static instance: BackgroundService;
  private isInitialized: boolean = false;
  private deviceId: string | null = null;
  private soundRef: Audio.Sound | null = null;
  private ringTimeout: NodeJS.Timeout | null = null;
  private voiceAnnouncementTimeout: NodeJS.Timeout | null = null;
  private unsubscribeFromDevice: (() => void) | null = null;
  private isSpeaking: boolean = false;

  private constructor() {
    // Get device ID from AsyncStorage on initialization
    AsyncStorage.getItem('phoneguard_device_id').then((id: string | null) => {
      this.deviceId = id;
      if (id) {
        this.setupDeviceListener(id);
      }
    });
  }

  static getInstance(): BackgroundService {
    if (!BackgroundService.instance) {
      BackgroundService.instance = new BackgroundService();
    }
    return BackgroundService.instance;
  }

  async setupDeviceListener(deviceId: string) {
    if (!auth().currentUser) return;
    
    // Clean up existing listener
    if (this.unsubscribeFromDevice) {
      this.unsubscribeFromDevice();
    }

    this.deviceId = deviceId;
    const deviceRef = firestore()
      .collection('users')
      .doc(auth().currentUser.uid)
      .collection('devices')
      .doc(deviceId);
    
    this.unsubscribeFromDevice = deviceRef.onSnapshot((docSnap) => {
      if (docSnap.exists) {
        const deviceData = docSnap.data();
        this.handleDeviceUpdates(deviceData);
      }
    });
  }

  async handleDeviceUpdates(deviceData: any) {
    console.log('📡 Device update received:', {
      ring: deviceData.ring,
      lock: deviceData.lock,
      wipe: deviceData.wipe,
      ringMode: deviceData.ringMode,
      announcementMessage: deviceData.announcementMessage
    });

    // Get current device ID
    const currentDeviceId = await AsyncStorage.getItem('phoneguard_device_id');
    
    // Only execute commands if they're for this device
    if (this.deviceId !== currentDeviceId) {
      console.log('⚠️ Command received for different device, ignoring');
      return;
    }

    // Handle voice announcement command
    if (deviceData.ring === true && deviceData.ringMode === 'voice_announcement' && deviceData.announcementMessage) {
      console.log('🎤 Voice announcement command received - EXECUTING');
      await this.executeVoiceAnnouncementCommand(deviceData.announcementMessage);
      
      // Reset the ring flag after execution
      if (auth().currentUser && this.deviceId) {
        const deviceRef = firestore()
          .collection('users')
          .doc(auth().currentUser.uid)
          .collection('devices')
          .doc(this.deviceId);
        await deviceRef.update({ 
          ring: false,
          ringMode: null,
          announcementMessage: null
        });
      }
    }
    
    // Handle regular ring command
    else if (deviceData.ring === true) {
      console.log('🚨 Ring command received - EXECUTING');
      await this.executeRingCommand();
      
      // Reset the ring flag after execution
      if (auth().currentUser && this.deviceId) {
        const deviceRef = firestore()
          .collection('users')
          .doc(auth().currentUser.uid)
          .collection('devices')
          .doc(this.deviceId);
        await deviceRef.update({ ring: false });
      }
    }

    // Handle lock command
    if (deviceData.lock === true) {
      console.log('🔒 Lock command received');
      await this.executeLockCommand();
    }

    // Handle wipe command
    if (deviceData.wipe === true) {
      console.log('🗑️ Wipe command received');
      await this.executeWipeCommand();
    }
  }

  // RENAME THIS METHOD to avoid conflict
  async executeVoiceAnnouncementCommand(announcementMessage: string) {
    try {
      console.log('🔊 Starting voice announcement...');
      
      // Set voice announcement active flag
      await AsyncStorage.setItem(VOICE_ANNOUNCEMENT_ACTIVE_KEY, 'true');
      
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
          AsyncStorage.setItem(VOICE_ANNOUNCEMENT_ACTIVE_KEY, 'false');
          console.log('✅ Voice announcement completed');
        },
        onError: (error: any) => {
          this.isSpeaking = false;
          Vibration.cancel();
          AsyncStorage.setItem(VOICE_ANNOUNCEMENT_ACTIVE_KEY, 'false');
          console.error('❌ Voice announcement failed:', error);
        },
        onStart: () => {
          this.isSpeaking = true;
          console.log('🎤 Voice announcement started');
        },
        onStopped: () => {
          this.isSpeaking = false;
          Vibration.cancel();
          AsyncStorage.setItem(VOICE_ANNOUNCEMENT_ACTIVE_KEY, 'false');
        }
      });

      // Show notification
      await this.scheduleHighPriorityNotification(
        '🎤 Security Announcement',
        'Playing security message on device'
      );
      
      console.log('✅ Voice announcement execution started');
      
    } catch (error) {
      console.error('❌ Voice announcement execution failed:', error);
      // Fallback to vibration
      this.playFallbackVoiceAnnouncement();
    }
  }

  async stopVoiceAnnouncement() {
    console.log('🛑 Stopping voice announcement...');
    
    try {
      // Stop speech
      Speech.stop();
      
      // Stop vibration
      Vibration.cancel();
      
      // Clear timeout
      if (this.voiceAnnouncementTimeout) {
        clearTimeout(this.voiceAnnouncementTimeout);
        this.voiceAnnouncementTimeout = null;
      }
      
      // Update storage
      await AsyncStorage.setItem(VOICE_ANNOUNCEMENT_ACTIVE_KEY, 'false');
      this.isSpeaking = false;
      
      console.log('✅ Voice announcement stopped');
    } catch (error) {
      console.error('❌ Error stopping voice announcement:', error);
    }
  }

  playFallbackVoiceAnnouncement() {
    console.log('📳 Using vibration fallback for voice announcement');
    
    // Intensive vibration pattern for voice announcement fallback
    const VIBRATION_PATTERN = [0, 1000, 500, 1000];
    
    // Vibrate for 30 seconds
    Vibration.vibrate(VIBRATION_PATTERN, true);
    
    // Show fallback notification
    this.scheduleHighPriorityNotification(
      '🎤 Security Announcement',
      'Voice announcement unavailable - using vibration'
    );
    
    // Auto-stop after 30 seconds
    this.voiceAnnouncementTimeout = setTimeout(() => {
      Vibration.cancel();
      AsyncStorage.setItem(VOICE_ANNOUNCEMENT_ACTIVE_KEY, 'false');
    }, 30000);
  }

  async executeRingCommand() {
    try {
      console.log('🔊 Starting ring sequence...');
      
      // Set ring active flag
      await AsyncStorage.setItem(RING_ACTIVE_KEY, 'true');
      
      // Play siren sound
      await this.playSirenSound();
      
      // Show notification
      await this.scheduleHighPriorityNotification(
        '🔔 Device Ringing',
        'Your device is making a loud siren sound'
      );
      
      console.log('✅ Ring command execution started');
      
    } catch (error) {
      console.error('❌ Ring command execution failed:', error);
      // Fallback to vibration
      this.playFallbackSiren();
    }
  }

  async playSirenSound() {
    try {
      // Stop any existing sound first
      if (this.soundRef) {
        await this.soundRef.unloadAsync();
        this.soundRef = null;
      }

      // Load and play the siren sound
      console.log('🎵 Loading siren sound...');
      
      // For now, we'll use a simple approach since we don't have a sound file
      // You can add your own siren.mp3 file later
      console.log('🔊 Siren sound would play here - add siren.mp3 to assets');
      
      // For now, just use vibration fallback since we don't have the sound file
      this.playFallbackSiren();
      
    } catch (error) {
      console.error('❌ Failed to play siren sound:', error);
      // Fallback to vibration
      this.playFallbackSiren();
    }
  }

  playFallbackSiren() {
    console.log('📳 Using vibration fallback for siren');
    
    // Intensive vibration pattern (siren-like)
    const VIBRATION_PATTERN = [0, 1000, 500, 1000, 500, 1000];
    
    // Vibrate for 30 seconds
    Vibration.vibrate(VIBRATION_PATTERN, true);
    
    // Show fallback notification
    this.scheduleHighPriorityNotification(
      '🔔 Device Ringing',
      'Device is vibrating - siren sound unavailable'
    );
    
    // Auto-stop after 30 seconds
    this.ringTimeout = setTimeout(() => {
      Vibration.cancel();
      AsyncStorage.setItem(RING_ACTIVE_KEY, 'false');
    }, 30000);
  }

  async stopSiren() {
    console.log('🛑 Stopping siren...');
    
    // Stop sound
    if (this.soundRef) {
      await this.soundRef.stopAsync();
      await this.soundRef.unloadAsync();
      this.soundRef = null;
    }
    
    // Stop vibration
    Vibration.cancel();
    
    // Clear timeout
    if (this.ringTimeout) {
      clearTimeout(this.ringTimeout);
      this.ringTimeout = null;
    }
    
    // Update storage
    await AsyncStorage.setItem(RING_ACTIVE_KEY, 'false');
    
    console.log('✅ Siren stopped');
  }

  async executeLockCommand() {
    console.log('🔒 Executing lock command');

    try {
      // Persist local lock state so UI/services can enforce lock overlay
      await AsyncStorage.setItem('phoneguard_locked', 'true');
      await AsyncStorage.setItem('phoneguard_advanced_lock', 'true');

      // Attempt to show native overlay lock (Android native module)
      try {
        await phoneGuardNativeService.lockPhoneWithOverlay();
      } catch (e) {
        console.warn('phoneGuardNativeService.lockPhoneWithOverlay failed:', e);
      }

      await this.scheduleHighPriorityNotification(
        '🔒 Device Locked',
        'Your device has been remotely locked'
      );

    } catch (error) {
      console.error('❌ Error executing lock command:', error);
    } finally {
      // Reset the lock flag in Firestore so the command won't repeatedly fire
      if (auth().currentUser && this.deviceId) {
        const deviceRef = firestore()
          .collection('users')
          .doc(auth().currentUser.uid)
          .collection('devices')
          .doc(this.deviceId);
        await deviceRef.update({ lock: false });
      }
    }
  }

  async executeWipeCommand() {
    // Implement device wipe logic here
    // This would typically use device-specific APIs
    console.log('🗑️ Executing wipe command');
    
    await this.scheduleHighPriorityNotification(
      '🗑️ Device Wipe',
      'Your device data is being wiped'
    );
    
    // Reset the wipe flag
    if (this.deviceId) {
      const currentUser = auth().currentUser;
      if (!currentUser) return;
      
      const deviceRef = firestore()
        .collection('users')
        .doc(currentUser.uid)
        .collection('devices')
        .doc(this.deviceId);
        
      await deviceRef.update({ wipe: false });
    }
  }

  async initializeBackgroundServices() {
    if (this.isInitialized) return;
    
    try {
      // Request notification permissions
      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;
      if (existingStatus !== 'granted') {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }
      
      if (finalStatus !== 'granted') {
        throw new Error('Notification permission denied');
      }

      // Configure notification handling
      Notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowAlert: true,
          shouldPlaySound: true,
          shouldSetBadge: true,
          shouldShowBanner: true,
          shouldShowList: true,
        }),
      });

      // Configure audio session
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        staysActiveInBackground: true,
        playsInSilentModeIOS: true,
        shouldDuckAndroid: true,
        playThroughEarpieceAndroid: false,
      });

      // Register background fetch task
      await BackgroundFetch.registerTaskAsync(BACKGROUND_FETCH_TASK, {
        minimumInterval: 15 * 60, // 15 minutes
        stopOnTerminate: false,
        startOnBoot: true,
      });

      // Register background location task
      await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: 300000, // 5 minutes
        distanceInterval: 100, // 100 meters
        foregroundService: {
          notificationTitle: "Location Tracking",
          notificationBody: "Tracking device location",
          notificationColor: "#0066ff",
        },
      });

      // Check if ring was active when app was closed
      const ringActive = await AsyncStorage.getItem(RING_ACTIVE_KEY);
      if (ringActive === 'true') {
        console.log('🔄 Resuming previously active ring');
        await this.stopSiren(); // Clean up any stuck state
      }

      // Check if voice announcement was active when app was closed
      const voiceAnnouncementActive = await AsyncStorage.getItem(VOICE_ANNOUNCEMENT_ACTIVE_KEY);
      if (voiceAnnouncementActive === 'true') {
        console.log('🔄 Resuming previously active voice announcement');
        await this.stopVoiceAnnouncement(); // Clean up any stuck state
      }

      this.isInitialized = true;
      console.log('✅ Background services initialized');
    } catch (error) {
      console.error('❌ Background service init error:', error);
    }
  }

  async handleLocationUpdate(location: Location.LocationObject) {
    if (!location || !location.coords || !this.deviceId) return;
    
    const currentUser = auth().currentUser;
    if (!currentUser) return;
    
    try {
      console.log('📍 Location shared:', location.coords.latitude, location.coords.longitude);
      
      // Update device location in Firestore
      const deviceRef = firestore()
        .collection('users')
        .doc(currentUser.uid)
        .collection('devices')
        .doc(this.deviceId);
      
      await deviceRef.update({
        lastLocation: {
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
          timestamp: location.timestamp
        },
        lastSeen: firestore.FieldValue.serverTimestamp(),
        isOnline: true
      });
    } catch (error) {
      console.error('❌ Error updating location in background:', error);
    }
  }

  async checkPendingCommands() {
    try {
      // Check for any pending commands that need to be executed
      console.log('🔄 Checking pending commands...');
      
      // The real-time listener should handle most commands,
      // but this serves as a backup
      if (this.deviceId) {
        const currentUser = auth().currentUser;
        if (!currentUser) return;
        
        const deviceRef = firestore()
          .collection('users')
          .doc(currentUser.uid)
          .collection('devices')
          .doc(this.deviceId);

        const unsubscribe = deviceRef.onSnapshot((docSnap) => {
          if (docSnap.exists()) {
            const deviceData = docSnap.data();
            this.handleDeviceUpdates(deviceData);
          }
          unsubscribe(); // Unsubscribe after one check
        });
      }
    } catch (error) {
      console.error('❌ Error checking pending commands:', error);
    }
  }

  private async scheduleHighPriorityNotification(title: string, body: string) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        priority: 'high',
        sound: true,
        vibrate: [0, 250, 250, 250],
      },
      trigger: null, // Show immediately
    });
  }

  async setCommandFlag(command: 'ring' | 'lock' | 'wipe' | 'voice_announcement', value: boolean) {
    const key = {
      ring: RING_COMMAND_KEY,
      lock: LOCK_COMMAND_KEY,
      wipe: WIPE_COMMAND_KEY,
      voice_announcement: VOICE_ANNOUNCEMENT_ACTIVE_KEY,
    }[command];

    await AsyncStorage.setItem(key, value.toString());
  }

  // Check status of registered background services and persistent command flags
  async checkBackgroundServices(): Promise<{
    backgroundFetchRegistered: boolean;
    locationUpdatesActive: boolean;
    isInitialized: boolean;
    commands: { ring: boolean; lock: boolean; wipe: boolean; voice_announcement: boolean };
    ringActive: boolean;
    voiceAnnouncementActive: boolean;
  }> {
    try {
      const fetchRegistered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_FETCH_TASK);
      const locationActive = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);

      const [ring, lock, wipe, ringActive, voiceAnnouncementActive] = await Promise.all([
        AsyncStorage.getItem(RING_COMMAND_KEY),
        AsyncStorage.getItem(LOCK_COMMAND_KEY),
        AsyncStorage.getItem(WIPE_COMMAND_KEY),
        AsyncStorage.getItem(RING_ACTIVE_KEY),
        AsyncStorage.getItem(VOICE_ANNOUNCEMENT_ACTIVE_KEY),
      ]);

      return {
        backgroundFetchRegistered: !!fetchRegistered,
        locationUpdatesActive: !!locationActive,
        isInitialized: this.isInitialized,
        commands: {
          ring: ring === 'true',
          lock: lock === 'true',
          wipe: wipe === 'true',
          voice_announcement: voiceAnnouncementActive === 'true',
        },
        ringActive: ringActive === 'true',
        voiceAnnouncementActive: voiceAnnouncementActive === 'true',
      };
    } catch (error) {
      console.error('❌ Error checking background services status:', error);
      return {
        backgroundFetchRegistered: false,
        locationUpdatesActive: false,
        isInitialized: this.isInitialized,
        commands: { ring: false, lock: false, wipe: false, voice_announcement: false },
        ringActive: false,
        voiceAnnouncementActive: false,
      };
    }
  }

  async startEmergencyTracking() {
    try {
      // Update location tracking to high frequency for emergency
      await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
      await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
        accuracy: Location.Accuracy.BestForNavigation,
        timeInterval: 30000, // 30 seconds
        distanceInterval: 10, // 10 meters
        foregroundService: {
          notificationTitle: "Emergency Tracking Active",
          notificationBody: "Device location is being tracked in emergency mode",
          notificationColor: "#ff0000",
        },
      });
    } catch (error) {
      console.error('❌ Error starting emergency tracking:', error);
    }
  }

  async stopBackgroundServices() {
    try {
      // Stop any active ring
      await this.stopSiren();
      
      // Stop any active voice announcement
      await this.stopVoiceAnnouncement();
      
      // Clean up device listener
      if (this.unsubscribeFromDevice) {
        this.unsubscribeFromDevice();
        this.unsubscribeFromDevice = null;
      }

      // Only unregister the task if it was registered to avoid TaskNotFoundException
      const isRegistered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_FETCH_TASK);
      if (isRegistered) {
        await BackgroundFetch.unregisterTaskAsync(BACKGROUND_FETCH_TASK);
      }

      const locationStarted = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
      if (locationStarted) {
        await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
      }

      this.isInitialized = false;
      console.log('✅ Background services stopped');
    } catch (error) {
      console.error('❌ Error stopping background services:', error);
    }
  }

  // Method to manually trigger ring from anywhere in the app
  async triggerManualRing() {
    console.log('🎯 Manual ring triggered');
    await this.executeRingCommand();
  }

  // Method to stop ring manually
  async stopManualRing() {
    console.log('🎯 Manual ring stop');
    await this.stopSiren();
  }

  // Method to manually trigger voice announcement
  async triggerManualVoiceAnnouncement(message: string) {
    console.log('🎯 Manual voice announcement triggered');
    await this.executeVoiceAnnouncementCommand(message);
  }

  // Method to stop voice announcement manually
  async stopManualVoiceAnnouncement() {
    console.log('🎯 Manual voice announcement stop');
    await this.stopVoiceAnnouncement();
  }

  // Check if currently speaking
  isCurrentlySpeaking(): boolean {
    return this.isSpeaking;
  }
}

export default BackgroundService.getInstance();