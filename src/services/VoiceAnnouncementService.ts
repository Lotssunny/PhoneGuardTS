// src/services/VoiceAnnouncementService.ts
import * as Speech from 'expo-speech';
import { Audio } from 'expo-av';
import { Vibration } from 'react-native';

class VoiceAnnouncementService {
  private static instance: VoiceAnnouncementService;
  private isSpeaking = false;
  private sound: Audio.Sound | null = null;

  static getInstance(): VoiceAnnouncementService {
    if (!VoiceAnnouncementService.instance) {
      VoiceAnnouncementService.instance = new VoiceAnnouncementService();
    }
    return VoiceAnnouncementService.instance;
  }

  async speakAnnouncement(
    deviceName: string, 
    userName: string, 
    phoneNumber?: string,
    onDone?: () => void,
    onError?: (error: any) => void
  ): Promise<void> {
    if (this.isSpeaking) {
      await this.stopAnnouncement();
      return;
    }

    try {
      this.isSpeaking = true;
      
      // Create the announcement message
      const announcement = this.createAnnouncementMessage(deviceName, userName, phoneNumber);
      
      // Start vibration pattern
      Vibration.vibrate([500, 500], true);
      
      // Speak the announcement
      await Speech.speak(announcement, {
        language: 'en',
        pitch: 1.0,
        rate: 0.8,
        onDone: () => {
          this.isSpeaking = false;
          Vibration.cancel();
          onDone?.();
        },
        onError: (error) => {
          this.isSpeaking = false;
          Vibration.cancel();
          onError?.(error);
        },
        onStart: () => {
          console.log('🔊 Voice announcement started');
        },
        onStopped: () => {
          this.isSpeaking = false;
          Vibration.cancel();
        }
      });

    } catch (error) {
      this.isSpeaking = false;
      Vibration.cancel();
      console.error('❌ Voice announcement error:', error);
      throw error;
    }
  }

  async stopAnnouncement(): Promise<void> {
    try {
      Speech.stop();
      Vibration.cancel();
      this.isSpeaking = false;
      console.log('🛑 Voice announcement stopped');
    } catch (error) {
      console.error('❌ Stop announcement error:', error);
    }
  }

  isCurrentlySpeaking(): boolean {
    return this.isSpeaking;
  }

  private createAnnouncementMessage(
    deviceName: string, 
    userName: string, 
    phoneNumber?: string
  ): string {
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
    // Simple phone number formatting
    const cleaned = phoneNumber.replace(/\D/g, '');
    if (cleaned.length === 10) {
      return `(${cleaned.slice(0, 3)}) ${cleaned.slice(3, 6)}-${cleaned.slice(6)}`;
    }
    return phoneNumber;
  }

  // Method to play emergency siren sound along with voice
  async playEmergencyAlert(
    deviceName: string,
    userName: string,
    phoneNumber?: string
  ): Promise<void> {
    try {
      // Stop any existing sounds
      await this.stopAnnouncement();
      
      // Play siren sound first
      await this.playSirenSound();
      
      // Then speak the announcement after a short delay
      setTimeout(() => {
        this.speakAnnouncement(deviceName, userName, phoneNumber, () => {
          // Stop siren when announcement is done
          this.stopSirenSound();
        });
      }, 2000);

    } catch (error) {
      console.error('❌ Emergency alert error:', error);
    }
  }

  private async playSirenSound(): Promise<void> {
    try {
      // Stop any existing sound
      if (this.sound) {
        await this.sound.unloadAsync();
        this.sound = null;
      }

      // For now, we'll use a system sound or you can add your own siren file
      console.log('🔊 Siren sound would play here');
      
      // You can add your own siren.mp3 file and use:
      // const { sound } = await Audio.Sound.createAsync(
      //   require('../../assets/sounds/siren.mp3')
      // );
      // this.sound = sound;
      // await sound.playAsync();
      
    } catch (error) {
      console.error('❌ Siren sound error:', error);
    }
  }

  private async stopSirenSound(): Promise<void> {
    try {
      if (this.sound) {
        await this.sound.stopAsync();
        await this.sound.unloadAsync();
        this.sound = null;
      }
    } catch (error) {
      console.error('❌ Stop siren error:', error);
    }
  }
}

export default VoiceAnnouncementService.getInstance();