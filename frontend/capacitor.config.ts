// Capacitor Native Android / iOS Bridge Configuration
// Install with: npm install @capacitor/core @capacitor/cli @capacitor/android
const config = {
  appId: 'in.ruralcare.app',
  appName: 'RuralCare',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: false,
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
