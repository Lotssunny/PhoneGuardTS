// src/screens/main/TrackingScreen.tsx
import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Dimensions,
  ScrollView,
  Animated,
  StatusBar,
  Platform,
} from 'react-native';
import { StackNavigationProp } from '@react-navigation/stack';
import { auth, db } from '../../config/firebase';
import { collection, onSnapshot, updateDoc, doc } from 'firebase/firestore';
import * as Location from 'expo-location';
import { Audio } from 'expo-av';
import DeviceManager from '../../services/DeviceManager';
import { MainScreenProps } from '../../types/navigation';
import { WebView } from 'react-native-webview';

import { LinearGradient } from 'expo-linear-gradient';

const { width, height } = Dimensions.get('window');

// Simple Props interface (keeps parsing unambiguous)
interface Props {
  navigation: any;
  route: any;
}

interface DeviceData {
  id: string;
  name: string;
  lastLocation?: { latitude: number; longitude: number; timestamp: string };
  isOnline: boolean;
  batteryLevel?: number;
}

interface MapRegion {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

interface DistanceInfo {
  meters: number;
  kilometers: number;
  centimeters: number;
  millimeters: number;
  feet: number;
  miles: number;
  walkingTime: string;
  cyclingTime: string;
  drivingTime: string;
  formatted: string;
}

const TrackingScreen: React.FC<Props> = ({ navigation, route }) => {
  const { deviceId } = route.params;
  const [targetDevice, setTargetDevice] = useState<DeviceData | null>(null);
  const [currentLocation, setCurrentLocation] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [distance, setDistance] = useState<DistanceInfo | null>(null);
  const [mapRegion, setMapRegion] = useState<MapRegion | null>(null);
  const [routeCoordinates, setRouteCoordinates] = useState<any[]>([]);
  const [fadeAnim] = useState(new Animated.Value(0));
  const [pulseAnim] = useState(new Animated.Value(1));
  const [scaleAnim] = useState(new Animated.Value(0.9));
  const [slideAnim] = useState(new Animated.Value(30));
  const [isRinging, setIsRinging] = useState(false);
  const mapRef = useRef<any>(null);
  const ringTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Build a minimal Leaflet/OSM HTML payload for WebView on Android to avoid
  // depending on Google Play Services / API key. We post the coordinates into
  // the page so markers can be placed.
  const getAndroidMapHtml = (curr: any, target: any, route: any[]) => {
    const currStr = curr ? JSON.stringify(curr) : 'null';
    const targetStr = target && target.lastLocation ? JSON.stringify(target.lastLocation) : 'null';
    const routeStr = JSON.stringify(route || []);
    return `
      <!doctype html>
      <html>
      <head>
        <meta name="viewport" content="initial-scale=1.0, maximum-scale=1.0">
        <style>html,body,#map{height:100%;margin:0;padding:0}</style>
        <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
        <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
      </head>
      <body>
        <div id="map"></div>
        <script>
          const curr = ${currStr};
          const target = ${targetStr};
          const route = ${routeStr};
          const map = L.map('map');
          const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap contributors'
          }).addTo(map);

          if (curr) {
            const c = [curr.latitude, curr.longitude];
            L.marker(c).addTo(map).bindPopup('You').openPopup();
            map.setView(c, 13);
          }
          if (target) {
            const t = [target.latitude, target.longitude];
            L.marker(t, {icon: L.icon({iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png', iconSize:[25,41], iconAnchor:[12,41]})}).addTo(map).bindPopup('Target');
            if (!curr) map.setView(t, 13);
          }
          if (route && route.length > 0) {
            const latlngs = route.map(r => [r.latitude, r.longitude]);
            L.polyline(latlngs, {color: '#4A6BFF', weight:4}).addTo(map);
            map.fitBounds(latlngs, {padding:[40,40]});
          }
        </script>
      </body>
      </html>
    `;
  };

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (ringTimeoutRef.current) {
        clearTimeout(ringTimeoutRef.current);
      }
    };
  }, []);

  /* ----------------------- INITIALIZATION ----------------------- */
  useEffect(() => {
    initializeTracking();
  }, [deviceId]);

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 1000, useNativeDriver: true }),
      Animated.timing(slideAnim, { toValue: 0, duration: 800, useNativeDriver: true }),
      Animated.timing(scaleAnim, { toValue: 1, duration: 900, useNativeDriver: true }),
    ]).start();
  }, []);

  useEffect(() => {
    if (targetDevice?.lastLocation) {
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.15, duration: 800, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
        ])
      ).start();

      if (currentLocation && targetDevice.lastLocation) {
        calculateRoute();
        fitMapToMarkers();
      }
    }
  }, [targetDevice?.lastLocation, currentLocation]);

  // Listen for ring status from target device
  useEffect(() => {
    if (!auth.currentUser || !deviceId) return;

    const deviceRef = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
    const unsubscribe = onSnapshot(deviceRef, (doc) => {
      const data = doc.data();
      if (data) {
        // Update ring status based on target device's state
        setIsRinging(data.ring === true);
        
        // If ring was turned off, clear any timeout
        if (data.ring === false && ringTimeoutRef.current) {
          clearTimeout(ringTimeoutRef.current);
          ringTimeoutRef.current = null;
        }
      }
    });

    return () => unsubscribe();
  }, [deviceId]);

  const initializeTracking = async () => {
    setLoading(true);
    await getCurrentLocation();
    setupDeviceListener();
    setLoading(false);
  };

  /* ----------------------- LOCATION ----------------------- */
  const getCurrentLocation = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission denied', 'Location permission is required');
        return;
      }

      const location = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.BestForNavigation,
      });

      const newLoc = {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        accuracy: location.coords.accuracy,
      };
      setCurrentLocation(newLoc);
      setMapRegion({
        latitude: newLoc.latitude,
        longitude: newLoc.longitude,
        latitudeDelta: 0.0922,
        longitudeDelta: 0.0421,
      });
    } catch {
      const fallback = { latitude: -29.31, longitude: 27.48, accuracy: 100 };
      setCurrentLocation(fallback);
      setMapRegion({
        latitude: fallback.latitude,
        longitude: fallback.longitude,
        latitudeDelta: 0.0922,
        longitudeDelta: 0.0421,
      });
    }
  };

  const setupDeviceListener = () => {
    if (!auth.currentUser) return;
    const ref = collection(db, 'users', auth.currentUser.uid, 'devices');
    return onSnapshot(ref, snap => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() })) as DeviceData[];
      const target = list.find(d => d.id === deviceId);
      setTargetDevice(target ?? null);

      if (target?.lastLocation && currentLocation) {
        const distanceInfo = calculateAccurateDistance(
          currentLocation.latitude,
          currentLocation.longitude,
          target.lastLocation.latitude,
          target.lastLocation.longitude
        );
        setDistance(distanceInfo);
      }
    });
  };

  /* ----------------------- ACCURATE DISTANCE CALCULATION ----------------------- */
  const calculateAccurateDistance = (lat1: number, lon1: number, lat2: number, lon2: number): DistanceInfo => {
    // Earth's radius in meters (WGS84 ellipsoid)
    const R = 6378137; // meters
    
    // Convert degrees to radians
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (lon2 - lon1) * Math.PI / 180;

    // Haversine formula for great-circle distance
    const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) +
              Math.cos(φ1) * Math.cos(φ2) *
              Math.sin(Δλ/2) * Math.sin(Δλ/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    
    // Distance in meters
    const meters = R * c;

    // Calculate all units
    const kilometers = meters / 1000;
    const centimeters = meters * 100;
    const millimeters = meters * 1000;
    const feet = meters * 3.28084;
    const miles = meters * 0.000621371;

    // Calculate travel times
    const walkingTime = calculateTravelTime(meters, 1.4); // 1.4 m/s walking speed
    const cyclingTime = calculateTravelTime(meters, 4.2); // 4.2 m/s cycling speed (~15 km/h)
    const drivingTime = calculateTravelTime(meters, 13.9); // 13.9 m/s driving speed (~50 km/h)

    // Format the distance appropriately based on size
    let formatted: string;
    if (meters < 1) {
      formatted = `${Math.round(centimeters)} cm`;
    } else if (meters < 1000) {
      formatted = `${Math.round(meters)} m`;
    } else {
      formatted = `${kilometers.toFixed(2)} km`;
    }

    return {
      meters: Math.round(meters * 100) / 100, // Round to 2 decimal places
      kilometers: Math.round(kilometers * 100) / 100,
      centimeters: Math.round(centimeters * 100) / 100,
      millimeters: Math.round(millimeters * 100) / 100,
      feet: Math.round(feet * 100) / 100,
      miles: Math.round(miles * 100) / 100,
      walkingTime,
      cyclingTime,
      drivingTime,
      formatted
    };
  };

  const calculateTravelTime = (distanceMeters: number, speedMetersPerSecond: number): string => {
    if (distanceMeters <= 0) return '0 min';
    
    const seconds = distanceMeters / speedMetersPerSecond;
    const minutes = Math.ceil(seconds / 60);
    
    if (minutes < 60) {
      return `${minutes} min`;
    } else {
      const hours = Math.floor(minutes / 60);
      const remainingMinutes = minutes % 60;
      return `${hours}h ${remainingMinutes}m`;
    }
  };

  /* ----------------------- MAP & ROUTE ----------------------- */
  const calculateRoute = () => {
    if (!currentLocation || !targetDevice?.lastLocation) return;
    const line = [
      { latitude: currentLocation.latitude, longitude: currentLocation.longitude },
      { latitude: targetDevice.lastLocation.latitude, longitude: targetDevice.lastLocation.longitude },
    ];
    setRouteCoordinates(line);
  };

  const fitMapToMarkers = () => {
    if (!currentLocation || !targetDevice?.lastLocation || !mapRef.current) return;
    const coords = [
      { latitude: currentLocation.latitude, longitude: currentLocation.longitude },
      { latitude: targetDevice.lastLocation.latitude, longitude: targetDevice.lastLocation.longitude },
    ];
    mapRef.current.fitToCoordinates(coords, {
      edgePadding: { top: 80, right: 80, bottom: 80, left: 80 },
      animated: true,
    });
  };

  /* ----------------------- COMMANDS ----------------------- */
  const handleRingDevice = async () => {
    if (!auth.currentUser) return;
    
    try {
      console.log('🔔 Sending ring command to device:', deviceId);
      
      const ref = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
      await updateDoc(ref, { 
        ring: true, 
        lastRingCommand: new Date().toISOString(),
        ringDuration: 30000 // 30 seconds
      });
      
      // Set local state to show ringing status
      setIsRinging(true);
      
      Alert.alert(
        '🔔 Ring Command Sent', 
        'The target device will start ringing for 30 seconds.',
        [
          { 
            text: 'Stop Ringing', 
            onPress: handleStopRinging
          },
          {
            text: 'OK',
            style: 'default'
          }
        ]
      );
      
      // Auto-reset after 30 seconds (this is just for UI - the device should handle its own timing)
      ringTimeoutRef.current = setTimeout(() => {
        setIsRinging(false);
      }, 30000);
      
    } catch (error) {
      console.log('Error sending ring command:', error);
      Alert.alert('Error', 'Failed to send ring command');
    }
  };

  const handleStopRinging = async () => {
    if (!auth.currentUser) return;
    
    try {
      console.log('🛑 Sending stop ring command to device:', deviceId);
      
      const ref = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
      await updateDoc(ref, { 
        ring: false,
        lastRingCommand: new Date().toISOString()
      });
      
      // Clear timeout and reset state
      if (ringTimeoutRef.current) {
        clearTimeout(ringTimeoutRef.current);
        ringTimeoutRef.current = null;
      }
      
      setIsRinging(false);
      Alert.alert('Stopped', 'Ring command cancelled');
      
    } catch (error) {
      console.log('Error stopping ring command:', error);
      Alert.alert('Error', 'Failed to stop ringing');
    }
  };

  const handleLockDevice = () => {
    Alert.alert('Lock Device', 'Lock the target device?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Lock',
        style: 'destructive',
        onPress: async () => {
          if (!auth.currentUser) return;
          const ref = doc(db, 'users', auth.currentUser.uid, 'devices', deviceId);
          await updateDoc(ref, { 
            lock: true, 
            lastLockCommand: new Date().toISOString() 
          });
          Alert.alert('Locked', 'Device has been locked');
        },
      },
    ]);
  };

  const handleSetTrackingMode = async (mode: 'normal' | 'lost' | 'critical') => {
    await DeviceManager.setTrackingMode(deviceId, mode);
    Alert.alert('Mode Updated', `Tracking mode: ${mode}`);
  };

  const handleRefreshLocation = async () => {
    setLoading(true);
    await getCurrentLocation();
    setLoading(false);
  };

  /* ----------------------- LOADING SCREEN ----------------------- */
  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <StatusBar barStyle="light-content" backgroundColor="#0A0F24" />
        <LinearGradient colors={['#0A0F24', '#1A1F3E', '#2D3561']} style={StyleSheet.absoluteFill} />
        <Animated.View style={[styles.loadingOrb, styles.loadingOrb1, { transform: [{ scale: pulseAnim }] }]} />
        <Animated.View style={[styles.loadingOrb, styles.loadingOrb2, { transform: [{ scale: pulseAnim }] }]} />
        <Animated.View style={[styles.loadingOrb, styles.loadingOrb3, { transform: [{ scale: pulseAnim }] }]} />
        <View style={styles.loadingContent}>
          <Animated.View style={[styles.loadingLogo, { transform: [{ scale: pulseAnim }] }]}>
            <Text style={styles.loadingLogoText}>🎯</Text>
          </Animated.View>
          <ActivityIndicator size="large" color="#4A6BFF" />
          <Text style={styles.loadingText}>Initializing Live Tracking</Text>
          <Text style={styles.loadingSubtext}>Acquiring GPS signal…</Text>
        </View>
      </View>
    );
  }

  /* ----------------------- MAIN UI ----------------------- */
  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#0A0F24" />
      <LinearGradient colors={['#0A0F24', '#1A1F3E', '#2D3561']} style={StyleSheet.absoluteFill} />

      <View style={styles.backgroundOrbs}>
        <Animated.View style={[styles.orb, styles.orb1, { transform: [{ scale: pulseAnim }] }]} />
        <Animated.View style={[styles.orb, styles.orb2, { transform: [{ scale: pulseAnim }] }]} />
        <Animated.View style={[styles.orb, styles.orb3, { transform: [{ scale: pulseAnim }] }]} />
      </View>

      <Animated.View style={[styles.content, { opacity: fadeAnim, transform: [{ translateY: slideAnim }] }]}>
        <ScrollView showsVerticalScrollIndicator={false} style={styles.scrollView}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerTop}>
              <TouchableOpacity style={styles.backButton} onPress={() => navigation.goBack()}>
                <Text style={styles.backIcon}>←</Text>
              </TouchableOpacity>
              <View style={styles.logoContainer}>
                <Text style={styles.logoIcon}>🎯</Text>
              </View>
            </View>

            <View style={styles.headerContent}>
              <Text style={styles.title}>Live Tracking</Text>
              <Text style={styles.subtitle}>{targetDevice?.name ?? 'Target Device'}</Text>
            </View>

            {distance !== null && (
              <Animated.View style={[styles.distanceCard, { transform: [{ scale: scaleAnim }] }]}>
                <LinearGradient colors={['#4A6BFF', '#3B5BDB']} style={styles.distanceGradient}>
                  <Text style={styles.distanceValue}>{distance.formatted}</Text>
                  <Text style={styles.distanceLabel}>Straight-line distance</Text>
                  
                  {/* Travel Times */}
                  <View style={styles.travelTimes}>
                    <View style={styles.travelTimeRow}>
                      <Text style={styles.travelIcon}>🚶</Text>
                      <Text style={styles.travelText}>{distance.walkingTime}</Text>
                    </View>
                    <View style={styles.travelTimeRow}>
                      <Text style={styles.travelIcon}>🚴</Text>
                      <Text style={styles.travelText}>{distance.cyclingTime}</Text>
                    </View>
                    <View style={styles.travelTimeRow}>
                      <Text style={styles.travelIcon}>🚗</Text>
                      <Text style={styles.travelText}>{distance.drivingTime}</Text>
                    </View>
                  </View>
                </LinearGradient>
              </Animated.View>
            )}
          </View>

          {/* Detailed Distance Information */}
          {distance !== null && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Detailed Distance</Text>
              <View style={styles.distanceDetails}>
                <View style={styles.distanceRow}>
                  <Text style={styles.distanceUnit}>Meters:</Text>
                  <Text style={styles.distanceValueSmall}>{distance.meters.toFixed(2)} m</Text>
                </View>
                <View style={styles.distanceRow}>
                  <Text style={styles.distanceUnit}>Kilometers:</Text>
                  <Text style={styles.distanceValueSmall}>{distance.kilometers.toFixed(4)} km</Text>
                </View>
                <View style={styles.distanceRow}>
                  <Text style={styles.distanceUnit}>Centimeters:</Text>
                  <Text style={styles.distanceValueSmall}>{distance.centimeters.toFixed(0)} cm</Text>
                </View>
                <View style={styles.distanceRow}>
                  <Text style={styles.distanceUnit}>Feet:</Text>
                  <Text style={styles.distanceValueSmall}>{distance.feet.toFixed(2)} ft</Text>
                </View>
                <View style={styles.distanceRow}>
                  <Text style={styles.distanceUnit}>Miles:</Text>
                  <Text style={styles.distanceValueSmall}>{distance.miles.toFixed(4)} mi</Text>
                </View>
              </View>
            </View>
          )}

          {/* Map */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Live Tracking Map</Text>
            <View style={styles.mapContainer}>
           {mapRegion && (
             Platform.OS === 'android' ? (
               <WebView
                 originWhitelist={["*"]}
                 source={{ html: getAndroidMapHtml(currentLocation, targetDevice, routeCoordinates) }}
                 style={styles.map}
                 javaScriptEnabled={true}
                 domStorageEnabled={true}
               />
             ) : (
               <MapView
                 ref={mapRef}
                 style={styles.map}
                 region={mapRegion}
                 showsUserLocation
                 showsMyLocationButton={false}
                 showsCompass
                 zoomEnabled
                 scrollEnabled
                 rotateEnabled
                 loadingEnabled
                 loadingBackgroundColor="#0A0F24"
                 loadingIndicatorColor="#4A6BFF"
               >
                 {/* OpenStreetMap Tiles */}
                 <UrlTile
                   urlTemplate="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                   maximumZ={19}
                   flipY={false}
                   tileSize={256}
                 />

                 {/* Current Location Marker */}
                 {currentLocation && (
                   <Marker
                     coordinate={{ latitude: currentLocation.latitude, longitude: currentLocation.longitude }}
                     title="Your Location"
                     description="You are here"
                   >
                     <Animated.View style={[styles.marker, styles.currentMarker, { transform: [{ scale: pulseAnim }] }]}>
                       <Text style={styles.markerIcon}>📍</Text>
                     </Animated.View>
                   </Marker>
                 )}

                 {/* Target Device Marker */}
                 {targetDevice?.lastLocation && (
                   <Marker
                     coordinate={{
                       latitude: targetDevice.lastLocation.latitude,
                       longitude: targetDevice.lastLocation.longitude,
                     }}
                     title={targetDevice.name}
                     description="Target Device"
                   >
                     <Animated.View style={[styles.marker, styles.targetMarker, { transform: [{ scale: pulseAnim }] }]}>
                       <Text style={styles.markerIcon}>📱</Text>
                     </Animated.View>
                   </Marker>
                 )}

                 {/* Route Line */}
                 {routeCoordinates.length > 0 && (
                   <Polyline
                     coordinates={routeCoordinates}
                     strokeColor="#4A6BFF"
                     strokeWidth={5}
                     lineDashPattern={[15, 8]}
                     lineCap="round"
                   />
                 )}
               </MapView>
             )
           )}

              <View style={styles.mapControls}>
                <TouchableOpacity style={styles.mapControlButton} onPress={fitMapToMarkers}>
                  <LinearGradient colors={['#FFF', '#F8FAFC']} style={styles.mapControlGradient}>
                    <Text style={styles.mapControlText}>🎯</Text>
                  </LinearGradient>
                </TouchableOpacity>
                <TouchableOpacity style={styles.mapControlButton} onPress={handleRefreshLocation}>
                  <LinearGradient colors={['#FFF', '#F8FAFC']} style={styles.mapControlGradient}>
                    <Text style={styles.mapControlText}>🔄</Text>
                  </LinearGradient>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* Location Cards */}
          <View style={styles.locationSection}>
            <Text style={styles.sectionTitle}>Location Coordinates</Text>
            <View style={styles.locationGrid}>
              <Animated.View style={[styles.locationCard, { transform: [{ scale: scaleAnim }] }]}>
                <LinearGradient colors={['#1A1F3E', '#2D3561']} style={styles.locationCardGradient}>
                  <View style={styles.cardHeader}>
                    <View style={[styles.statusIndicator, styles.yourLocation]} />
                    <Text style={styles.cardTitle}>Your Location</Text>
                  </View>
                  {currentLocation ? (
                    <View style={styles.coordinates}>
                      <View style={styles.coordinateRow}>
                        <Text style={styles.coordinateLabel}>Lat:</Text>
                        <Text style={styles.coordinateValue}>{currentLocation.latitude.toFixed(6)}</Text>
                      </View>
                      <View style={styles.coordinateRow}>
                        <Text style={styles.coordinateLabel}>Lng:</Text>
                        <Text style={styles.coordinateValue}>{currentLocation.longitude.toFixed(6)}</Text>
                      </View>
                      {currentLocation.accuracy && (
                        <View style={styles.coordinateRow}>
                          <Text style={styles.coordinateLabel}>Acc:</Text>
                          <Text style={styles.coordinateValue}>±{Math.round(currentLocation.accuracy)}m</Text>
                        </View>
                      )}
                    </View>
                  ) : (
                    <Text style={styles.noData}>Location unavailable</Text>
                  )}
                </LinearGradient>
              </Animated.View>

              <Animated.View style={[styles.locationCard, styles.targetCard, { transform: [{ scale: pulseAnim }] }]}>
                <LinearGradient colors={['#2D3748', '#1A202C']} style={styles.locationCardGradient}>
                  <View style={styles.cardHeader}>
                    <Animated.View
                      style={[
                        styles.statusIndicator,
                        targetDevice?.isOnline ? styles.onlineStatus : styles.offlineStatus,
                        { transform: [{ scale: pulseAnim }] },
                      ]}
                    />
                    <Text style={styles.cardTitle}>Target Device</Text>
                  </View>
                  {targetDevice?.lastLocation ? (
                    <View style={styles.coordinates}>
                      <View style={styles.coordinateRow}>
                        <Text style={styles.coordinateLabel}>Lat:</Text>
                        <Text style={styles.coordinateValue}>{targetDevice.lastLocation.latitude.toFixed(6)}</Text>
                      </View>
                      <View style={styles.coordinateRow}>
                        <Text style={styles.coordinateLabel}>Lng:</Text>
                        <Text style={styles.coordinateValue}>{targetDevice.lastLocation.longitude.toFixed(6)}</Text>
                      </View>
                      <View style={styles.timestamp}>
                        <Text style={styles.timestampText}>
                          Updated: {new Date(targetDevice.lastLocation.timestamp).toLocaleTimeString()}
                        </Text>
                      </View>
                    </View>
                  ) : (
                    <Text style={styles.noData}>Waiting for location…</Text>
                  )}
                </LinearGradient>
              </Animated.View>
            </View>
          </View>

          {/* Emergency Actions */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Emergency Actions</Text>
            
            {/* Show stop button when ringing */}
            {isRinging ? (
              <TouchableOpacity 
                style={[styles.actionButton, styles.stopButton]} 
                onPress={handleStopRinging}
              >
                <View style={styles.actionContent}>
                  <Text style={styles.actionIcon}>🛑</Text>
                  <Text style={styles.actionText}>Stop Ringing</Text>
                  <Text style={styles.actionSubtext}>Cancel ring command</Text>
                </View>
              </TouchableOpacity>
            ) : (
              <View style={styles.quickActions}>
                <TouchableOpacity 
                  style={styles.actionButton} 
                  onPress={handleRingDevice} 
                  disabled={!targetDevice?.isOnline}
                >
                  <View style={styles.actionContent}>
                    <Text style={styles.actionIcon}>🔔</Text>
                    <Text style={styles.actionText}>
                      {targetDevice?.isOnline ? 'Ring Device' : 'Device Offline'}
                    </Text>
                    <Text style={styles.actionSubtext}>
                      {targetDevice?.isOnline ? 'Make target device ring' : 'Device is not connected'}
                    </Text>
                  </View>
                </TouchableOpacity>

                <TouchableOpacity 
                  style={styles.actionButton} 
                  onPress={handleLockDevice}
                  disabled={!targetDevice?.isOnline}
                >
                  <View style={styles.actionContent}>
                    <Text style={styles.actionIcon}>🔒</Text>
                    <Text style={styles.actionText}>
                      {targetDevice?.isOnline ? 'Lock Device' : 'Device Offline'}
                    </Text>
                    <Text style={styles.actionSubtext}>
                      {targetDevice?.isOnline ? 'Remote lock target device' : 'Device is not connected'}
                    </Text>
                  </View>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* Tracking Intensity */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Tracking Intensity</Text>
            <View style={styles.trackingModes}>
              <TouchableOpacity style={styles.modeButton} onPress={() => handleSetTrackingMode('normal')}>
                <View style={styles.modeContent}>
                  <Text style={styles.modeTitle}>Normal</Text>
                  <Text style={styles.modeDescription}>Standard frequency</Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity style={styles.modeButton} onPress={() => handleSetTrackingMode('lost')}>
                <View style={styles.modeContent}>
                  <Text style={styles.modeTitle}>Lost Mode</Text>
                  <Text style={styles.modeDescription}>Enhanced tracking</Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity style={styles.modeButton} onPress={() => handleSetTrackingMode('critical')}>
                <View style={styles.modeContent}>
                  <Text style={styles.modeTitle}>Critical</Text>
                  <Text style={styles.modeDescription}>Maximum frequency</Text>
                </View>
              </TouchableOpacity>
            </View>
          </View>

          {/* Device Info */}
          {targetDevice && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Device Details</Text>
              <View style={styles.deviceInfo}>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Name:</Text>
                  <Text style={styles.infoValue}>{targetDevice.name ?? 'Unknown'}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Status:</Text>
                  <View style={styles.statusBadge}>
                    <View style={[styles.statusDot, targetDevice.isOnline && styles.onlineDot]} />
                    <Text style={styles.statusText}>{targetDevice.isOnline ? 'Online' : 'Offline'}</Text>
                  </View>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Battery:</Text>
                  <Text style={styles.infoValue}>{targetDevice.batteryLevel ? `${targetDevice.batteryLevel}%` : 'Unknown'}</Text>
                </View>
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Last Seen:</Text>
                  <Text style={styles.infoValue}>
                    {targetDevice.lastLocation ? new Date(targetDevice.lastLocation.timestamp).toLocaleTimeString() : 'Never'}
                  </Text>
                </View>
              </View>
            </View>
          )}
        </ScrollView>
      </Animated.View>
    </View>
  );
};

/* ----------------------- STYLES ----------------------- */
const styles = StyleSheet.create({
  container: { 
    flex: 1, 
    backgroundColor: '#0A0F24' 
  },
  backgroundOrbs: { 
    ...StyleSheet.absoluteFillObject, 
    overflow: 'hidden' 
  },
  orb: { 
    position: 'absolute', 
    borderRadius: 500, 
    opacity: 0.12 
  },
  orb1: { 
    top: -150, 
    right: -100, 
    width: 400, 
    height: 400, 
    backgroundColor: '#4A6BFF' 
  },
  orb2: { 
    bottom: -200, 
    left: -150, 
    width: 500, 
    height: 500, 
    backgroundColor: '#56E39F' 
  },
  orb3: { 
    top: '35%', 
    right: -50, 
    width: 300, 
    height: 300, 
    backgroundColor: '#FF6BB8' 
  },
  content: { 
    flex: 1 
  },
  scrollView: { 
    flex: 1 
  },

  /* Loading */
  loadingContainer: { 
    flex: 1, 
    justifyContent: 'center', 
    alignItems: 'center' 
  },
  loadingOrb: { 
    position: 'absolute', 
    borderRadius: 500, 
    backgroundColor: 'rgba(74,107,255,0.15)' 
  },
  loadingOrb1: { 
    top: '25%', 
    left: '15%', 
    width: 180, 
    height: 180 
  },
  loadingOrb2: { 
    bottom: '25%', 
    right: '15%', 
    width: 220, 
    height: 220 
  },
  loadingOrb3: { 
    top: '45%', 
    left: '35%', 
    width: 140, 
    height: 140, 
    backgroundColor: 'rgba(86,227,159,0.12)' 
  },
  loadingContent: { 
    alignItems: 'center', 
    padding: 40 
  },
  loadingLogo: {
    width: 130,
    height: 130,
    borderRadius: 65,
    backgroundColor: 'rgba(74,107,255,0.2)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 32,
  },
  loadingLogoText: { 
    fontSize: 48, 
    color: '#FFF' 
  },
  loadingText: { 
    fontSize: 28, 
    fontWeight: '800', 
    color: '#FFF', 
    marginTop: 20, 
    textAlign: 'center' 
  },
  loadingSubtext: { 
    fontSize: 16, 
    color: '#94A3B8', 
    marginTop: 8, 
    textAlign: 'center' 
  },

  /* Header */
  header: { 
    paddingTop: height > 800 ? 80 : 60, 
    paddingHorizontal: 20, 
    paddingBottom: 20 
  },
  headerTop: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    justifyContent: 'space-between', 
    marginBottom: 16 
  },
  backButton: { 
    padding: 8 
  },
  backIcon: { 
    fontSize: 24, 
    color: '#FFF' 
  },
  logoContainer: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(255,107,184,0.2)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,107,184,0.3)',
  },
  logoIcon: { 
    fontSize: 28, 
    color: '#FFF' 
  },
  headerContent: { 
    marginBottom: 24 
  },
  title: { 
    fontSize: 32, 
    fontWeight: '900', 
    color: '#FFF', 
    letterSpacing: -1, 
    marginBottom: 4 
  },
  subtitle: { 
    fontSize: 16, 
    color: '#A5B4FC', 
    fontWeight: '600' 
  },
  distanceCard: { 
    borderRadius: 24, 
    overflow: 'hidden', 
    elevation: 8 
  },
  distanceGradient: { 
    padding: 24, 
    alignItems: 'center' 
  },
  distanceValue: { 
    fontSize: 32, 
    fontWeight: '900', 
    color: '#FFF', 
    marginBottom: 8 
  },
  distanceLabel: { 
    fontSize: 16, 
    color: '#E0E7FF', 
    fontWeight: '700',
    marginBottom: 16
  },
  travelTimes: {
    width: '100%',
    gap: 8
  },
  travelTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12
  },
  travelIcon: {
    fontSize: 16
  },
  travelText: {
    fontSize: 14,
    color: '#E0E7FF',
    fontWeight: '600'
  },

  /* Distance Details */
  distanceDetails: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  distanceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.1)'
  },
  distanceUnit: {
    fontSize: 14,
    color: '#A5B4FC',
    fontWeight: '600'
  },
  distanceValueSmall: {
    fontSize: 14,
    color: '#FFF',
    fontWeight: '700',
    fontFamily: 'monospace'
  },

  /* Sections */
  section: { 
    padding: 20, 
    paddingTop: 10 
  },
  sectionTitle: { 
    fontSize: 22, 
    fontWeight: '800', 
    color: '#FFF', 
    marginBottom: 20 
  },

  /* Map */
  mapContainer: {
    height: 340,
    borderRadius: 28,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    position: 'relative',
    elevation: 8,
  },
  map: { 
    width: '100%', 
    height: '100%' 
  },
  marker: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFF',
    borderWidth: 3,
    elevation: 4,
  },
  currentMarker: { 
    backgroundColor: '#4A6BFF', 
    borderColor: '#3B5BDB' 
  },
  targetMarker: { 
    backgroundColor: '#2D3748', 
    borderColor: '#1A202C' 
  },
  markerIcon: { 
    fontSize: 20, 
    color: '#FFF' 
  },
  mapControls: { 
    position: 'absolute', 
    top: 20, 
    right: 20, 
    gap: 12 
  },
  mapControlButton: { 
    width: 52, 
    height: 52, 
    borderRadius: 26, 
    overflow: 'hidden', 
    elevation: 6 
  },
  mapControlGradient: { 
    flex: 1, 
    justifyContent: 'center', 
    alignItems: 'center' 
  },
  mapControlText: { 
    fontSize: 20, 
    color: '#111' 
  },

  /* Location Cards */
  locationSection: { 
    padding: 20, 
    paddingTop: 10 
  },
  locationGrid: { 
    gap: 16 
  },
  locationCard: { 
    borderRadius: 24, 
    overflow: 'hidden', 
    elevation: 8 
  },
  locationCardGradient: { 
    padding: 24 
  },
  targetCard: {},
  cardHeader: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    marginBottom: 20 
  },
  statusIndicator: { 
    width: 14, 
    height: 14, 
    borderRadius: 7, 
    marginRight: 14 
  },
  yourLocation: { 
    backgroundColor: '#4A6BFF' 
  },
  onlineStatus: { 
    backgroundColor: '#10B981' 
  },
  offlineStatus: { 
    backgroundColor: '#EF4444' 
  },
  cardTitle: { 
    fontSize: 18, 
    fontWeight: '800', 
    color: '#FFF' 
  },
  coordinates: { 
    gap: 12 
  },
  coordinateRow: { 
    flexDirection: 'row', 
    justifyContent: 'space-between', 
    alignItems: 'center' 
  },
  coordinateLabel: { 
    fontSize: 14, 
    color: '#A5B4FC', 
    fontWeight: '700', 
    textTransform: 'uppercase' 
  },
  coordinateValue: { 
    fontSize: 15, 
    color: '#FFF', 
    fontFamily: 'monospace', 
    fontWeight: '700' 
  },
  timestamp: { 
    marginTop: 16, 
    paddingTop: 16, 
    borderTopWidth: 1, 
    borderTopColor: 'rgba(255,255,255,0.15)' 
  },
  timestampText: { 
    fontSize: 12, 
    color: '#94A3B8', 
    fontStyle: 'italic', 
    textAlign: 'center' 
  },
  noData: { 
    fontSize: 15, 
    color: '#94A3B8', 
    fontStyle: 'italic', 
    textAlign: 'center' 
  },

  /* Emergency Actions */
  quickActions: { 
    flexDirection: 'row', 
    gap: 16 
  },
  actionButton: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.08)',
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  stopButton: {
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
    borderColor: 'rgba(239, 68, 68, 0.5)',
  },
  actionContent: { 
    alignItems: 'center' 
  },
  actionIcon: { 
    fontSize: 32, 
    marginBottom: 8, 
    color: '#FFF' 
  },
  actionText: { 
    fontSize: 16, 
    fontWeight: '700', 
    color: '#FFF', 
    marginBottom: 4 
  },
  actionSubtext: { 
    fontSize: 12, 
    color: '#94A3B8' 
  },

  /* Tracking Modes */
  trackingModes: { 
    gap: 16 
  },
  modeButton: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  modeContent: {},
  modeTitle: { 
    fontSize: 17, 
    fontWeight: '700', 
    color: '#FFF', 
    marginBottom: 4 
  },
  modeDescription: { 
    fontSize: 13, 
    color: '#94A3B8' 
  },

  /* Device Info */
  deviceInfo: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  infoRow: { 
    flexDirection: 'row', 
    justifyContent: 'space-between', 
    alignItems: 'center', 
    marginBottom: 16 
  },
  infoLabel: { 
    fontSize: 15, 
    color: '#A5B4FC', 
    fontWeight: '700' 
  },
  infoValue: { 
    fontSize: 16, 
    color: '#FFF', 
    fontWeight: '700' 
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.15)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  statusDot: { 
    width: 8, 
    height: 8, 
    borderRadius: 4, 
    backgroundColor: '#EF4444', 
    marginRight: 8 
  },
  onlineDot: { 
    backgroundColor: '#10B981' 
  },
  statusText: { 
    fontSize: 13, 
    color: '#FFF', 
    fontWeight: '700' 
  },
});

export default TrackingScreen;