from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from database import engine, test_connection
import firebase_admin
from firebase_admin import credentials, auth
import os
from fastapi import Depends
import json

# Inisialisasi Firebase
BASE_DIR = os.path.dirname(os.path.abspath(__file__))

FIREBASE_CREDENTIAL_PATH = os.path.join(
    BASE_DIR,
    "firebase-service-account.json"
)

FIREBASE_SERVICE_ACCOUNT = os.getenv(
    "FIREBASE_SERVICE_ACCOUNT"
)

if not firebase_admin._apps:
    if FIREBASE_SERVICE_ACCOUNT:
        cred = credentials.Certificate(
            json.loads(FIREBASE_SERVICE_ACCOUNT)
        )
    else:
        cred = credentials.Certificate(
            FIREBASE_CREDENTIAL_PATH
        )

    firebase_admin.initialize_app(cred)

app = FastAPI(
    title="LANDWISE API",
    description="Land Information and Spatial Web System",
    version="1.0.0"
)

from fastapi import Header, HTTPException
from pydantic import BaseModel, Field
from datetime import datetime, timezone, timedelta

def verify_firebase_token(authorization: str = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=401,
            detail="Token autentikasi tidak ditemukan."
        )

    token = authorization.split(" ", 1)[1]

    try:
        decoded_token = auth.verify_id_token(token)
        return decoded_token

    except Exception:
        raise HTTPException(
            status_code=401,
            detail="Token Firebase tidak valid atau sudah kedaluwarsa."
        )


def resolve_landwise_role(current_user: dict, conn=None) -> str:
    """
    Menentukan peran pengguna berdasarkan token Firebase.

    Skema tabel pengguna.akun pada database saat ini menggunakan kolom:
    id_akun, id_peran, nama_lengkap, username, email, password_hash.
    Karena itu pencocokan dilakukan melalui email atau username Firebase,
    tanpa mengasumsikan kolom firebase_uid/status_akun tersedia.

    Akun Firebase non-anonim yang emailnya sudah diverifikasi tetapi belum
    memiliki baris di pengguna.akun diberi peran default MASYARAKAT.
    """
    sign_in_provider = current_user.get("firebase", {}).get("sign_in_provider")

    if sign_in_provider == "anonymous":
        return "GUEST"

    firebase_uid = current_user.get("uid")
    email = current_user.get("email")
    email_verified = current_user.get("email_verified", False)

    if not firebase_uid or not email or not email_verified:
        raise HTTPException(
            status_code=403,
            detail="Akun Firebase harus menggunakan email yang sudah diverifikasi."
        )

    account_query = text("""
        SELECT UPPER(p.kode_peran) AS kode_peran
        FROM pengguna.akun a
        JOIN pengguna.peran p
            ON a.id_peran = p.id_peran
        WHERE LOWER(COALESCE(a.email, '')) = LOWER(:email)
           OR COALESCE(a.username, '') = :firebase_uid
           OR COALESCE(a.username, '') = :firebase_username
        LIMIT 1
    """)

    params = {
        "email": email,
        "firebase_uid": firebase_uid,
        "firebase_username": f"firebase_{firebase_uid}",
    }

    if conn is not None:
        role = conn.execute(account_query, params).scalar()
    else:
        with engine.connect() as connection:
            role = connection.execute(account_query, params).scalar()

    # Pendaftaran email/password di Firebase adalah sumber autentikasi.
    # Jika belum ada baris role di tabel lokal, perlakukan akun terverifikasi
    # sebagai Masyarakat; kuota tetap diisolasi berdasarkan Firebase UID.
    return role or "MASYARAKAT"

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://landwise-web-pi.vercel.app"
],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
)


# ==========================================
# HOME
# ==========================================

@app.get("/")
def home():
    return {
        "message": "LANDWISE API berhasil dijalankan"
    }


# ==========================================
# DATABASE CONNECTION TEST
# ==========================================

@app.get("/database-test")
def database_test():
    try:
        database_name = test_connection()

        return {
            "status": "success",
            "database": database_name,
            "message": "Koneksi PostgreSQL berhasil"
        }

    except Exception as error:
        return {
            "status": "error",
            "message": str(error)
        }


# ==========================================
# DASHBOARD STATISTICS
# ==========================================

@app.get("/dashboard/statistics")
def dashboard_statistics():

    query = text("""
        SELECT
            COUNT(*) AS total_bidang,

            COALESCE(
                SUM(
                    NULLIF(
                        REPLACE(
                            REGEXP_REPLACE(
                                COALESCE("Luas_Tanah"::text, ''),
                                '[^0-9,.-]',
                                '',
                                'g'
                            ),
                            '.',
                            ''
                        ),
                        ''
                    )::numeric
                ),
                0
            ) AS total_luas_m2,

            COUNT(
                DISTINCT NULLIF(TRIM("NOP"), '')
            ) AS total_objek_pajak,

            COUNT(
                DISTINCT CASE
                    WHEN UPPER(TRIM(COALESCE("Status", ''))) = 'LUNAS'
                    THEN NULLIF(TRIM("NOP"), '')
                END
            ) AS objek_lunas,

            COUNT(
                DISTINCT CASE
                    WHEN UPPER(TRIM(COALESCE("Status", ''))) = 'BELUM BAYAR'
                    THEN NULLIF(TRIM("NOP"), '')
                END
            ) AS objek_belum_lunas,

            -- Jumlah persil per status hak (dihitung di database,
            -- bukan angka tetap di frontend)
            COUNT(*) FILTER (
                WHERE UPPER(TRIM(COALESCE("Status_Hak", ''))) = 'HAK MILIK'
            ) AS hak_milik,

            COUNT(*) FILTER (
                WHERE UPPER(TRIM(COALESCE("Status_Hak", ''))) = 'HAK PAKAI'
            ) AS hak_pakai,

            COUNT(*) FILTER (
                WHERE UPPER(TRIM(COALESCE("Status_Hak", ''))) = 'HAK PENGELOLAAN'
            ) AS hak_pengelolaan

        FROM pertanahan.persil_tanah
    """)

    try:
        with engine.connect() as connection:
            result = connection.execute(
                query
            ).mappings().one()

        return {
            "status": "success",
            "data": {
                "total_bidang": int(result["total_bidang"]),
                "total_luas_m2": float(result["total_luas_m2"]),
                "total_luas_ha": float(result["total_luas_m2"]) / 10000,
                "total_objek_pajak": int(result["total_objek_pajak"]),
                "objek_lunas": int(result["objek_lunas"]),
                "objek_belum_lunas": int(result["objek_belum_lunas"]),
                "status_hak": {
                    "hak_milik": int(result["hak_milik"]),
                    "hak_pakai": int(result["hak_pakai"]),
                    "hak_pengelolaan": int(result["hak_pengelolaan"]),
                    # sisanya: kosong / tidak dikenali
                    "belum_teridentifikasi": int(result["total_bidang"])
                        - int(result["hak_milik"])
                        - int(result["hak_pakai"])
                        - int(result["hak_pengelolaan"])
                }
            }
        }

    except Exception as error:
        return {
            "status": "error",
            "message": str(error)
        }


# ==========================================
# LAND DATA / DATA PERTANAHAN
# ==========================================

@app.get("/land-data")
def get_land_data(
    q: str = "",
    penggunaan: str = "",
    status: str = "",
    page: int = 1,
    page_size: int = 10
):

    try:
        page = max(page, 1)
        page_size = min(max(page_size, 1), 100)
        offset = (page - 1) * page_size

        conditions = []

        params = {
            "limit": page_size,
            "offset": offset
        }

        # SEARCH NOP AND OBJECT LOCATION
        if q.strip():
            conditions.append("""
                (
                    COALESCE("NOP", '') ILIKE :keyword
                    OR COALESCE("Letak_Obje", '') ILIKE :keyword
                )
            """)
            params["keyword"] = f"%{q.strip()}%"

        # FILTER LAND USE
        if penggunaan.strip():
            conditions.append(
                'COALESCE("Peng_Tanah", \'\') = :penggunaan'
            )
            params["penggunaan"] = penggunaan.strip()

        # FILTER PAYMENT STATUS
        if status.strip():
            if status.strip().upper() == "KOSONG":
                conditions.append(
                    '("Status" IS NULL OR TRIM("Status") = \'\')'
                )
            else:
                conditions.append(
                    'UPPER(TRIM(COALESCE("Status", \'\'))) = UPPER(:status)'
                )
                params["status"] = status.strip()

        # BUILD WHERE CLAUSE
        where_clause = (
            "WHERE " + " AND ".join(conditions)
            if conditions else ""
        )

        # COUNT DATA
        count_query = text(f"""
            SELECT COUNT(*)
            FROM pertanahan.persil_tanah
            {where_clause}
        """)

        # GET LAND DATA
        data_query = text(f"""
            SELECT
                id,
                "NOP" AS nop,
                "Status_Hak" AS status_hak,
                "Letak_Obje" AS letak_objek,
                "Luas_Tanah" AS luas_tanah,
                "Luas_Bangu" AS luas_bangunan,
                "Peng_Tanah" AS penggunaan_tanah,
                "Peng_Bangu" AS penggunaan_bangunan,
                "Kode_Zona" AS kode_zona,
                "NJOP_Total" AS njop_total,
                "Status" AS status

            FROM pertanahan.persil_tanah

            {where_clause}

            ORDER BY id

            LIMIT :limit
            OFFSET :offset
        """)

        # EXECUTE QUERY
        with engine.connect() as connection:

            total = connection.execute(
                count_query,
                params
            ).scalar() or 0

            rows = connection.execute(
                data_query,
                params
            ).mappings().all()

        return {
            "status": "success",
            "total": total,
            "page": page,
            "page_size": page_size,
            "total_pages": (total + page_size - 1) // page_size,
            "data": [dict(row) for row in rows]
        }

    except Exception as error:
        return {
            "status": "error",
            "message": str(error)
        }


# ==========================================
# TAX DATA / DATA PERPAJAKAN
# ==========================================

@app.get("/tax-data")
def get_tax_data(
    q: str = "",
    status: str = "",
    page: int = 1,
    page_size: int = 10
):

    try:
        page = max(page, 1)
        page_size = min(max(page_size, 1), 100)
        offset = (page - 1) * page_size

        conditions = []

        params = {
            "limit": page_size,
            "offset": offset
        }

        # SEARCH NOP AND OBJECT LOCATION
        if q.strip():
            conditions.append("""
                (
                    COALESCE("NOP", '') ILIKE :keyword
                    OR COALESCE("Letak_Obje", '') ILIKE :keyword
                )
            """)
            params["keyword"] = f"%{q.strip()}%"

        # FILTER PAYMENT STATUS
        if status.strip():

            if status.strip().upper() == "KOSONG":
                conditions.append(
                    '("Status" IS NULL OR TRIM("Status") = \'\')'
                )

            else:
                conditions.append(
                    'UPPER(TRIM(COALESCE("Status", \'\'))) = UPPER(:status)'
                )
                params["status"] = status.strip()

        # BUILD WHERE CLAUSE
        where_clause = (
            "WHERE " + " AND ".join(conditions)
            if conditions else ""
        )

        # TAX SUMMARY
        summary_query = text("""
            SELECT
                COUNT(DISTINCT NULLIF(TRIM("NOP"), ''))
                    AS total_objek_pajak,

                COUNT(DISTINCT CASE
                    WHEN UPPER(TRIM(COALESCE("Status", ''))) = 'LUNAS'
                    THEN NULLIF(TRIM("NOP"), '')
                END) AS objek_lunas,

                COUNT(DISTINCT CASE
                    WHEN UPPER(TRIM(COALESCE("Status", ''))) = 'BELUM BAYAR'
                    THEN NULLIF(TRIM("NOP"), '')
                END) AS objek_belum_bayar,

                COALESCE(SUM(
                    NULLIF(
                        REGEXP_REPLACE(
                            COALESCE("NJOP_Total"::text, ''),
                            '[^0-9]',
                            '',
                            'g'
                        ),
                        ''
                    )::numeric
                ), 0) AS total_njop,

                COALESCE(SUM(
                    NULLIF(
                        REGEXP_REPLACE(
                            COALESCE("PBB_Teruta"::text, ''),
                            '[^0-9]',
                            '',
                            'g'
                        ),
                        ''
                    )::numeric
                ), 0) AS total_pbb_terutang

            FROM pertanahan.persil_tanah
        """)

        # COUNT FILTERED DATA
        count_query = text(f"""
            SELECT COUNT(*)
            FROM pertanahan.persil_tanah
            {where_clause}
        """)

        # TAX DATA LIST
        data_query = text(f"""
            SELECT
                id,
                "NOP" AS nop,
                "Letak_Obje" AS letak_objek,
                "Kode_Zona" AS kode_zona,
                "NJOP_Bumi" AS njop_bumi,
                "NJOP_Bangu" AS njop_bangunan,
                "NJOP_Total" AS njop_total,
                "PBB_Teruta" AS pbb_terutang,
                "Status" AS status

            FROM pertanahan.persil_tanah

            {where_clause}

            ORDER BY id

            LIMIT :limit
            OFFSET :offset
        """)

        with engine.connect() as connection:

            summary = connection.execute(
                summary_query
            ).mappings().one()

            total = connection.execute(
                count_query,
                params
            ).scalar() or 0

            rows = connection.execute(
                data_query,
                params
            ).mappings().all()

        return {
            "status": "success",

            "summary": {
                "total_objek_pajak": int(
                    summary["total_objek_pajak"]
                ),

                "objek_lunas": int(
                    summary["objek_lunas"]
                ),

                "objek_belum_bayar": int(
                    summary["objek_belum_bayar"]
                ),

                "total_njop": float(
                    summary["total_njop"]
                ),

                "total_pbb_terutang": float(
                    summary["total_pbb_terutang"]
                )
            },

            "total": total,
            "page": page,
            "page_size": page_size,
            "total_pages": (total + page_size - 1) // page_size,
            "data": [dict(row) for row in rows]
        }

    except Exception as error:
        return {
            "status": "error",
            "message": str(error)
        }


@app.get("/map/persil")
def get_map_persil(
    current_user: dict = Depends(verify_firebase_token)
):
    # Firebase menjadi sumber autentikasi utama. Peran tambahan dibaca
    # dari pengguna.akun bila tersedia; akun Firebase terverifikasi yang
    # belum tercatat diberi peran default MASYARAKAT.
    role = resolve_landwise_role(current_user)

    # Batasi akses peta
    if role not in ["GUEST", "MASYARAKAT"]:
        raise HTTPException(
            status_code=403,
            detail="Peran ini belum memiliki akses peta."
        )

    # Query khusus Guest
    if role == "GUEST":
        query = text("""
            SELECT jsonb_build_object(
                'type', 'FeatureCollection',
                'features', COALESCE(
                    jsonb_agg(
                        jsonb_build_object(
                            'type', 'Feature',
                            'geometry', ST_AsGeoJSON(geom)::jsonb,
                            'properties', jsonb_build_object(
                                'fid', fid,
                                'letak_objek', "Letak_Obje",
                                'luas_tanah', "Luas_Tanah",
                                'penggunaan_tanah', "Peng_Tanah",
                                'penggunaan_bangunan', "Peng_Bangu",
                                'status_hak', "Status_Hak"
                            )
                        )
                    ),
                    '[]'::jsonb
                )
            ) AS geojson
            FROM pertanahan.persil_tanah
            WHERE geom IS NOT NULL;
        """)

    # Query lengkap untuk User/Masyarakat
    else:
        query = text("""
            SELECT jsonb_build_object(
                'type', 'FeatureCollection',
                'features', COALESCE(
                    jsonb_agg(
                        jsonb_build_object(
                            'type', 'Feature',
                            'geometry', ST_AsGeoJSON(geom)::jsonb,
                            'properties', jsonb_build_object(
                                'fid', fid,
                                'nop', "NOP",
                                'letak_objek', "Letak_Obje",
                                'nama_subjek', "Nama_Subje",
                                'status_subjek', "Status_Sub",
                                'pekerjaan', "Pekerjaan",
                                'alamat_subjek', "Alamat_Sub",
                                'luas_tanah', "Luas_Tanah",
                                'luas_bangunan', "Luas_Bangu",
                                'penggunaan_tanah', "Peng_Tanah",
                                'penggunaan_bangunan', "Peng_Bangu",
                                'jumlah_objek', "Jumlah_Obj",
                                'kode_zona', "Kode_Zona",
                                'njop_bumi', "NJOP_Bumi",
                                'njop_bangunan', "NJOP_Bangu",
                                'njop_total', "NJOP_Total",
                                'pbb_terutang', "PBB_Teruta",
                                'nilai_znt', "Nilai_ZNT",
                                'status', "Status",
                                'status_hak', "Status_Hak"
                            )
                        )
                    ),
                    '[]'::jsonb
                )
            ) AS geojson
            FROM pertanahan.persil_tanah
            WHERE geom IS NOT NULL;
        """)

    try:
        with engine.connect() as conn:
            result = conn.execute(query).mappings().first()

        return result["geojson"]

    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail="Gagal mengambil data persil."
        )


from fastapi import Query

# ==========================================
# SPATIAL ANALYSIS - GEOJSON LAYERS
# ==========================================

@app.get("/map/jaringan-jalan")
def get_jaringan_jalan():
    query = text("""
        SELECT jsonb_build_object(
            'type', 'FeatureCollection',
            'features', COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'type', 'Feature',
                        'geometry', ST_AsGeoJSON(
                            ST_Transform(geom, 4326)
                        )::jsonb,
                        'properties', jsonb_build_object(
                            'id', id,
                            'Fungsi_Jal', "Fungsi_Jal",
                            'Nama', "Nama"
                        )
                    )
                ),
                '[]'::jsonb
            )
        ) AS geojson
        FROM pertanahan.jaringan_jalan
        WHERE geom IS NOT NULL
    """)

    with engine.connect() as conn:
        return conn.execute(query).scalar()


@app.get("/map/penggunaan-lahan")
def get_penggunaan_lahan():
    query = text("""
        SELECT jsonb_build_object(
            'type', 'FeatureCollection',
            'features', COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'type', 'Feature',
                        'geometry', ST_AsGeoJSON(
                            ST_Transform(geom, 4326)
                        )::jsonb,
                        'properties', jsonb_build_object(
                            'id', id,
                            'Keterangan', "Keterangan"
                        )
                    )
                ),
                '[]'::jsonb
            )
        ) AS geojson
        FROM pertanahan.penggunaan_lahan
        WHERE geom IS NOT NULL
    """)

    with engine.connect() as conn:
        return conn.execute(query).scalar()


@app.get("/map/toponimi")
def get_toponimi():
    query = text("""
        SELECT jsonb_build_object(
            'type', 'FeatureCollection',
            'features', COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'type', 'Feature',
                        'geometry', ST_AsGeoJSON(
                            ST_Transform(geom, 4326)
                        )::jsonb,
                        'properties', jsonb_build_object(
                            'id', id,
                            'KLASIFIKAS', "KLASIFIKAS",
                            'JENIS_UTAM', "JENIS_UTAM",
                            'JENIS', "JENIS",
                            'KEGIATAN_O', "KEGIATAN_O",
                            'PRASARANA', "PRASARANA",
                            'PRA_KEGIAT', "PRA_KEGIAT",
                            'NAMA_OBJEK', "NAMA_OBJEK"
                        )
                    )
                ),
                '[]'::jsonb
            )
        ) AS geojson
        FROM pertanahan.toponimi
        WHERE geom IS NOT NULL
    """)

    with engine.connect() as conn:
        return conn.execute(query).scalar()


# ==========================================
# KUOTA UNDUHAN HASIL DIGITASI
# Per akun per hari (WIB): maksimal 3 KML dan 3 PDF.
# Kuota KML dan PDF dihitung terpisah.
# ==========================================
class DownloadConsumeRequest(BaseModel):
    format: str = Field(min_length=1, max_length=40)


@app.post("/downloads/consume")
def consume_download_quota(
    payload: DownloadConsumeRequest,
    current_user: dict = Depends(verify_firebase_token)
):
    firebase_uid = current_user.get("uid")
    sign_in_provider = current_user.get("firebase", {}).get("sign_in_provider")
    if not firebase_uid or sign_in_provider == "anonymous":
        raise HTTPException(status_code=403, detail="Fitur unduhan hanya tersedia untuk akun Masyarakat. Silakan login menggunakan akun Masyarakat.")

    download_format = payload.format.lower()
    if download_format not in {"digitasi-kml", "digitasi-pdf"}:
        raise HTTPException(status_code=400, detail="Format kuota digitasi tidak didukung. Gunakan digitasi-kml atau digitasi-pdf.")

    today_wib = datetime.now(timezone(timedelta(hours=7))).date()
    try:
        with engine.begin() as conn:
            role = resolve_landwise_role(current_user, conn=conn)
            if role != "MASYARAKAT":
                raise HTTPException(status_code=403, detail="Fitur unduhan hanya tersedia untuk akun Masyarakat.")

            conn.execute(text("CREATE SCHEMA IF NOT EXISTS sistem"))
            conn.execute(text("""
                CREATE TABLE IF NOT EXISTS sistem.kuota_digitasi_harian (
                    id BIGSERIAL PRIMARY KEY,
                    firebase_uid TEXT NOT NULL,
                    tanggal_unduh DATE NOT NULL,
                    jumlah_kml INTEGER NOT NULL DEFAULT 0 CHECK (jumlah_kml BETWEEN 0 AND 3),
                    jumlah_pdf INTEGER NOT NULL DEFAULT 0 CHECK (jumlah_pdf BETWEEN 0 AND 3),
                    dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    diperbarui_pada TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    CONSTRAINT uq_kuota_digitasi_harian UNIQUE (firebase_uid, tanggal_unduh)
                )
            """))

            if download_format == "digitasi-kml":
                quota_column = "jumlah_kml"
                insert_values = "1, 0"
                update_expression = "jumlah_kml = sistem.kuota_digitasi_harian.jumlah_kml + 1"
                quota_message = "Kuota unduhan KML digitasi hari ini sudah mencapai 3 kali. Coba lagi besok."
            else:
                quota_column = "jumlah_pdf"
                insert_values = "0, 1"
                update_expression = "jumlah_pdf = sistem.kuota_digitasi_harian.jumlah_pdf + 1"
                quota_message = "Kuota unduhan PDF digitasi hari ini sudah mencapai 3 kali. Coba lagi besok."

            consumed = conn.execute(text(f"""
                INSERT INTO sistem.kuota_digitasi_harian
                    (firebase_uid, tanggal_unduh, jumlah_kml, jumlah_pdf)
                VALUES (:uid, :tanggal, {insert_values})
                ON CONFLICT (firebase_uid, tanggal_unduh) DO UPDATE
                SET {update_expression},
                    diperbarui_pada = NOW()
                WHERE sistem.kuota_digitasi_harian.{quota_column} < 3
                RETURNING jumlah_kml, jumlah_pdf
            """), {
                "uid": firebase_uid,
                "tanggal": today_wib
            }).mappings().first()

            if not consumed:
                raise HTTPException(status_code=429, detail=quota_message)

        return {
            "status": "success",
            "message": "Kuota unduhan digitasi berhasil digunakan.",
            "tanggal": str(today_wib),
            "kuota": {
                "kml": {"terpakai": consumed["jumlah_kml"], "maksimal": 3},
                "pdf": {"terpakai": consumed["jumlah_pdf"], "maksimal": 3}
            }
        }
    except HTTPException:
        raise
    except Exception as error:
        print("Gagal memproses kuota unduhan digitasi:", error)
        raise HTTPException(status_code=500, detail="Gagal memverifikasi kuota unduhan digitasi.")


def consume_download_quota(
    payload: DownloadConsumeRequest,
    current_user: dict = Depends(verify_firebase_token)
):
    firebase_uid = current_user.get("uid")
    sign_in_provider = current_user.get("firebase", {}).get("sign_in_provider")
    if not firebase_uid or sign_in_provider == "anonymous":
        raise HTTPException(status_code=403, detail="Fitur unduhan hanya tersedia untuk akun Masyarakat. Silakan login menggunakan akun Masyarakat.")

    allowed_formats = {"kml", "pdf", "digitasi-kml", "digitasi-pdf"}
    if payload.format.lower() not in allowed_formats:
        raise HTTPException(status_code=400, detail="Format unduhan tidak didukung. Gunakan KML atau PDF.")

    today_wib = datetime.now(timezone(timedelta(hours=7))).date()
    try:
        with engine.begin() as conn:
            role = resolve_landwise_role(current_user, conn=conn)
            if role != "MASYARAKAT":
                raise HTTPException(status_code=403, detail="Fitur unduhan hanya tersedia untuk akun Masyarakat.")

            conn.execute(text("CREATE SCHEMA IF NOT EXISTS sistem"))
            conn.execute(text("""
                CREATE TABLE IF NOT EXISTS sistem.kuota_unduhan_harian (
                    id BIGSERIAL PRIMARY KEY,
                    firebase_uid TEXT NOT NULL,
                    tanggal_unduh DATE NOT NULL,
                    format_terakhir VARCHAR(40) NOT NULL,
                    jumlah_fitur INTEGER NOT NULL CHECK (jumlah_fitur BETWEEN 1 AND 5),
                    dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    CONSTRAINT uq_kuota_unduhan_harian UNIQUE (firebase_uid, tanggal_unduh)
                )
            """))
            inserted = conn.execute(text("""
                INSERT INTO sistem.kuota_unduhan_harian
                    (firebase_uid, tanggal_unduh, format_terakhir, jumlah_fitur)
                VALUES (:uid, :tanggal, :format, :jumlah)
                ON CONFLICT (firebase_uid, tanggal_unduh) DO NOTHING
                RETURNING id
            """), {
                "uid": firebase_uid,
                "tanggal": today_wib,
                "format": payload.format.lower(),
                "jumlah": payload.feature_count
            }).scalar()
            if not inserted:
                raise HTTPException(status_code=429, detail="Kuota unduhan hari ini sudah digunakan. Coba lagi besok.")
        return {"status": "success", "message": "Kuota unduhan berhasil digunakan.", "tanggal": str(today_wib)}
    except HTTPException:
        raise
    except Exception as error:
        print("Gagal memproses kuota unduhan:", error)
        raise HTTPException(status_code=500, detail="Gagal memverifikasi kuota unduhan.")
