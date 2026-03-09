# Security App Features Testing

## 1. Test Background Service Features
```bash
# Verify background service initialization
npm run test:background

# Test location tracking
npm run test:location

# Test emergency tracking mode
npm run test:emergency
```

## 2. Test Remote Control Features
```bash
# Test remote ringing
npm run test:ring

# Test remote locking
npm run test:lock

# Test unlock code system
npm run test:unlock
```

## 3. Test Native Features
```bash
# Test overlay permissions
npm run test:overlay

# Test notification system
npm run test:notifications

# Test vibration patterns
npm run test:vibrate
```

## 4. Performance Testing
```bash
# Test battery consumption
npm run test:battery

# Test location accuracy
npm run test:accuracy

# Test background task reliability
npm run test:reliability
```

## 5. Security Testing
```bash
# Test data encryption
npm run test:security

# Test authentication system
npm run test:auth

# Test permissions system
npm run test:permissions
```

## Known Issues and Limitations

1. Background processing limitations on iOS:
   - Limited background execution time
   - No true background services
   - Must use push notifications for wake-ups

2. Android considerations:
   - Need to request overlay permissions
   - Battery optimization may affect tracking
   - Different behavior across manufacturers

3. Battery usage:
   - High frequency tracking impacts battery life
   - Emergency mode increases consumption
   - Recommend power saving options

4. Security considerations:
   - IMEI access requires permissions
   - Root detection recommended
   - Secure storage for unlock codes

## Testing Notes

1. Always test on both iOS and Android
2. Verify background behavior after:
   - App force close
   - Device restart
   - Low battery conditions
3. Test unlock code persistence
4. Verify location tracking accuracy
5. Check notification reliability