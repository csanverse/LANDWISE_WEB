import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth'
import { auth } from '../firebase'
import { useAuth } from '../context/AuthContext'
import './Login.css'
import './Auth.css'

const MIN_PASSWORD_LENGTH = 8

function LoginFirebase() {
  const [mode, setMode] = useState('login') // 'login' | 'register'
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadingType, setLoadingType] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [successMessage, setSuccessMessage] = useState('')

  const navigate = useNavigate()
  const location = useLocation()
  const { user, loading: authLoading } = useAuth()

  const redirectTo = location.state?.from || '/dashboard'
  const isRegister = mode === 'register'

  // Pengguna terdaftar yang sudah login tidak perlu berada di halaman ini
  useEffect(() => {
    if (!authLoading && user && !user.isGuest) {
      navigate(redirectTo, { replace: true })
    }
  }, [authLoading, user, navigate, redirectTo])

  // Pesan error Firebase
  function getFirebaseError(error) {
    const messages = {
      'auth/invalid-email': 'Format email tidak valid.',
      'auth/user-not-found': 'Akun tidak ditemukan.',
      'auth/wrong-password': 'Password yang dimasukkan salah.',
      'auth/invalid-credential': 'Email atau password salah.',
      'auth/user-disabled': 'Akun ini telah dinonaktifkan.',
      'auth/too-many-requests': 'Terlalu banyak percobaan. Silakan coba lagi nanti.',
      'auth/network-request-failed': 'Koneksi internet bermasalah.',
      'auth/operation-not-allowed':
        'Metode autentikasi belum diaktifkan di Firebase Console.',
      'auth/email-already-in-use': 'Email sudah terdaftar. Silakan masuk.',
      'auth/weak-password': 'Password terlalu lemah.',
      'auth/configuration-not-found':
        'Konfigurasi autentikasi Firebase belum lengkap.',
    }

    return messages[error.code] ||
      `${error.code || 'auth/unknown'}: ${error.message || 'Terjadi kesalahan.'}`
  }

  function switchMode(nextMode) {
    if (loading || nextMode === mode) return

    setMode(nextMode)
    setErrorMessage('')
    setSuccessMessage('')
    setPassword('')
    setConfirmPassword('')
    setShowPassword(false)
  }

  // Masuk dengan email dan password
  async function handleLogin() {
    setLoading(true)
    setLoadingType('login')

    try {
      const result = await signInWithEmailAndPassword(
        auth,
        email.trim(),
        password
      )

      const firebaseUser = result.user

      // Email harus sudah diverifikasi
      if (!firebaseUser.emailVerified) {
        try {
          await sendEmailVerification(firebaseUser)
        } catch (verificationError) {
          console.error('Verification error:', verificationError)
        }

        await signOut(auth)

        setErrorMessage(
          'Email belum diverifikasi. Link verifikasi telah dikirim ulang, silakan cek email Anda.'
        )

        return
      }

      navigate(redirectTo, { replace: true })
    } catch (error) {
      console.error('Login Firebase error:', error)
      setErrorMessage(getFirebaseError(error))
    } finally {
      setLoading(false)
      setLoadingType('')
    }
  }

  // Mendaftarkan akun baru
  async function handleRegister() {
    if (name.trim().length < 2) {
      setErrorMessage('Nama lengkap minimal 2 karakter.')
      return
    }

    if (password.length < MIN_PASSWORD_LENGTH) {
      setErrorMessage(
        `Password minimal ${MIN_PASSWORD_LENGTH} karakter.`
      )
      return
    }

    if (password !== confirmPassword) {
      setErrorMessage('Konfirmasi password tidak sama.')
      return
    }

    setLoading(true)
    setLoadingType('register')

    try {
      const result = await createUserWithEmailAndPassword(
        auth,
        email.trim(),
        password
      )

      await updateProfile(result.user, { displayName: name.trim() })
      await sendEmailVerification(result.user)

      // Pengguna masuk setelah email diverifikasi
      await signOut(auth)

      const registeredEmail = email.trim()

      setMode('login')
      setName('')
      setPassword('')
      setConfirmPassword('')
      setShowPassword(false)
      setSuccessMessage(
        `Akun berhasil dibuat. Link verifikasi telah dikirim ke ${registeredEmail}. Verifikasi email terlebih dahulu, lalu masuk.`
      )
    } catch (error) {
      console.error('Register Firebase error:', error)
      setErrorMessage(getFirebaseError(error))
    } finally {
      setLoading(false)
      setLoadingType('')
    }
  }

  function handleSubmit(event) {
    event.preventDefault()

    if (loading) return

    setErrorMessage('')
    setSuccessMessage('')

    if (isRegister) {
      handleRegister()
    } else {
      handleLogin()
    }
  }

  // Masuk sebagai Guest
  async function handleGuestLogin() {
    if (loading) return

    setLoading(true)
    setLoadingType('guest')
    setErrorMessage('')
    setSuccessMessage('')

    try {
      await signInAnonymously(auth)

      navigate('/dashboard', { replace: true })
    } catch (error) {
      console.error('Guest Firebase error:', error)
      setErrorMessage(getFirebaseError(error))
    } finally {
      setLoading(false)
      setLoadingType('')
    }
  }

  function submitLabel() {
    if (loadingType === 'login') return 'Memproses Login...'
    if (loadingType === 'register') return 'Membuat Akun...'

    return isRegister ? 'Daftar Sekarang' : 'Masuk'
  }

  return (
    <main className="login-page">
      {/* LEFT VISUAL */}
      <section className="login-visual">
        <Link to="/" className="login-brand">
          <span className="login-brand-icon">L</span>
          <span>
            <strong>LANDWISE</strong>
            <small>Land Information System</small>
          </span>
        </Link>

        <div className="login-visual-content">
          <span className="login-eyebrow">
            LAND INFORMATION & SPATIAL WEB SYSTEM
          </span>

          <h1>
            Informasi Pertanahan
            <br />
            dalam Satu
            <br />
            <span>Platform Terintegrasi.</span>
          </h1>

          <p>
            Akses informasi pertanahan dan perpajakan melalui sistem
            informasi berbasis geospasial.
          </p>

          <div className="login-visual-decoration">
            <div className="login-map-shape shape-one"></div>
            <div className="login-map-shape shape-two"></div>
            <div className="login-map-shape shape-three"></div>
            <div className="login-map-shape shape-four"></div>
            <div className="login-map-shape shape-five"></div>
          </div>
        </div>

        <span className="login-visual-footer">
          © 2026 LANDWISE · Land Information and Spatial Web System
        </span>
      </section>

      {/* RIGHT FORM */}
      <section className="login-form-section">
        <Link to="/" className="login-back-link">
          ← Kembali ke Beranda
        </Link>

        <div className="login-form-wrapper">
          <span className="section-eyebrow">
            {isRegister ? 'AKUN BARU' : 'SELAMAT DATANG'}
          </span>

          <h2>{isRegister ? 'Daftar ke LANDWISE' : 'Masuk ke LANDWISE'}</h2>

          <p className="login-description">
            {isRegister
              ? 'Buat akun untuk mengakses Data Pertanahan, Data Perpajakan, dan Analisis Spasial.'
              : 'Silakan masuk menggunakan akun yang telah terdaftar.'}
          </p>

          <div className="login-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={!isRegister}
              className={`login-tab ${!isRegister ? 'active' : ''}`}
              onClick={() => switchMode('login')}
              disabled={loading}
            >
              Masuk
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={isRegister}
              className={`login-tab ${isRegister ? 'active' : ''}`}
              onClick={() => switchMode('register')}
              disabled={loading}
            >
              Daftar
            </button>
          </div>

          <form onSubmit={handleSubmit} className="login-form">
            {isRegister && (
              <>
                <label htmlFor="name">Nama Lengkap</label>

                <input
                  id="name"
                  type="text"
                  placeholder="Masukkan nama lengkap"
                  autoComplete="name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  disabled={loading}
                  required
                />
              </>
            )}

            <label htmlFor="email">Email</label>

            <input
              id="email"
              type="email"
              placeholder="Masukkan alamat email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={loading}
              required
            />

            <label htmlFor="password">Password</label>

            <div className="password-input-wrapper">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                placeholder={
                  isRegister
                    ? `Minimal ${MIN_PASSWORD_LENGTH} karakter`
                    : 'Masukkan password'
                }
                autoComplete={
                  isRegister ? 'new-password' : 'current-password'
                }
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={loading}
                required
              />

              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword(!showPassword)}
                disabled={loading}
              >
                {showPassword ? 'Sembunyikan' : 'Lihat'}
              </button>
            </div>

            {isRegister && (
              <>
                <label htmlFor="confirmPassword">Konfirmasi Password</label>

                <input
                  id="confirmPassword"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Ulangi password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) =>
                    setConfirmPassword(event.target.value)
                  }
                  disabled={loading}
                  required
                />
              </>
            )}

            {errorMessage && (
              <p className="login-error-message" role="alert">
                {errorMessage}
              </p>
            )}

            {successMessage && (
              <p className="login-success-message" role="status">
                {successMessage}
              </p>
            )}

            <button
              type="submit"
              className="login-submit-button"
              disabled={loading}
            >
              {submitLabel()}
              <span>→</span>
            </button>
          </form>

          <div className="login-divider">
            <span>ATAU</span>
          </div>

          <button
            type="button"
            className="login-guest-button"
            onClick={handleGuestLogin}
            disabled={loading}
          >
            {loadingType === 'guest'
              ? 'Memproses Guest...'
              : 'Log In as Guest'}
            <span>→</span>
          </button>

          <div className="login-security-note">
            <span>◈</span>
            <p>
              Guest hanya dapat melihat Dashboard dan Peta Persil. Data
              Pertanahan, Data Perpajakan, dan Analisis Spasial
              memerlukan akun yang sudah login.
            </p>
          </div>
        </div>

        <p className="login-bottom-note">
          LANDWISE — Land Information and Spatial Web System
        </p>
      </section>
    </main>
  )
}

export default LoginFirebase
