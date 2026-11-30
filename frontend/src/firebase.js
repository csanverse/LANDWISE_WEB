import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'

const firebaseConfig = {
  apiKey: "AIzaSyA0p9hRzJBjM_Db21WvHBZ1V8dGwZAXLJA",
  authDomain: "landwise-app.firebaseapp.com",
  projectId: "landwise-app",
  storageBucket: "landwise-app.firebasestorage.app",
  messagingSenderId: "891429631799",
  appId: "1:891429631799:web:b9024ff647b850a9478cb2"
};

const app = initializeApp(firebaseConfig)

export const auth = getAuth(app)
export default app