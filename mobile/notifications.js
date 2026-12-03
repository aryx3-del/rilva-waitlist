import Constants from 'expo-constants';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const key = 'rilva:notification-device';
export const supportsPush = Constants.executionEnvironment !== 'storeClient' && Platform.OS !== 'web';
let notifications;
let deviceOperation = Promise.resolve();
const signingOut = new Set();
const serial = job => { const result = deviceOperation.then(job); deviceOperation = result.catch(() => {}); return result; };
export const activateNotificationSession = uid => signingOut.delete(uid);
export function disconnectNotificationSession(call, uid) { signingOut.add(uid); return unregisterNotifications(call, uid); }
export async function notificationModule() {
  if (!supportsPush) throw new Error('Push notifications need an installed Rilva development build. Chat still works in Expo Go.');
  notifications ||= await import('expo-notifications');
  return notifications;
}

export function registerNotifications(call, uid, requestPermission = false) {
  return serial(() => registerDevice(call, uid, requestPermission));
}
async function registerDevice(call, uid, requestPermission) {
  if (signingOut.has(uid)) return false;
  const projectId = Constants.expoConfig?.extra?.eas?.projectId || Constants.easConfig?.projectId;
  if (!projectId) throw new Error('Notifications are waiting for Rilva’s EAS project setup.');
  const module = await notificationModule();
  if (Platform.OS === 'android') {
    try {
      await module.setNotificationChannelAsync('connections', {
        name: 'Messages and matches',
        description: 'New messages and mutual matches on Rilva',
        groupId: 'rilva-connections',
        importance: module.AndroidImportance.HIGH,
        sound: 'default',
        vibrationPattern: [0, 250, 250, 250],
        enableVibrate: true,
        enableLights: false,
        showBadge: true,
        lockscreenVisibility: module.AndroidNotificationVisibility.PRIVATE,
      });
    } catch (error) {
      console.error('Rilva notification setup failed at Android channel creation:', error);
      throw new Error('Android could not set up message notifications. Restart Rilva and try again. If it repeats, share the notification error from the development terminal.');
    }
  }
  let permission = await module.getPermissionsAsync();
  if (permission.status !== 'granted' && requestPermission) permission = await module.requestPermissionsAsync();
  if (permission.status !== 'granted') {
    await unregisterDevice(call, uid);
    if (requestPermission) throw new Error('Notifications are off. You can allow them in your phone settings.');
    return false;
  }
  const token = (await module.getExpoPushTokenAsync({ projectId })).data;
  if (signingOut.has(uid)) return false;
  // Persist before registration so a partial failure can still be cleaned up
  // before sign-out on a shared device.
  await AsyncStorage.setItem(key, JSON.stringify({ uid, token }));
  await call('registerPushDevice', { token, platform: Platform.OS });
  return true;
}

export function unregisterNotifications(call, uid) { return serial(() => unregisterDevice(call, uid)); }
async function unregisterDevice(call, uid) {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return;
  const saved = JSON.parse(raw);
  if (saved.uid !== uid) return;
  await call('unregisterPushDevice', { token: saved.token });
  await AsyncStorage.removeItem(key);
}
