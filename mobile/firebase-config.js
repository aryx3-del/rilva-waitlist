import previewFirebase from './firebase-preview.json';

const preview = process.env.EXPO_PUBLIC_RILVA_VARIANT === 'preview';
export const backendOrigin = preview ? 'https://rilva-android-preview-9c1865.netlify.app' : 'https://rilva.date';
export const firebaseConfig = preview ? previewFirebase : {
  apiKey: 'AIzaSyAPZNI7cdJ7vVs66-6tvWJ0Duz84J_nh0w',
  authDomain: 'rilva-date.firebaseapp.com',
  projectId: 'rilva-date',
  storageBucket: 'rilva-date.firebasestorage.app',
  messagingSenderId: '210775323761',
  appId: '1:210775323761:web:73f96ad4b821d48f8a97d0',
  measurementId: 'G-889QYEXDFP',
};
