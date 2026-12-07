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

export async function signInWithGooglePopup(): Promise<GooglePopupResult> {
  const credential = await signInWithPopup(auth, googleProvider);
  const idToken = await credential.user.getIdToken();
  return {
    idToken,
    uid: credential.user.uid,
    email: credential.user.email || '',
    displayName: credential.user.displayName || '',
    user: credential.user,
  };
}

export async function signOutGoogle(): Promise<void> {
  await signOut(auth);
}
