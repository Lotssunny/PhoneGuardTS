import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  ScrollView,
} from 'react-native';
import { auth } from '../../config/firebase';
import { clearAuthState, getAuthDebugInfo, resetAppAuth } from '../../utils/authDebug';

const DebugScreen = () => {
  const handleClearAuth = async () => {
    try {
      await clearAuthState();
      Alert.alert('Success', 'Authentication cleared! The app will reload.');
      setTimeout(() => {
        if (typeof window !== 'undefined') {
          window.location.reload();
        }
      }, 1500);
    } catch (error) {
      Alert.alert('Error', 'Failed to clear authentication');
    }
  };

  const handleForceLogout = async () => {
    try {
      await auth.signOut();
      Alert.alert('Success', 'Signed out successfully!');
    } catch (error) {
      Alert.alert('Error', 'Failed to sign out');
    }
  };

  const handleFullReset = async () => {
    Alert.alert(
      'Full Reset',
      'This will clear ALL authentication data and reload the app. Continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset Everything',
          style: 'destructive',
          onPress: async () => {
            try {
              await resetAppAuth();
              Alert.alert('Success', 'App reset complete! Reloading...');
            } catch (error) {
              Alert.alert('Error', 'Failed to reset app');
            }
          },
        },
      ]
    );
  };

  const debugInfo = getAuthDebugInfo();

  return (
    <ScrollView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>🔧 Debug Screen</Text>
        <Text style={styles.subtitle}>Authentication Debug Tools</Text>
      </View>

      <View style={styles.content}>
        <View style={styles.infoCard}>
          <Text style={styles.infoTitle}>Current Auth State:</Text>
          <Text style={styles.infoCode}>{JSON.stringify(debugInfo, null, 2)}</Text>
        </View>

        <TouchableOpacity style={styles.button} onPress={handleForceLogout}>
          <Text style={styles.buttonText}>Sign Out Normally</Text>
        </TouchableOpacity>

        <TouchableOpacity style={[styles.button, styles.warningButton]} onPress={handleClearAuth}>
          <Text style={styles.buttonText}>Clear Authentication Data</Text>
        </TouchableOpacity>

        <TouchableOpacity style={[styles.button, styles.dangerButton]} onPress={handleFullReset}>
          <Text style={styles.buttonText}>FULL RESET (Clear Everything)</Text>
        </TouchableOpacity>

        <View style={styles.instructions}>
          <Text style={styles.instructionsTitle}>If you're stuck in auto-login:</Text>
          <Text style={styles.instruction}>1. Click "FULL RESET" button above</Text>
          <Text style={styles.instruction}>2. Wait for the app to reload</Text>
          <Text style={styles.instruction}>3. You should see the login screen</Text>
          <Text style={styles.instruction}>4. If not, close the tab and reopen</Text>
        </View>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
  },
  header: {
    backgroundColor: '#2196F3',
    padding: 20,
    paddingTop: 60,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#fff',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    color: '#e3f2fd',
    textAlign: 'center',
    marginTop: 4,
  },
  content: {
    padding: 20,
  },
  infoCard: {
    backgroundColor: '#fff',
    padding: 16,
    borderRadius: 8,
    marginBottom: 20,
  },
  infoTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 8,
  },
  infoCode: {
    fontSize: 12,
    color: '#666',
    fontFamily: 'monospace',
  },
  button: {
    backgroundColor: '#2196F3',
    padding: 16,
    borderRadius: 8,
    alignItems: 'center',
    marginBottom: 10,
  },
  warningButton: {
    backgroundColor: '#FF9800',
  },
  dangerButton: {
    backgroundColor: '#ff4444',
  },
  buttonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: 'bold',
  },
  instructions: {
    backgroundColor: '#fff3cd',
    padding: 16,
    borderRadius: 8,
    marginTop: 20,
    borderLeftWidth: 4,
    borderLeftColor: '#ffc107',
  },
  instructionsTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#856404',
    marginBottom: 8,
  },
  instruction: {
    fontSize: 14,
    color: '#856404',
    marginBottom: 4,
  },
});

export default DebugScreen;