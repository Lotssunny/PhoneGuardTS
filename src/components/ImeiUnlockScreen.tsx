import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Alert,
  BackHandler,
  Vibration,
  Modal,
  Linking,
  ActivityIndicator,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import type { RootStackParamList } from '../types/navigation';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { auth, db } from '../config/firebase';
import { doc, updateDoc, getDoc } from 'firebase/firestore';
import DeviceManager from '../services/DeviceManager';
import phoneGuardNativeService from '../services/PhoneGuardNativeService';
import * as Notifications from 'expo-notifications';
import { serverTimestamp } from 'firebase/firestore';

interface Props {
  visible: boolean;
  onUnlock: () => void;
}

const ImeiUnlockScreen: React.FC<Props> = ({ visible, onUnlock }) => {
  const [unlockCode, setUnlockCode] = useState('');
  const [attempts, setAttempts] = useState(0);
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
  const [lockoutTime, setLockoutTime] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [deviceInfo, setDeviceInfo] = useState<any>(null);

  useEffect(() => {
    if (visible) {
      loadDeviceInfo();
      setupBackHandler();
      startVibration();
    }
  }, [visible]);

  const loadDeviceInfo = async () => {
    try {
      const imei = await AsyncStorage.getItem('phoneguard_device_imei');
      const unlockCode = await AsyncStorage.getItem('phoneguard_unlock_code');
      const deviceId = await AsyncStorage.getItem('phoneguard_device_id');
      
      setDeviceInfo({
        imei: imei ? `${imei.substring(0, 8)}...` : 'Not available',
        unlockCode: unlockCode || 'Not set',
        deviceId: deviceId || 'Unknown'
      });

      console.log('📱 Device lock info:', {
        hasImei: !!imei,
        hasUnlockCode: !!unlockCode,
        deviceId
      });
    } catch (error) {
      console.error('❌ Load device info error:', error);
    }
  };

  const setupBackHandler = () => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
      Alert.alert(
        'Device Locked',
        'This device is secured with IMEI lock. Enter the unlock code to continue.',
        [{ text: 'OK' }]
      );
      return true;
    });

    return () => backHandler.remove();
  };

  const startVibration = () => {
    Vibration.vibrate([1000, 500, 1000, 500], true);
    return () => Vibration.cancel();
  };

  const handleUnlockAttempt = async () => {
    if (lockoutTime > 0) {
      Alert.alert('Locked Out', `Please wait ${lockoutTime} seconds before trying again.`);
      return;
    }

    if (!unlockCode.trim()) {
      Alert.alert('Invalid Code', 'Please enter the unlock code');
      return;
    }

    setIsLoading(true);

    try {
      // Use the DeviceManager's verifyImeiUnlock method
      const isValid = await (DeviceManager as any).verifyImeiUnlock(unlockCode);
      
      if (isValid) {
        // SUCCESS - Unlock device
        await handleSuccessfulUnlock();
      } else {
        // FAILED - Handle failed attempt
        await handleFailedUnlock();
      }
    } catch (error) {
      console.error('❌ Unlock attempt error:', error);
      Alert.alert('Error', 'Failed to verify unlock code. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSuccessfulUnlock = async () => {
    Vibration.cancel();

    // Stop ringing / overlay via native service (if active)
    try {
      await phoneGuardNativeService.unlockPhone(unlockCode);
    } catch (e) {
      // fallthrough - still attempt to clear states
      console.warn('Native unlock attempt failed or not available', e);
    }

    // Update Firebase to clear lock and ring flags
    if (auth.currentUser) {
      const deviceId = await AsyncStorage.getItem('phoneguard_device_id');
      if (deviceId) {
        const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
        try {
          await updateDoc(deviceRef, {
            lock: false,
            ring: false,
            unlockedAt: new Date().toISOString(),
            unlockMethod: 'imei_code',
            lastRingTime: serverTimestamp()
          });
        } catch (err) {
          console.warn('Failed to update device doc on unlock:', err);
        }
      }
    }

    // Clear local lock and ring state
    await AsyncStorage.removeItem('phoneguard_advanced_lock');
    await AsyncStorage.removeItem('phoneguard_locked');
    await AsyncStorage.removeItem('phoneguard_ringing');

    // Dismiss any notifications related to lock/ring
    try { await Notifications.dismissAllNotificationsAsync(); } catch (e) {}

    setUnlockCode('');
    setAttempts(0);
    onUnlock();

    Alert.alert('Unlocked', 'Device has been successfully unlocked using IMEI verification.');
  };

  const handleFailedUnlock = async () => {
    const newAttempts = attempts + 1;
    setAttempts(newAttempts);
    setUnlockCode('');
    
    // Progressive lockout system
    if (newAttempts >= 3) {
      const lockout = Math.min(30 * (newAttempts - 2), 300); // Max 5 minutes
      setLockoutTime(lockout);
      
      Alert.alert(
        'Security Lockout',
        `Too many failed attempts. Device locked for ${lockout} seconds.`
      );

      // Countdown timer
      const interval = setInterval(() => {
        setLockoutTime(prev => {
          if (prev <= 1) {
            clearInterval(interval);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      Alert.alert(
        'Invalid Code', 
        `Incorrect unlock code. ${3 - newAttempts} attempts remaining.\n\n` +
        `Hint: Use your device IMEI's last 6 digits`
      );
    }
  };

  const handleEmergencyUnlock = async () => {
    Alert.alert(
      'Emergency Unlock',
      'This will temporarily unlock the device for 5 minutes. Continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Emergency Unlock',
          style: 'destructive',
          onPress: async () => {
            // Temporary unlock logic
            await handleSuccessfulUnlock();
            
            // Auto-relock after 5 minutes
            setTimeout(async () => {
              Alert.alert('Security Notice', 'Device will be relocked for security.');
              if (auth.currentUser) {
                const deviceId = await AsyncStorage.getItem('phoneguard_device_id');
                if (deviceId) {
                  const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
                  await updateDoc(deviceRef, { lock: true });
                }
              }
            }, 5 * 60 * 1000);
          }
        }
      ]
    );
  };

  const handleEmergencyCall = () => {
    Linking.openURL('tel:112').catch(err => {
      Alert.alert('Error', 'Could not make emergency call');
    });
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} animationType="fade" transparent={false}>
      <View style={styles.container}>
        {/* Security Header */}
        <View style={styles.header}>
          <Text style={styles.alertIcon}>🔒</Text>
          <Text style={styles.title}>IMEI SECURITY LOCK</Text>
          <Text style={styles.subtitle}>Device Secured by PhoneGuard</Text>
        </View>

        {/* Device Info */}
        <View style={styles.infoContainer}>
          <Text style={styles.infoText}>
            This device is protected with IMEI-based security.{'\n'}
            Enter the last 6 digits of your device IMEI to unlock.
          </Text>
          
          {deviceInfo && (
            <View style={styles.deviceDetails}>
              <Text style={styles.detailText}>Device: {deviceInfo.deviceId}</Text>
              <Text style={styles.detailText}>IMEI: {deviceInfo.imei}</Text>
            </View>
          )}
        </View>

        {/* Attempts Warning */}
        {attempts > 0 && (
          <View style={styles.warningContainer}>
            <Text style={styles.warningText}>
              Failed attempts: {attempts}
              {lockoutTime > 0 && ` • Lockout: ${lockoutTime}s`}
            </Text>
          </View>
        )}

        {/* Unlock Input */}
        <View style={styles.inputContainer}>
          <Text style={styles.inputLabel}>ENTER IMEI UNLOCK CODE</Text>
          <TextInput
            style={styles.textInput}
            value={unlockCode}
            onChangeText={setUnlockCode}
            placeholder="Enter last 6 digits of IMEI"
            placeholderTextColor="#666"
            keyboardType="numeric"
            maxLength={6}
            editable={lockoutTime === 0 && !isLoading}
            secureTextEntry
          />
        </View>

        {/* Unlock Button */}
        <TouchableOpacity 
          style={[
            styles.unlockButton,
            (lockoutTime > 0 || !unlockCode || isLoading) && styles.unlockButtonDisabled
          ]}
          onPress={handleUnlockAttempt}
          disabled={lockoutTime > 0 || !unlockCode || isLoading}
        >
          {isLoading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.unlockButtonText}>
              {lockoutTime > 0 ? `WAIT ${lockoutTime}S` : 'UNLOCK WITH IMEI'}
            </Text>
          )}
        </TouchableOpacity>

        {/* Emergency Options */}
        <View style={styles.emergencyContainer}>
          <Text style={styles.emergencyText}>Emergency Options:</Text>
          
          <TouchableOpacity style={styles.emergencyButton} onPress={handleEmergencyCall}>
            <Text style={styles.emergencyButtonText}>📞 EMERGENCY CALL</Text>
          </TouchableOpacity>
          
          <TouchableOpacity style={styles.emergencyUnlockButton} onPress={handleEmergencyUnlock}>
            <Text style={styles.emergencyUnlockText}>🚨 EMERGENCY UNLOCK (5min)</Text>
          </TouchableOpacity>
        </View>

        {/* Security Footer */}
        <View style={styles.footer}>
          <Text style={styles.footerText}>
            PhoneGuard IMEI Security System • Protected
          </Text>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1a1a1a',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  header: {
    alignItems: 'center',
    marginBottom: 30,
  },
  alertIcon: {
    fontSize: 60,
    marginBottom: 10,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#ff4444',
    textAlign: 'center',
    marginBottom: 5,
  },
  subtitle: {
    fontSize: 14,
    color: '#ccc',
    textAlign: 'center',
  },
  infoContainer: {
    backgroundColor: '#2a2a2a',
    padding: 20,
    borderRadius: 10,
    marginBottom: 20,
    width: '100%',
  },
  infoText: {
    fontSize: 16,
    color: '#fff',
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 15,
  },
  deviceDetails: {
    backgroundColor: '#333',
    padding: 10,
    borderRadius: 5,
  },
  detailText: {
    fontSize: 12,
    color: '#ccc',
    textAlign: 'center',
  },
  warningContainer: {
    backgroundColor: '#d32f2f',
    padding: 10,
    borderRadius: 5,
    marginBottom: 15,
  },
  warningText: {
    fontSize: 14,
    color: '#fff',
    textAlign: 'center',
    fontWeight: 'bold',
  },
  inputContainer: {
    width: '100%',
    marginBottom: 20,
  },
  inputLabel: {
    fontSize: 14,
    color: '#ccc',
    textAlign: 'center',
    marginBottom: 10,
    fontWeight: 'bold',
  },
  textInput: {
    backgroundColor: '#333',
    color: '#fff',
    fontSize: 24,
    textAlign: 'center',
    padding: 15,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#444',
    letterSpacing: 8,
  },
  unlockButton: {
    backgroundColor: '#2196F3',
    padding: 18,
    borderRadius: 10,
    width: '100%',
    alignItems: 'center',
    marginBottom: 15,
  },
  unlockButtonDisabled: {
    backgroundColor: '#666',
  },
  unlockButtonText: {
    color: '#fff',
    fontSize: 18,
    fontWeight: 'bold',
  },
  emergencyContainer: {
    width: '100%',
    alignItems: 'center',
  },
  emergencyText: {
    fontSize: 14,
    color: '#ccc',
    marginBottom: 10,
  },
  emergencyButton: {
    backgroundColor: '#d32f2f',
    padding: 12,
    borderRadius: 8,
    width: '80%',
    alignItems: 'center',
    marginBottom: 8,
  },
  emergencyButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: 'bold',
  },
  emergencyUnlockButton: {
    backgroundColor: '#ff9800',
    padding: 12,
    borderRadius: 8,
    width: '80%',
    alignItems: 'center',
  },
  emergencyUnlockText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: 'bold',
  },
  footer: {
    position: 'absolute',
    bottom: 20,
    alignItems: 'center',
  },
  footerText: {
    fontSize: 12,
    color: '#666',
  },
});

export default ImeiUnlockScreen;