import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'br.com.prsmart.restaurantos',
  appName: 'RestaurantOS',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#000000'
  },
  ios: {
    backgroundColor: '#000000'
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 2000,
      backgroundColor: '#000000',
      showSpinner: false,
      androidScaleType: 'CENTER_CROP'
    }
  }
};

export default config;
