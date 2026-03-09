import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Dimensions,
} from 'react-native';
import { StackNavigationProp } from '@react-navigation/stack';
import { RootStackParamList } from '../../types/navigation';
import ImeiManager from '../../utils/imeiManager';
import { phoneGuardNativeService } from '../../services/PhoneGuardNativeService';

const { width, height } = Dimensions.get('window');

type ImeiUnlockScreenNavigationProp = StackNavigationProp<RootStackParamList, 'ImeiUnlock'>;

interface Props {
  navigation: ImeiUnlockScreenNavigationProp;
}

const ImeiUnlockScreen: React.FC<Props> = ({ navigation }) => {
  const [imei, setImei] = useState('');
  const [unlockCode, setUnlockCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [locked, setLocked] = useState(false);
  const [deviceImei, setDeviceImei] = useState<string | null>(null);

  useEffect(() => {
    const getDeviceImei = async () => {
      try {
        const imei = await ImeiManager.getDeviceImei();
        setDeviceImei(imei);
      } catch (error) {
        console.error('Failed to get device IMEI:', error);
      }
    };

    getDeviceImei();
  }, []);

  const handleUnlock = async () => {
    if (!imei || !unlockCode) {
      Alert.alert('Error', 'Please enter both IMEI and unlock code');
      return;
    }

    if (imei !== deviceImei) {
      Alert.alert('Error', 'IMEI does not match this device');
      return;
    }

    setLoading(true);
    try {
      const isValid = await ImeiManager.validateUnlockCode(imei, unlockCode);
      
      if (isValid) {
        await phoneGuardNativeService.dismissOverlay();
        navigation.replace('Auth', { screen: 'Login' });
      } else {
        const newAttempts = attempts + 1;
        setAttempts(newAttempts);
        
        if (newAttempts >= 3) {
          setLocked(true);
          await phoneGuardNativeService.enforceTimeout(300); // 5 minute timeout
          Alert.alert('Device Locked', 'Too many failed attempts. Device locked for 5 minutes.');
        } else {
          Alert.alert('Invalid Code', `Invalid unlock code. ${3 - newAttempts} attempts remaining.`);
        }
      }
    } catch (error: any) {
      Alert.alert('Error', error.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView 
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <View style={styles.content}>
        <View style={styles.lockIcon}>
          <Text style={styles.lockEmoji}>🔒</Text>
        </View>
        
        <Text style={styles.title}>Device Locked</Text>
        <Text style={styles.subtitle}>Enter IMEI and unlock code to continue</Text>

        <TextInput
          style={[styles.input, locked && styles.inputDisabled]}
          placeholder="Device IMEI"
          value={imei}
          onChangeText={setImei}
          editable={!locked}
          placeholderTextColor="#666"
        />

        <TextInput
          style={[styles.input, locked && styles.inputDisabled]}
          placeholder="Unlock Code"
          value={unlockCode}
          onChangeText={setUnlockCode}
          editable={!locked}
          secureTextEntry
          placeholderTextColor="#666"
        />

        <TouchableOpacity 
          style={[styles.button, locked && styles.buttonDisabled]}
          onPress={handleUnlock}
          disabled={locked || loading}
        >
          {loading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>Unlock Device</Text>
          )}
        </TouchableOpacity>

        {locked && (
          <Text style={styles.lockedText}>
            Device locked for 5 minutes due to too many failed attempts
          </Text>
        )}

        <Text style={styles.deviceInfo}>
          Device IMEI: {deviceImei || 'Loading...'}
        </Text>
      </View>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  lockIcon: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#333',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  lockEmoji: {
    fontSize: 40,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#fff',
    marginBottom: 10,
  },
  subtitle: {
    fontSize: 16,
    color: '#999',
    marginBottom: 30,
    textAlign: 'center',
  },
  input: {
    width: width * 0.8,
    height: 50,
    backgroundColor: '#222',
    borderRadius: 8,
    marginBottom: 15,
    paddingHorizontal: 15,
    color: '#fff',
  },
  inputDisabled: {
    backgroundColor: '#1a1a1a',
    color: '#666',
  },
  button: {
    width: width * 0.8,
    height: 50,
    backgroundColor: '#007AFF',
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 10,
  },
  buttonDisabled: {
    backgroundColor: '#333',
  },
  buttonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: 'bold',
  },
  lockedText: {
    color: '#ff3b30',
    marginTop: 20,
    textAlign: 'center',
  },
  deviceInfo: {
    color: '#666',
    fontSize: 12,
    marginTop: 30,
  },
});

export default ImeiUnlockScreen;