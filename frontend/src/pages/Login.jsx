
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  signInWithEmailAndPassword,
  signInAnonymously,
  sendEmailVerification,
  signOut,
} from 'firebase/auth'
import { auth } from '../firebase'
import './Login.css'

function Login() {
  const [showPassword, setShowPassword] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadingType, setLoadingType] = useState('')
  const [errorMessage, setErrorMessage] = useState('')

  const navigate = useNavigate()

  // Menyimpan sesi pengguna
  async function saveUserSession(user) {
    const token = await user.getIdToken(true)

    const userData = {
      uid: user.uid,
      email: user.email || null,
      displayName: user.displayName || (user.isAnonymous ? 'Guest' : null),
      isAnonymous: user.isAnonymous,
      role: user.isAnonymous ? 'guest' : 'user',
    }

    localStorage.setItem('landwise_token', token)
    localStorage.setItem('landwise_user', JSON.stringify(userData))

    return userData
  }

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
      'auth/email-already-in-use': 'Email sudah digunakan.',
      'auth/weak-password': 'Password terlalu lemah.',
      'auth/configuration-not-found':
        'Konfigurasi autentikasi Firebase belum lengkap.',
    }

    return messages[error.code] ||
      `${error.code || 'auth/unknown'}: ${error.message || 'Terjadi kesalahan.'}`
  }

  // Login menggunakan email dan password
  async function handleSubmit(event) {
    event.preventDefault()

    if (loading) return

    setLoading(true)
    setLoadingType('login')
    setErrorMessage('')

    try {
      const result = await signInWithEmailAndPassword(
        auth,
        email.trim(),
        password
      )

      const user = result.user

      // Memeriksa verifikasi email
      if (!user.emailVerified) {
        try {
          await sendEmailVerification(user)
        } catch (verificationError) {
          console.error('Verification error:', verificationError)
        }

        await signOut(auth)

        localStorage.removeItem('landwise_token')
        localStorage.removeItem('landwise_user')

        setErrorMessage(
          'Email belum diverifikasi. Silakan cek email untuk melakukan verifikasi.'
        )

        return
      }

      await saveUserSession(user)

      navigate('/dashboard', { replace: true })
    } catch (error) {
      console.error('Login Firebase error:', error)
      setErrorMessage(getFirebaseError(error))
    } finally {
      setLoading(false)
      setLoadingType('')
    }
  }

  // Login sebagai Guest
  async function handleGuestLogin() {
    if (loading) return

    setLoading(true)
    setLoadingType('guest')
    setErrorMessage('')

    try {
      const result = await signInAnonymously(auth)

      await saveUserSession(result.user)

      navigate('/dashboard', { replace: true })
    } catch (error) {
      console.error('Guest Firebase error:', error)
      setErrorMessage(getFirebaseError(error))
    } finally {
      setLoading(false)
      setLoadingType('')
    }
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
          <span className="section-eyebrow">SELAMAT DATANG</span>

          <h2>Masuk ke LANDWISE</h2>

          <p className="login-description">
            Silakan masuk menggunakan akun yang telah terdaftar.
          </p>

          <form onSubmit={handleSubmit} className="login-form">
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
                placeholder="Masukkan password"
                autoComplete="current-password"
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

            {errorMessage && (
              <p className="login-error-message" role="alert">
                {errorMessage}
              </p>
            )}

            <button
              type="submit"
              className="login-submit-button"
              disabled={loading}
            >
              {loadingType === 'login'
                ? 'Memproses Login...'
                : 'Daftar Sekarang'}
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
              Akses sistem dilindungi melalui autentikasi Firebase.
              Pengguna Guest hanya dapat mengakses informasi publik.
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

export default Login
