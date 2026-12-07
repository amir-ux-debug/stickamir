import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export interface GooglePopupResult {
  idToken: string;
  uid: string;
  email: string;
  displayName: string;
  user: User;
}

export function formatFirebaseAuthError(err: unknown): string {
  const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : '';
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before finishing.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in popup was opened. Please try again.';
    case 'auth/popup-blocked':
      return 'Popup was blocked by your browser. Please allow popups for this site and try again.';
    case 'auth/unauthorized-domain':
      return `Domain (${window.location.hostname}) is not authorized for Google Sign-In.`;
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is not enabled in Firebase Authentication.';
    case 'auth/network-request-failed':
      return 'Network error while connecting to Google Sign-In.';
    default:
      return err instanceof Error && err.message ? err.message : 'Google sign-in failed';
  }
}

export async function signInWithGooglePopup(): Promise<GooglePopupResult> {
  try {
    const credential = await signInWithPopup(auth, googleProvider);
    const idToken = await credential.user.getIdToken();
    return {
      idToken,
      uid: credential.user.uid,
      email: credential.user.email || '',
      displayName: credential.user.displayName || '',
      user: credential.user,
    };
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function signOutGoogle(): Promise<void> {
  await signOut(auth);
}
