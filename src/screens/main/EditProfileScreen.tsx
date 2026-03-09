import React, { useState, useEffect } from 'react';
import type { FC, ReactElement } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Dimensions,
  Image,
  Modal,
} from 'react-native';
import { uploadBytesResumable, UploadTask } from 'firebase/storage';
import { StackNavigationProp } from '@react-navigation/stack';
import { MainStackParamList } from '../../types/navigation';
import { auth, db, storage } from '../../config/firebase';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { ref, uploadString, getDownloadURL } from 'firebase/storage';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Buffer } from 'buffer';

const { width, height } = Dimensions.get('window');

type EditProfileScreenNavigationProp = StackNavigationProp<MainStackParamList, 'EditProfile'>;

interface Props {
  navigation: EditProfileScreenNavigationProp;
}

interface UserData {
  name: string;
  email: string;
  phoneNumber: string;
  profilePicture?: string;
  createdAt: string;
  updatedAt: string;
  settings?: {
    autoTrack: boolean;
    backgroundTracking: boolean;
    emergencyAlerts: boolean;
    maxVolume: boolean;
    preventSleep: boolean;
    ringDuration: string;
  };
}

const EditProfileScreen: FC<Props> = ({ navigation }): ReactElement => {
  const [formData, setFormData] = useState<UserData>({
    name: '',
    email: '',
    phoneNumber: '',
    profilePicture: '',
    createdAt: '',
    updatedAt: '',
    settings: {
      autoTrack: true,
      backgroundTracking: true,
      emergencyAlerts: true,
      maxVolume: true,
      preventSleep: true,
      ringDuration: '30',
    }
  });
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [focusedInput, setFocusedInput] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageModalVisible, setImageModalVisible] = useState(false);

  useEffect(() => {
    fetchUserData();
    requestPermissions();
  }, []);

  const requestPermissions = async () => {
    const { status: cameraStatus } = await ImagePicker.requestCameraPermissionsAsync();
    const { status: libraryStatus } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    
    if (cameraStatus !== 'granted' || libraryStatus !== 'granted') {
      Alert.alert('Permission required', 'Sorry, we need camera and gallery permissions to make this work!');
    }
  };

  const fetchUserData = async () => {
    try {
      setFetching(true);
      const currentUser = auth.currentUser;
      
      if (!currentUser) {
        Alert.alert('Error', 'User not authenticated');
        navigation.goBack();
        return;
      }

      // Fetch user data from Firestore
      const userDocRef = doc(db, 'users', currentUser.uid);
      const userDoc = await getDoc(userDocRef);

      if (userDoc.exists()) {
        const userData = userDoc.data() as UserData;
        setFormData({
          name: userData.name || '',
          email: userData.email || currentUser.email || '',
          phoneNumber: userData.phoneNumber || '',
          profilePicture: userData.profilePicture || '',
          createdAt: userData.createdAt || '',
          updatedAt: userData.updatedAt || '',
          settings: userData.settings || {
            autoTrack: true,
            backgroundTracking: true,
            emergencyAlerts: true,
            maxVolume: true,
            preventSleep: true,
            ringDuration: '30',
          }
        });
      } else {
        // If no user document exists, create basic data from auth
        setFormData({
          name: currentUser.displayName || '',
          email: currentUser.email || '',
          phoneNumber: '',
          profilePicture: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          settings: {
            autoTrack: true,
            backgroundTracking: true,
            emergencyAlerts: true,
            maxVolume: true,
            preventSleep: true,
            ringDuration: '30',
          }
        });
      }
    } catch (error: any) {
      console.error('Error fetching user data:', error);
      Alert.alert('Error', 'Failed to load user data');
    } finally {
      setFetching(false);
    }
  };

  const handleImagePick = async (type: 'camera' | 'gallery') => {
    try {
      let result;
      
      if (type === 'camera') {
        result = await ImagePicker.launchCameraAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          allowsEditing: true,
          aspect: [1, 1],
          quality: 0.8,
        });
      } else {
        result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          allowsEditing: true,
          aspect: [1, 1],
          quality: 0.8,
        });
      }

      if (!result.canceled && result.assets && result.assets[0]) {
        await uploadProfilePicture(result.assets[0].uri);
      }
    } catch (error) {
      console.error('Error picking image:', error);
      Alert.alert('Error', 'Failed to pick image');
    } finally {
      setImageModalVisible(false);
    }
  };

  const uploadProfilePicture = async (uri: string) => {
    if (!auth.currentUser) {
      Alert.alert('Error', 'User not authenticated');
      return;
    }

    setUploadingImage(true);
    
    try {
      console.log('Starting image manipulation...');
      // Compress and resize image
      const manipulatedImage = await manipulateAsync(
        uri,
        [{ resize: { width: 500, height: 500 } }],
        { compress: 0.7, format: SaveFormat.JPEG }
      );
      console.log('Image manipulation complete');

      console.log('Converting image to base64...');
      
      // For Expo image picker results, we can use the URI directly
      const base64Data = await FileSystem.readAsStringAsync(manipulatedImage.uri, {
        encoding: 'base64',
      });
      
      if (!base64Data) {
        throw new Error('Failed to read image data');
      }
      
      const sizeInBytes = Math.ceil((base64Data.length * 3) / 4);
      console.log('Image read successfully, size:', sizeInBytes, 'bytes');
      
      if (sizeInBytes > 5 * 1024 * 1024) { // 5MB limit
        throw new Error('Image too large: max size is 5MB');
      }

      // Upload to Firebase Storage
      const fileName = `profile-${Date.now()}.jpg`;
      const fullPath = `profile-pictures/${auth.currentUser.uid}/${fileName}`;
      console.log('Storage path:', fullPath);
      
      const storageRef = ref(storage, fullPath);
      const metadata = {
        contentType: 'image/jpeg',
        customMetadata: {
          'uploaded-by': auth.currentUser.uid,
          'original-name': fileName
        }
      };

      console.log('Initiating upload...');
      console.log('Storage ref path:', storageRef.fullPath);
      console.log('Storage bucket:', storage.app.options.storageBucket);
      
      // Upload file to Firebase Storage
      console.log('Starting upload to Firebase Storage...');
      let downloadURL;
      
      // Upload to Firebase Storage
      const storagePath = `profile-pictures/${auth.currentUser.uid}/profile-${Date.now()}.jpg`;
      const uploadRef = ref(storage, storagePath);
      
      console.log('Starting upload...', {
        path: storagePath,
        size: Math.ceil((base64Data.length * 3) / 4),
        type: 'image/jpeg'
      });
      
      // Upload base64 data
      const snapshot = await uploadString(uploadRef, base64Data, 'base64', {
        contentType: 'image/jpeg',
        customMetadata: {
          'uploaded-by': auth.currentUser.uid,
          'upload-date': new Date().toISOString(),
          'original-filename': storagePath.split('/').pop() || ''
        }
      });
      
      console.log('Upload completed, getting download URL...');
      const fileDownloadURL = await getDownloadURL(snapshot.ref);
      // Update form data with new profile picture URL
      setFormData(prev => ({
        ...prev,
        profilePicture: fileDownloadURL
      }));

      Alert.alert('Success', 'Profile picture updated successfully!');
    } catch (error: any) {
      console.error('Error uploading image:', {
        code: error.code,
        message: error.message,
        name: error.name,
        stack: error.stack,
        serverResponse: error.serverResponse
      });
      
      let errorMessage = 'Failed to upload profile picture';
      
      if (error.code) {
        switch (error.code) {
          case 'storage/unauthorized':
            errorMessage = 'You do not have permission to upload images';
            break;
          case 'storage/canceled':
            errorMessage = 'Upload was canceled';
            break;
          case 'storage/unknown':
            errorMessage = error.serverResponse ? 
              `Server error: ${error.serverResponse}` :
              'An unknown error occurred during upload. Please check your internet connection.';
            break;
          case 'storage/quota-exceeded':
            errorMessage = 'Storage quota exceeded. Please contact support.';
            break;
          case 'storage/invalid-checksum':
            errorMessage = 'File upload failed. Please try again.';
            break;
          default:
            errorMessage = `Upload failed: ${error.message || error.code}`;
        }
      }
      
      Alert.alert('Error', errorMessage);
    } finally {
      setUploadingImage(false);
    }
  };

  const removeProfilePicture = async () => {
    if (!auth.currentUser) return;

    try {
      setFormData(prev => ({
        ...prev,
        profilePicture: ''
      }));
      Alert.alert('Success', 'Profile picture removed');
    } catch (error) {
      console.error('Error removing profile picture:', error);
      Alert.alert('Error', 'Failed to remove profile picture');
    }
  };

  const handleInputChange = (field: string, value: string) => {
    setFormData(prev => ({
      ...prev,
      [field]: value
    }));
  };

  const validateForm = (): boolean => {
    const { name, email, phoneNumber } = formData;

    if (!name.trim()) {
      Alert.alert('Error', 'Please enter your full name');
      return false;
    }

    if (!email.trim()) {
      Alert.alert('Error', 'Please enter your email address');
      return false;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      Alert.alert('Error', 'Please enter a valid email address');
      return false;
    }

    if (phoneNumber && !/^\+?[0-9\s\-\(\)]{10,}$/.test(phoneNumber)) {
      Alert.alert('Error', 'Please enter a valid phone number');
      return false;
    }

    return true;
  };

  const handleUpdateProfile = async () => {
    if (!validateForm()) return;

    setLoading(true);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        Alert.alert('Error', 'User not authenticated');
        return;
      }

      const userDocRef = doc(db, 'users', currentUser.uid);
      
      const updateData = {
        name: formData.name.trim(),
        email: formData.email.trim(),
        phoneNumber: formData.phoneNumber.trim(),
        profilePicture: formData.profilePicture || '',
        updatedAt: new Date().toISOString(),
        ...(formData.settings && { settings: formData.settings })
      };

      await updateDoc(userDocRef, updateData);

      Alert.alert(
        'Profile Updated!',
        'Your profile information has been updated successfully.',
        [
          {
            text: 'OK',
            onPress: () => navigation.goBack(),
          },
        ]
      );
    } catch (error: any) {
      console.error('Update error:', error);
      Alert.alert('Update Failed', error.message || 'Failed to update profile');
    } finally {
      setLoading(false);
    }
  };

  if (fetching) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#4A6BFF" />
        <Text style={styles.loadingText}>Loading your profile...</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView 
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView 
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Background Elements */}
        <View style={styles.background}>
          <View style={[styles.gradientCircle, styles.gradientCircle1]} />
          <View style={[styles.gradientCircle, styles.gradientCircle2]} />
          <View style={[styles.gradientCircle, styles.gradientCircle3]} />
          <View style={styles.overlay} />
        </View>

        <View style={styles.content}>
          {/* Header */}
          <View style={styles.header}>
            <TouchableOpacity 
              style={styles.backButton}
              onPress={() => navigation.goBack()}
            >
              <Text style={styles.backButtonText}>←</Text>
            </TouchableOpacity>
            <Text style={styles.title}>Edit Profile</Text>
            <Text style={styles.subtitle}>Update your personal information</Text>
          </View>

          {/* Edit Form */}
          <View style={styles.form}>
            {/* Profile Picture Section */}
            <View style={styles.profilePictureSection}>
              <Text style={styles.sectionTitle}>Profile Picture</Text>
              <View style={styles.profilePictureContainer}>
                <TouchableOpacity 
                  style={styles.profileImageWrapper}
                  onPress={() => setImageModalVisible(true)}
                  disabled={uploadingImage}
                >
                  {uploadingImage ? (
                    <View style={styles.profileImage}>
                      <ActivityIndicator size="small" color="#4A6BFF" />
                    </View>
                  ) : formData.profilePicture ? (
                    <Image 
                      source={{ uri: formData.profilePicture }} 
                      style={styles.profileImage}
                    />
                  ) : (
                    <View style={styles.profileImagePlaceholder}>
                      <Text style={styles.profileImagePlaceholderText}>
                        {formData.name ? formData.name.charAt(0).toUpperCase() : 'U'}
                      </Text>
                    </View>
                  )}
                  <View style={styles.cameraIcon}>
                    <Text style={styles.cameraIconText}>📷</Text>
                  </View>
                </TouchableOpacity>

                {formData.profilePicture ? (
                  <TouchableOpacity 
                    style={styles.removePhotoButton}
                    onPress={removeProfilePicture}
                    disabled={uploadingImage}
                  >
                    <Text style={styles.removePhotoText}>Remove Photo</Text>
                  </TouchableOpacity>
                ) : (
                  <Text style={styles.photoHint}>Tap to add photo</Text>
                )}
              </View>
            </View>

            <View style={styles.formHeader}>
              <Text style={styles.formTitle}>Personal Information</Text>
              <Text style={styles.formSubtitle}>Keep your details up to date</Text>
            </View>

            {/* Full Name */}
            <View style={[
              styles.inputContainer,
              focusedInput === 'name' && styles.inputContainerFocused
            ]}>
              <Text style={styles.inputLabel}>Full Name *</Text>
              <TextInput
                style={styles.input}
                placeholder="Enter your full name"
                placeholderTextColor="rgba(255,255,255,0.6)"
                value={formData.name}
                onChangeText={(text) => handleInputChange('name', text)}
                autoCapitalize="words"
                editable={!loading}
                onFocus={() => setFocusedInput('name')}
                onBlur={() => setFocusedInput(null)}
              />
            </View>

            {/* Email */}
            <View style={[
              styles.inputContainer,
              focusedInput === 'email' && styles.inputContainerFocused
            ]}>
              <Text style={styles.inputLabel}>Email Address *</Text>
              <TextInput
                style={styles.input}
                placeholder="Enter your email"
                placeholderTextColor="rgba(255,255,255,0.6)"
                value={formData.email}
                onChangeText={(text) => handleInputChange('email', text)}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                editable={!loading}
                onFocus={() => setFocusedInput('email')}
                onBlur={() => setFocusedInput(null)}
              />
            </View>

            {/* Phone Number */}
            <View style={[
              styles.inputContainer,
              focusedInput === 'phoneNumber' && styles.inputContainerFocused
            ]}>
              <Text style={styles.inputLabel}>Phone Number</Text>
              <TextInput
                style={styles.input}
                placeholder="For account recovery"
                placeholderTextColor="rgba(255,255,255,0.6)"
                value={formData.phoneNumber}
                onChangeText={(text) => handleInputChange('phoneNumber', text)}
                keyboardType="phone-pad"
                editable={!loading}
                onFocus={() => setFocusedInput('phoneNumber')}
                onBlur={() => setFocusedInput(null)}
              />
            </View>

            {/* Account Info */}
            <View style={styles.accountInfo}>
              <Text style={styles.accountInfoTitle}>Account Information</Text>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Member Since:</Text>
                <Text style={styles.infoValue}>
                  {formData.createdAt ? new Date(formData.createdAt).toLocaleDateString() : 'N/A'}
                </Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Last Updated:</Text>
                <Text style={styles.infoValue}>
                  {formData.updatedAt ? new Date(formData.updatedAt).toLocaleDateString() : 'N/A'}
                </Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>User ID:</Text>
                <Text style={styles.infoValue}>
                  {auth.currentUser?.uid ? `${auth.currentUser.uid.substring(0, 8)}...` : 'N/A'}
                </Text>
              </View>
            </View>

            {/* Update Button */}
            <TouchableOpacity
              style={[styles.updateButton, loading && styles.buttonDisabled]}
              onPress={handleUpdateProfile}
              disabled={loading}
            >
              <View style={styles.buttonContent}>
                {loading ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <>
                    <Text style={styles.updateButtonText}>Update Profile</Text>
                    <View style={styles.buttonIcon}>
                      <Text style={styles.buttonIconText}>✓</Text>
                    </View>
                  </>
                )}
              </View>
            </TouchableOpacity>

            {/* Cancel Button */}
            <TouchableOpacity
              style={styles.cancelButton}
              onPress={() => navigation.goBack()}
              disabled={loading}
            >
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </TouchableOpacity>

            {/* Security Note */}
            <View style={styles.securityNote}>
              <Text style={styles.securityIcon}>🔒</Text>
              <Text style={styles.securityText}>
                Your personal information is securely encrypted and protected
              </Text>
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Image Picker Modal */}
      <Modal
        visible={imageModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setImageModalVisible(false)}
      >
        <View style={styles.modalContainer}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Choose Profile Picture</Text>
            
            <TouchableOpacity 
              style={styles.modalOption}
              onPress={() => handleImagePick('camera')}
            >
              <Text style={styles.modalOptionIcon}>📷</Text>
              <Text style={styles.modalOptionText}>Take Photo</Text>
            </TouchableOpacity>

            <TouchableOpacity 
              style={styles.modalOption}
              onPress={() => handleImagePick('gallery')}
            >
              <Text style={styles.modalOptionIcon}>🖼️</Text>
              <Text style={styles.modalOptionText}>Choose from Gallery</Text>
            </TouchableOpacity>

            <TouchableOpacity 
              style={styles.modalCancel}
              onPress={() => setImageModalVisible(false)}
            >
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0F24',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#0A0F24',
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    color: 'rgba(255,255,255,0.7)',
  },
  scrollContent: {
    flexGrow: 1,
  },
  background: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  gradientCircle: {
    position: 'absolute',
    borderRadius: 999,
  },
  gradientCircle1: {
    top: -50,
    right: -100,
    width: 250,
    height: 250,
    backgroundColor: 'rgba(74, 107, 255, 0.15)',
  },
  gradientCircle2: {
    bottom: -100,
    left: -80,
    width: 300,
    height: 300,
    backgroundColor: 'rgba(86, 227, 159, 0.1)',
  },
  gradientCircle3: {
    top: '30%',
    right: '10%',
    width: 180,
    height: 180,
    backgroundColor: 'rgba(255, 107, 184, 0.1)',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10, 15, 36, 0.8)',
  },
  content: {
    flex: 1,
    paddingHorizontal: 30,
    paddingTop: height * 0.08,
    paddingBottom: 40,
  },
  header: {
    alignItems: 'center',
    marginBottom: 40,
    position: 'relative',
  },
  backButton: {
    position: 'absolute',
    left: 0,
    top: 0,
    padding: 8,
  },
  backButtonText: {
    fontSize: 24,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  title: {
    fontSize: 32,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
    textAlign: 'center',
    letterSpacing: -0.5,
  },
  subtitle: {
    fontSize: 16,
    color: 'rgba(255,255,255,0.7)',
    textAlign: 'center',
    fontWeight: '500',
    lineHeight: 20,
  },
  form: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    padding: 30,
    borderRadius: 30,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  profilePictureSection: {
    alignItems: 'center',
    marginBottom: 30,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 20,
    textAlign: 'center',
  },
  profilePictureContainer: {
    alignItems: 'center',
  },
  profileImageWrapper: {
    position: 'relative',
    marginBottom: 12,
  },
  profileImage: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  profileImagePlaceholder: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: '#4A6BFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  profileImagePlaceholderText: {
    fontSize: 36,
    fontWeight: 'bold',
    color: '#FFFFFF',
  },
  cameraIcon: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    backgroundColor: '#4A6BFF',
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 3,
    borderColor: '#0A0F24',
  },
  cameraIconText: {
    fontSize: 16,
  },
  removePhotoButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: 'rgba(255, 59, 48, 0.2)',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 59, 48, 0.3)',
  },
  removePhotoText: {
    color: '#FF3B30',
    fontSize: 14,
    fontWeight: '600',
  },
  photoHint: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 14,
    fontStyle: 'italic',
  },
  formHeader: {
    marginBottom: 30,
  },
  formTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 8,
    textAlign: 'center',
  },
  formSubtitle: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.6)',
    textAlign: 'center',
    lineHeight: 20,
  },
  inputContainer: {
    marginBottom: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  inputContainerFocused: {
    borderColor: 'rgba(74, 107, 255, 0.8)',
    backgroundColor: 'rgba(74, 107, 255, 0.1)',
  },
  inputLabel: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.5)',
    marginBottom: 8,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  input: {
    fontSize: 16,
    color: '#FFFFFF',
    padding: 0,
    fontWeight: '500',
  },
  accountInfo: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    padding: 20,
    borderRadius: 16,
    marginBottom: 25,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  accountInfoTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 16,
    textAlign: 'center',
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  infoLabel: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.6)',
    fontWeight: '500',
  },
  infoValue: {
    fontSize: 14,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  updateButton: {
    backgroundColor: 'rgba(74, 107, 255, 0.9)',
    padding: 20,
    borderRadius: 16,
    marginBottom: 15,
    borderWidth: 1,
    borderColor: 'rgba(74, 107, 255, 0.3)',
    shadowColor: '#4A6BFF',
    shadowOffset: {
      width: 0,
      height: 10,
    },
    shadowOpacity: 0.3,
    shadowRadius: 20,
    elevation: 10,
  },
  buttonDisabled: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  buttonContent: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  updateButtonText: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
    marginRight: 10,
  },
  buttonIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  buttonIconText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: 'bold',
  },
  cancelButton: {
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    marginBottom: 20,
  },
  cancelButtonText: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 16,
    fontWeight: '600',
  },
  securityNote: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(86, 227, 159, 0.1)',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(86, 227, 159, 0.2)',
  },
  securityIcon: {
    fontSize: 14,
    marginRight: 8,
  },
  securityText: {
    fontSize: 12,
    color: 'rgba(86, 227, 159, 0.9)',
    fontWeight: '600',
  },
  modalContainer: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  modalContent: {
    backgroundColor: '#1E2A3B',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: 40,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 20,
  },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: 12,
    marginBottom: 12,
  },
  modalOptionIcon: {
    fontSize: 20,
    marginRight: 12,
  },
  modalOptionText: {
    fontSize: 16,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  modalCancel: {
    padding: 16,
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 12,
    marginTop: 8,
  },
  modalCancelText: {
    fontSize: 16,
    color: 'rgba(255,255,255,0.8)',
    fontWeight: '600',
  },
});

export default EditProfileScreen;