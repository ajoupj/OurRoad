import { Platform } from 'react-native';

export const usesDirectNativeApi = Platform.OS === 'android' || Platform.OS === 'ios';
