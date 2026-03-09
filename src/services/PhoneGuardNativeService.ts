import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform, NativeModules, AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Audio } from 'expo-av';

// Type definition for native siren module
interface SirenModule {
  startSiren(mode: 'normal' | 'stealth' | 'emergency'): Promise<boolean>;
  stopSiren(): Promise<boolean>;
}

// Configure notifications for background operation
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true
  }),
});

export const phoneGuardNativeService = {
  sound: null as Audio.Sound | null,
  overlayTimeout: null as NodeJS.Timeout | null,

  // Show device lock overlay
  async lockPhoneWithOverlay(): Promise<void> {
    if (Platform.OS === 'android') {
      await NativeModules.OverlayModule.showLockScreen();
    }
    // For iOS we'll need to implement a different locking mechanism
  },

  // Dismiss the overlay
  async dismissOverlay(): Promise<void> {
    if (Platform.OS === 'android') {
      await NativeModules.OverlayModule.dismissLockScreen();
    }
  },

  // Enforce timeout for incorrect unlock attempts
  async enforceTimeout(seconds: number): Promise<void> {
    if (this.overlayTimeout) {
      clearTimeout(this.overlayTimeout);
    }
    
    // Keep track of timeout end time
    const endTime = Date.now() + (seconds * 1000);
    await AsyncStorage.setItem('overlay_timeout_end', endTime.toString());

    this.overlayTimeout = setTimeout(() => {
      AsyncStorage.removeItem('overlay_timeout_end');
      this.overlayTimeout = null;
    }, seconds * 1000);
  },

  async initialize() {
    // Request necessary permissions
    await this.requestPermissions();
    
    // Setup notification listeners
    const notificationListener = Notifications.addNotificationReceivedListener(notification => {
      this.handleBackgroundNotification(notification);
    });

    // Setup app state change listener for overlay
    const subscription = AppState.addEventListener('change', this.handleAppStateChange);

    return () => {
      notificationListener.remove();
      subscription.remove();
    };
  },

  async requestPermissions() {
    // Request notification permissions
    await Notifications.requestPermissionsAsync({
      android: {
        allowAlert: true,
        allowBadge: true,
        allowSound: true,
        allowAnnouncements: true,
      },
    });

    // For Android 13+, request notification and other runtime permissions
    if (Platform.OS === 'android' && Platform.Version >= 33) {
      await NativeModules.PermissionsModule?.requestRuntimePermissions();
    }
  },

  handleAppStateChange(nextAppState: string) {
    this.checkLockStatus();
    this.checkRingStatus();
  },

  async checkLockStatus() {
    const isLocked = await AsyncStorage.getItem('phoneguard_locked');
    if (isLocked === 'true') {
      await this.lockPhoneWithOverlay();
    }
  },

  async checkRingStatus() {
    const isRinging = await AsyncStorage.getItem('phoneguard_ringing');
    if (isRinging === 'true') {
      const mode = await AsyncStorage.getItem('phoneguard_ring_mode') || 'normal';
      await this.startRinging(mode as 'normal' | 'stealth' | 'emergency');
    }
  },

  async handleBackgroundNotification(notification: any) {
    const data = notification.request.content.data;
    
    if (data.type === 'lock') {
      await this.lockPhoneWithOverlay();
    } else if (data.type === 'ring') {
      await this.startRinging(data.mode || 'normal');
    }
  },
  async isDeviceAdminActive(): Promise<boolean> {
    // Simulated check
    const v = await AsyncStorage.getItem('@device_admin_active');
    return v === 'true';
  },

  async isPhoneLocked(): Promise<boolean> {
    const v = await AsyncStorage.getItem('phoneguard_locked');
    return v === 'true';
  },

  async isPhoneRinging(): Promise<boolean> {
    const v = await AsyncStorage.getItem('phoneguard_ringing');
    return v === 'true';
  },

  async getDeviceIMEI(): Promise<{ imei: string; deviceId: string }> {
    const imei = (await AsyncStorage.getItem('phoneguard_device_imei')) || '';
    const deviceId = (await AsyncStorage.getItem('phoneguard_device_id')) || '';
    return { imei, deviceId };
  },

  async requestDeviceAdmin(): Promise<boolean> {
    // Simulate requesting device admin (in real app you'd use native APIs)
    await AsyncStorage.setItem('@device_admin_active', 'true');
    return true;
  },

  async startRinging(mode: 'normal' | 'stealth' | 'emergency' = 'normal'): Promise<void> {
    await AsyncStorage.setItem('phoneguard_ringing', 'true');
    await AsyncStorage.setItem('phoneguard_ring_mode', mode);

    if (mode === 'stealth') {
      // In stealth mode, only vibrate
      this.startVibratePattern();
    } else {
      // Use native siren module
      if (Platform.OS === 'android') {
        const SirenModule = NativeModules.SirenModule as SirenModule | undefined;
        if (SirenModule && typeof SirenModule.startSiren === 'function') {
          try {
            await SirenModule.startSiren(mode);
          } catch (e) {
            console.warn('SirenModule.startSiren failed, falling back to expo-av', e);
            // fallback: start vibrate pattern if native module fails
            console.warn('Falling back to vibration-only alert');
            this.startVibratePattern();
          }
        } else {
          console.warn('SirenModule not available, using fallback audio');
          // fallback: start vibrate pattern as a last resort
          console.warn('SirenModule not available: using vibration fallback');
          this.startVibratePattern();
        }
      } else {
        // Fallback to system sound on iOS
        const soundResult = await Audio.Sound.createAsync(
          { uri: 'system_ringtone_default' },
          { 
            isLooping: true,
            volume: mode === 'emergency' ? 1.0 : 0.7,
            shouldPlay: true
          }
        );
        this.sound = soundResult.sound;
        await this.sound.playAsync();
      }
      
      if (mode === 'emergency') {
        this.startVibratePattern();
      }
    }
  },

  async stopRinging(): Promise<void> {
    await AsyncStorage.removeItem('phoneguard_ringing');
    await AsyncStorage.removeItem('phoneguard_ring_mode');
    
    if (Platform.OS === 'android') {
      const SirenModule = NativeModules.SirenModule as SirenModule | undefined;
      if (SirenModule && typeof SirenModule.stopSiren === 'function') {
        try {
          await SirenModule.stopSiren();
        } catch (e) {
          console.warn('SirenModule.stopSiren failed:', e);
        }
      } else if (this.sound) {
        // If native module isn't available, stop fallback sound
        try {
          await this.sound.stopAsync();
          await this.sound.unloadAsync();
        } catch (e) {
          /* ignore */
        }
        this.sound = null;
      }
    } else if (this.sound) {
      await this.sound.stopAsync();
      await this.sound.unloadAsync();
      this.sound = null;
    }
  },

  startVibratePattern() {
    // Create a persistent vibration pattern
    const pattern = [0, 500, 200, 500];
    const interval = setInterval(async () => {
      const isRinging = await AsyncStorage.getItem('phoneguard_ringing');
      if (isRinging === 'true') {
        Platform.OS === 'android' 
          ? Platform.select({
              android: () => NativeModules.VibrateModule?.vibrate(pattern, true),
              default: () => {}
            })()
          : undefined;
      } else {
        clearInterval(interval);
      }
    }, 2000);
  },

  async unlockPhone(code: string): Promise<boolean> {
    const stored = await AsyncStorage.getItem('@unlock_code');
    const legacy = await AsyncStorage.getItem('phoneguard_unlock_code');
    
    if ((stored && code === stored) || (legacy && code === legacy)) {
      // Remove lock state
      await AsyncStorage.removeItem('phoneguard_locked');
      await AsyncStorage.removeItem('phoneguard_advanced_lock');
      
      // Stop ringing if active
      await this.stopRinging();
      
      if (Platform.OS === 'android') {
        // Remove system overlay
        await NativeModules.OverlayModule?.hideLockScreen();
      }

      // Remove lock notification
      await Notifications.dismissAllNotificationsAsync();
      
      return true;
    }

    return false;
  }
};

export default phoneGuardNativeService;