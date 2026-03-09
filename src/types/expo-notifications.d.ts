declare module 'expo-notifications' {
  export interface NotificationHandler {
    handleNotification: () => Promise<NotificationBehavior>;
  }

  export interface NotificationBehavior {
    shouldShowAlert: boolean;
    shouldPlaySound: boolean;
    shouldSetBadge: boolean;
    shouldShowBanner?: boolean;
    shouldShowList?: boolean;
  }

  export interface NotificationPermissionsStatus {
    status: 'granted' | 'denied' | 'undetermined';
    granted: boolean;
    expires: 'never' | number;
  }

  export interface NotificationContent {
    title?: string;
    subtitle?: string;
    body?: string;
    data?: any;
    sound?: boolean | string;
    priority?: 'default' | 'normal' | 'high';
    vibrate?: number[] | undefined;
    categoryId?: string;
  }

  export interface NotificationRequestInput {
    identifier?: string;
    content: NotificationContent;
    trigger: null | any;
  }

  export function getPermissionsAsync(): Promise<NotificationPermissionsStatus>;
  export function requestPermissionsAsync(): Promise<NotificationPermissionsStatus>;
  export function setNotificationHandler(handler: NotificationHandler): void;
  export function scheduleNotificationAsync(request: NotificationRequestInput): Promise<string>;
  export function dismissAllNotificationsAsync(): Promise<void>;
}