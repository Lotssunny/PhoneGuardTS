import { Platform, NativeModules, PermissionsAndroid } from 'react-native';
import * as Application from 'expo-application';
import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

class ImeiManager {
  // Get device IMEI (Android only)
  async getDeviceImei(): Promise<string> {
    try {
      if (Platform.OS === 'android') {
        // Method 1: Try to get IMEI using React Native method
        const imei = await this.getImeiAndroid();
        if (imei) return imei;

        // Method 2: Use Android ID as fallback
        const androidId = await Application.getAndroidId();
        if (androidId) return `ANDROID-${androidId}`;

        // Method 3: Use installation ID as last resort
        const installationId = await Application.getInstallationTimeAsync();
        return `INSTALL-${installationId}`;
      } else {
        // iOS - use identifierForVendor
        const iosId = await Application.getIosIdForVendorAsync();
        return `IOS-${iosId}`;
      }
    } catch (error) {
      console.error('❌ Get IMEI error:', error);
      // Generate a unique ID based on device info
      return `DEVICE-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    }
  }

  // Android IMEI method
  async validateUnlockCode(imei: string, unlockCode: string): Promise<boolean> {
    try {
      // For now, this is a simple validation
      // In a real implementation, this would verify against a server
      const storedCode = await AsyncStorage.getItem(`unlock_code_${imei}`);
      return storedCode === unlockCode;
    } catch (error) {
      console.error('❌ Validate unlock code error:', error);
      return false;
    }
  }

  private async getImeiAndroid(): Promise<string | null> {
    try {
      // Request phone state permission
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE,
        {
          title: 'PhoneGuard IMEI Access',
          message: 'PhoneGuard needs access to your device IMEI for security features',
          buttonNeutral: 'Ask Me Later',
          buttonNegative: 'Cancel',
          buttonPositive: 'OK',
        }
      );

      // Check if permission was granted (handle both string and boolean types)
      const isGranted = granted === PermissionsAndroid.RESULTS.GRANTED;

      if (isGranted) {
        console.log('✅ Phone state permission granted');
        
        // Try to get IMEI using TelephonyManager
        const TelephonyManager = NativeModules.TelephonyManager;
        if (TelephonyManager && TelephonyManager.getImei) {
          const imei = await TelephonyManager.getImei();
          return imei;
        }
        
        // Alternative method using DeviceInfo
        const DeviceInfo = NativeModules.RNDeviceInfo;
        if (DeviceInfo && DeviceInfo.getImei) {
          const imei = await DeviceInfo.getImei();
          return imei;
        }

        // If no IMEI methods work, use Android ID
        const androidId = await Application.getAndroidId();
        return `ANDROID-${androidId}`;
      } else {
        console.log('❌ Phone state permission denied');
        // Use Android ID as fallback
        const androidId = await Application.getAndroidId();
        return `ANDROID-${androidId}`;
      }
    } catch (error) {
      console.error('❌ Android IMEI error:', error);
      // Fallback to Android ID
      const androidId = await Application.getAndroidId();
      return `ANDROID-${androidId}`;
    }
  }

  // Validate IMEI format - FIXED VERSION
  isValidImei(imei: string | null | undefined): boolean {
    if (!imei) return false;
    return imei.length >= 10 && !imei.includes('undefined');
  }

  // Create unlock code from IMEI (last 6 digits)
  createUnlockCode(imei: string | null | undefined): string {
    if (!imei) return '000000';
    
    // Extract last 6 digits, pad with zeros if needed
    const numbers = imei.replace(/\D/g, '');
    const lastSix = numbers.slice(-6);
    return lastSix.padStart(6, '0');
  }
}

export default new ImeiManager();