import { NativeModules } from 'react-native';

interface OverlayModuleInterface {
  checkOverlayPermission(): Promise<boolean>;
  requestOverlayPermission(): Promise<void>;
  showLockScreen(): Promise<void>;
  hideLockScreen(): Promise<void>;
}

export const OverlayModule = NativeModules.OverlayModule as OverlayModuleInterface;