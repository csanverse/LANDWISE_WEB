import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { onIdTokenChanged, signOut } from 'firebase/auth'
import { auth } from '../firebase'

const AuthContext = createContext(null)

// Mengubah user Firebase menjadi data sesi yang dipakai aplikasi
function buildSession(firebaseUser) {
  const isGuest = firebaseUser.isAnonymous

  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email || null,
    displayName:
      firebaseUser.displayName ||
      (isGuest ? 'Guest' : firebaseUser.email?.split('@')[0]) ||
      'Pengguna',
    isGuest,
    role: isGuest ? 'guest' : 'user',
  }
}

function clearStoredSession() {
  localStorage.removeItem('landwise_token')
  localStorage.removeItem('landwise_user')
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // onIdTokenChanged aktif saat login, logout, dan saat token diperbarui
    const unsubscribe = onIdTokenChanged(auth, async firebaseUser => {
      // Akun email yang belum diverifikasi dianggap belum login
      const isValid =
        firebaseUser &&
        (firebaseUser.isAnonymous || firebaseUser.emailVerified)

      if (!isValid) {
        clearStoredSession()
        setUser(null)
        setLoading(false)
        return
      }

      const session = buildSession(firebaseUser)

      localStorage.setItem('landwise_user', JSON.stringify(session))
      setUser(session)
      setLoading(false)

      try {
        const token = await firebaseUser.getIdToken()
        localStorage.setItem('landwise_token', token)
      } catch (error) {
        console.error('Gagal mengambil token:', error)
      }
    })

    return unsubscribe
  }, [])

  const logout = useCallback(async () => {
    await signOut(auth)
    clearStoredSession()
    setUser(null)
  }, [])

  const value = useMemo(
    () => ({
      user,
      loading,
      isGuest: Boolean(user?.isGuest),
      isMember: Boolean(user && !user.isGuest),
      logout,
    }),
    [user, loading, logout]
  )

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const context = useContext(AuthContext)

  if (!context) {
    throw new Error('useAuth harus dipakai di dalam AuthProvider')
  }

  return context
}
