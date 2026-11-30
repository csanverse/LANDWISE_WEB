import './LandIllustration.css'

function LandIllustration() {
  return (
    <div className="dashboard-panel land-view">
      <div className="panel-heading">
        <div>
          <span>ILUSTRASI PERTANAHAN</span>
          <h3>Batas dan Bidang Tanah</h3>
        </div>
        <span className="panel-tag">KADASTRAL</span>
      </div>

      <div className="land-view-map">
        <svg
          viewBox="0 0 480 320"
          preserveAspectRatio="xMidYMid slice"
          role="img"
          aria-label="Ilustrasi peta bidang tanah dengan satu bidang terpilih"
        >
          {/* garis kontur */}
          <g fill="none" stroke="#dbe7da" strokeWidth="1.5">
            <path d="M-10 70 C80 40 170 90 260 60 S420 30 490 62" />
            <path d="M-10 108 C90 80 180 126 270 98 S430 70 490 100" />
            <path d="M-10 300 C100 270 200 318 300 292 S440 270 490 292" />
          </g>

          {/* bidang di atas jalan */}
          <g stroke="#ffffff" strokeWidth="2.5" strokeLinejoin="round">
            <polygon points="28,30 150,22 156,134 34,142" fill="#a9c7a6" />
            <polygon points="168,20 290,30 286,128 162,132" fill="#8fb58f" />
            <polygon points="304,28 452,40 450,126 298,122" fill="#bcd4b4" />
          </g>

          {/* jalan */}
          <path
            d="M-10 178 L490 138"
            stroke="#faf8ec"
            strokeWidth="14"
            strokeLinecap="round"
          />

          {/* bidang di bawah jalan */}
          <g stroke="#ffffff" strokeWidth="2.5" strokeLinejoin="round">
            <polygon points="24,196 156,184 160,266 28,274" fill="#b3cfae" />
            <polygon points="302,170 456,158 458,258 300,264" fill="#a2c19f" />
          </g>

          {/* bidang terpilih */}
          <polygon
            points="172,180 288,172 286,262 170,268"
            fill="#6f9d78"
            stroke="#c9873e"
            strokeWidth="2.5"
            strokeDasharray="6 4"
            strokeLinejoin="round"
          />

          {/* titik batas */}
          <g fill="#ffffff" stroke="#c9873e" strokeWidth="2">
            <rect x="168.5" y="176.5" width="7" height="7" />
            <rect x="284.5" y="168.5" width="7" height="7" />
            <rect x="282.5" y="258.5" width="7" height="7" />
            <rect x="166.5" y="264.5" width="7" height="7" />
          </g>

          {/* penanda lokasi */}
          <path
            d="M229 226 C229 226 215 210 215 200 a14 14 0 0 1 28 0 C243 210 229 226 229 226Z"
            fill="#c9873e"
          />
          <circle cx="229" cy="200" r="5" fill="#ffffff" />

          <text
            x="229"
            y="245"
            textAnchor="middle"
            fontSize="14"
            fontWeight="700"
            fill="#ffffff"
          >
            412 m²
          </text>
          <text
            x="229"
            y="258"
            textAnchor="middle"
            fontSize="9"
            fill="#e6f1e6"
          >
            Hak Milik
          </text>

          {/* garis ukur */}
          <g stroke="#176b50" strokeWidth="1.5">
            <line x1="172" y1="292" x2="286" y2="292" />
            <line x1="172" y1="286" x2="172" y2="298" />
            <line x1="286" y1="286" x2="286" y2="298" />
          </g>
          <rect x="204" y="284" width="50" height="16" rx="4" fill="#eef4ec" />
          <text
            x="229"
            y="296"
            textAnchor="middle"
            fontSize="10"
            fontWeight="700"
            fill="#176b50"
          >
            24,5 m
          </text>
        </svg>
      </div>

      <div className="land-view-footer">
        <span>Pemetaan bidang tanah</span>
      </div>

      <div className="land-view-card">
        <div className="land-view-card-icon">⌖</div>
        <div>
          <strong>Bidang terpilih</strong>
          <p>Batas dan luas persil</p>
        </div>
      </div>
    </div>
  )
}

export default LandIllustration
