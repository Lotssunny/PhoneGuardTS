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
  Dimensions,
  Modal,
  Linking,
  ActivityIndicator,
  StatusBar,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { auth, db } from '../config/firebase';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import phoneGuardNativeService from '../services/PhoneGuardNativeService';
import * as Notifications from 'expo-notifications';



const { width, height } = Dimensions.get('window');

interface Props {
  visible: boolean;
  onUnlock: () => void;
}

const TrueDeviceLockScreen: React.FC<Props> = ({ visible, onUnlock }) => {
  const [unlockCode, setUnlockCode] = useState('');
  const [attempts, setAttempts] = useState(0);
  const [lockoutTime, setLockoutTime] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [showEmergencyOptions, setShowEmergencyOptions] = useState(false);

  useEffect(() => {
    if (visible) {
      console.log('🚨 TRUE DEVICE LOCK ACTIVATED');
      
      // Hide status bar
      StatusBar.setHidden(true);
      
      // Prevent back button
      const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
        Alert.alert(
          'Device Locked',
          'This device has been secured with IMEI lock. Enter unlock code to continue.',
          [{ text: 'OK' }]
        );
        return true;
      });

      // Continuous vibration pattern
      Vibration.vibrate([2000, 1000], true);

      return () => {
        backHandler.remove();
        StatusBar.setHidden(false);
        Vibration.cancel();
      };
    }
  }, [visible]);

  const verifyUnlockCode = async (code: string): Promise<boolean> => {
    try {
      const storedCode = await AsyncStorage.getItem('phoneguard_unlock_code');
      console.log('🔐 Verifying unlock code:', { input: code, stored: storedCode });
      return code === storedCode;
    } catch (error) {
      console.error('❌ Verify unlock code error:', error);
      return false;
    }
  };

  const handleUnlockAttempt = async () => {
    if (lockoutTime > 0) {
      Alert.alert('Locked Out', `Please wait ${lockoutTime} seconds before trying again.`);
      return;
    }

    if (!unlockCode.trim() || unlockCode.length !== 6) {
      Alert.alert('Invalid Code', 'Please enter a valid 6-digit unlock code');
      return;
    }

    setIsLoading(true);

    try {
      const isValid = await verifyUnlockCode(unlockCode);
      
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
    console.log('🔓 SUCCESSFUL UNLOCK');
    
    // Stop vibration
    Vibration.cancel();
    
    // Update Firebase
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

    // Attempt native unlock to stop overlay and ringing
    try {
      await phoneGuardNativeService.unlockPhone(unlockCode);
    } catch (e) {
      console.warn('Native unlock failed or not available', e);
    }

    // Clear local lock state
    await AsyncStorage.removeItem('phoneguard_advanced_lock');
    await AsyncStorage.removeItem('phoneguard_locked');
    await AsyncStorage.removeItem('phoneguard_ringing');

    // Dismiss notifications
    try { await Notifications.dismissAllNotificationsAsync(); } catch (e) {}

    // Reset state
    setUnlockCode('');
    setAttempts(0);
    
    // Call unlock callback
    onUnlock();
    
    Alert.alert('Device Unlocked', 'Your device has been successfully unlocked.');
  };

  const handleFailedUnlock = async () => {
    const newAttempts = attempts + 1;
    setAttempts(newAttempts);
    setUnlockCode('');
    
    // Progressive lockout system
    if (newAttempts >= 3) {
      const lockout = Math.min(60 * (newAttempts - 2), 300); // Max 5 minutes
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
        `Incorrect unlock code. ${3 - newAttempts} attempts remaining.`
      );
    }
  };

  const handleEmergencyCall = () => {
    Linking.openURL('tel:112').catch(err => {
      Alert.alert('Error', 'Could not make emergency call');
    });
  };

  const handleEmergencyUnlock = () => {
    Alert.alert(
      'Emergency Unlock',
      'This will temporarily unlock the device for emergency use. Continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Emergency Unlock',
          style: 'destructive',
          onPress: async () => {
            await handleSuccessfulUnlock();
            
            // Auto-relock after 2 minutes for security
            setTimeout(async () => {
              Alert.alert('Security Notice', 'Device will be relocked for security.');
              if (auth.currentUser) {
                const deviceId = await AsyncStorage.getItem('phoneguard_device_id');
                if (deviceId) {
                  const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
                  await updateDoc(deviceRef, { lock: true });
                }
              }
            }, 2 * 60 * 1000);
          }
        }
      ]
    );
  };

  if (!visible) return null;

  return (
    <Modal 
      visible={visible} 
      animationType="fade" 
      transparent={false}
      statusBarTranslucent={true}
      hardwareAccelerated={true}
    >
      <View style={styles.container}>
        {/* Security Header */}
        <View style={styles.header}>
          <Text style={styles.alertIcon}>🔒</Text>
          <Text style={styles.title}>DEVICE LOCKED</Text>
          <Text style={styles.subtitle}>Secured by PhoneGuard</Text>
        </View>

        {/* Lock Message */}
        <View style={styles.messageContainer}>
          <Text style={styles.message}>
            This device has been remotely locked for security reasons.{'\n'}
            Enter the IMEI unlock code to regain access.
          </Text>
          
          {attempts > 0 && (
            <Text style={styles.attemptsText}>
              Failed attempts: {attempts}
              {lockoutTime > 0 && ` • Locked for: ${lockoutTime}s`}
            </Text>
          )}
        </View>

        {/* Unlock Input */}
        <View style={styles.inputContainer}>
          <Text style={styles.inputLabel}>ENTER IMEI UNLOCK CODE</Text>
          <TextInput
            style={styles.textInput}
            value={unlockCode}
            onChangeText={setUnlockCode}
            placeholder="000000"
            placeholderTextColor="#666"
            keyboardType="numeric"
            maxLength={6}
            editable={lockoutTime === 0 && !isLoading}
            secureTextEntry
            autoFocus
          />
        </View>

        {/* Unlock Button */}
        <TouchableOpacity 
          style={[
            styles.unlockButton,
            (lockoutTime > 0 || !unlockCode || unlockCode.length !== 6 || isLoading) && styles.unlockButtonDisabled
          ]}
          onPress={handleUnlockAttempt}
          disabled={lockoutTime > 0 || !unlockCode || unlockCode.length !== 6 || isLoading}
        >
          {isLoading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.unlockButtonText}>
              {lockoutTime > 0 ? `WAIT ${lockoutTime}S` : 'UNLOCK DEVICE'}
            </Text>
          )}
        </TouchableOpacity>

        {/* Emergency Options */}
        <View style={styles.emergencyContainer}>
          <TouchableOpacity 
            style={styles.emergencyToggle}
            onPress={() => setShowEmergencyOptions(!showEmergencyOptions)}
          >
            <Text style={styles.emergencyToggleText}>
              {showEmergencyOptions ? '▲' : '▼'} EMERGENCY OPTIONS
            </Text>
          </TouchableOpacity>

          {showEmergencyOptions && (
            <View style={styles.emergencyOptions}>
              <TouchableOpacity style={styles.emergencyButton} onPress={handleEmergencyCall}>
                <Text style={styles.emergencyButtonText}>📞 EMERGENCY CALL</Text>
              </TouchableOpacity>
              
              <TouchableOpacity style={styles.emergencyUnlockButton} onPress={handleEmergencyUnlock}>
                <Text style={styles.emergencyUnlockText}>🚨 TEMPORARY UNLOCK (2min)</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* Security Footer */}
        <View style={styles.footer}>
          <Text style={styles.footerText}>
            PhoneGuard Security System • IMEI Protected
          </Text>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  header: {
    alignItems: 'center',
    marginBottom: 40,
  },
  alertIcon: {
    fontSize: 80,
    marginBottom: 20,
  },
  title: {
    fontSize: 32,
    fontWeight: 'bold',
    color: '#ff4444',
    textAlign: 'center',
    marginBottom: 10,
  },
  subtitle: {
    fontSize: 18,
    color: '#ccc',
    textAlign: 'center',
  },
  messageContainer: {
    backgroundColor: '#1a1a1a',
    padding: 20,
    borderRadius: 10,
    marginBottom: 30,
    width: '100%',
  },
  message: {
    fontSize: 16,
    color: '#fff',
    textAlign: 'center',
    lineHeight: 22,
  },
  attemptsText: {
    fontSize: 14,
    color: '#ff6b6b',
    textAlign: 'center',
    marginTop: 10,
    fontWeight: 'bold',
  },
  inputContainer: {
    width: '100%',
    marginBottom: 20,
  },
  inputLabel: {
    fontSize: 16,
    color: '#ccc',
    textAlign: 'center',
    marginBottom: 15,
    fontWeight: 'bold',
  },
  textInput: {
    backgroundColor: '#1a1a1a',
    color: '#fff',
    fontSize: 28,
    textAlign: 'center',
    padding: 20,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: '#333',
    letterSpacing: 10,
  },
  unlockButton: {
    backgroundColor: '#2196F3',
    padding: 20,
    borderRadius: 10,
    width: '100%',
    alignItems: 'center',
    marginBottom: 20,
  },
  unlockButtonDisabled: {
    backgroundColor: '#444',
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
  emergencyToggle: {
    padding: 10,
    marginBottom: 10,
  },
  emergencyToggleText: {
    fontSize: 14,
    color: '#666',
    fontWeight: 'bold',
  },
  emergencyOptions: {
    width: '100%',
    alignItems: 'center',
  },
  emergencyButton: {
    backgroundColor: '#d32f2f',
    padding: 15,
    borderRadius: 8,
    width: '80%',
    alignItems: 'center',
    marginBottom: 10,
  },
  emergencyButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: 'bold',
  },
  emergencyUnlockButton: {
    backgroundColor: '#ff9800',
    padding: 15,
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
    bottom: 30,
    alignItems: 'center',
  },
  footerText: {
    fontSize: 12,
    color: '#444',
  },
});

export default TrueDeviceLockScreen;