
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from database import engine, test_connection

app = FastAPI(
    title="LANDWISE API",
    description="Land Information and Spatial Web System",
    version="1.0.0"
)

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
def get_map_persil(q: str = ""):
    try:
        query = text("""
            SELECT
                ST_AsGeoJSON(p.geom)::json AS geometry,
                to_jsonb(p) - 'geom' AS properties
            FROM pertanahan.persil_tanah p
            WHERE
                p.geom IS NOT NULL
                AND (
                    :q = ''
                    OR p."NOP"::text ILIKE '%' || :q || '%'
                    OR p."Letak_Obje"::text ILIKE '%' || :q || '%'
                )
            ORDER BY p.fid
        """)

        with engine.connect() as conn:
            result = conn.execute(query, {"q": q})
            rows = result.mappings().all()

        features = []

        for row in rows:
            features.append({
                "type": "Feature",
                "geometry": row["geometry"],
                "properties": row["properties"]
            })

        return {
            "type": "FeatureCollection",
            "features": features
        }

    except Exception as e:
        return {
            "status": "error",
            "message": str(e)
        }
