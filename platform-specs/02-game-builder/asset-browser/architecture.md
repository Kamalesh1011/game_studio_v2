# Asset Browser — Technical Architecture

**Module:** `02-game-builder / asset-browser`
**Version:** 1.0.0
**Status:** Approved
**Owner:** Backend Platform Engineering
**Last Updated:** 2026-05-20

---

## 1. Architecture Overview

The Asset Browser is a read-heavy system with a write path for asset ingestion (upload, AI generation, marketplace sync) and a hot read path for search and delivery. The design prioritizes read latency above all else.

```mermaid
graph TD
    subgraph "Client (Browser)"
        AB[Asset Browser Panel]
        DZ[Canvas Drop Zone]
        UP[Upload Dialog]
    end

    subgraph "API Layer"
        GW[API Gateway]
        AS[Asset Service - Go]
        AU[Auth Middleware]
    end

    subgraph "Storage"
        PG[(PostgreSQL 16\nassets + tsvector index)]
        R2[(Cloudflare R2\nObject Storage)]
        CDN[Cloudflare CDN\nEdge Cache]
    end

    subgraph "Processing"
        WH[Webhook Handler]
        TG[Thumbnail Generator\nlibvips]
        WF[Waveform Generator\nffmpeg]
    end

    subgraph "External"
        AI[AI Asset Service]
        MP[Marketplace Service]
        GH[GitHub Ingestion]
    end

    AB -->|search/filter GET /v1/assets| GW
    UP -->|POST /v1/assets/upload-url| GW
    UP -->|Direct upload| R2
    GW --> AU
    AU --> AS
    AS --> PG
    R2 -->|CDN distribution| CDN
    CDN -->|served asset files| AB
    R2 -->|upload complete webhook| WH
    WH --> TG
    WH --> WF
    TG -->|thumbnail written| R2
    WF -->|waveform PNG written| R2
    TG -->|thumbnail_url update| AS
    AS -->|register asset| PG
    AI -->|generated asset| R2
    AI -->|POST /v1/assets register| AS
    MP -->|sync purchased assets| AS
    GH -->|ingestion job| AS
    DZ -->|asset_id reference| AB
```

---

## 2. Data Model

### 2.1 PostgreSQL Table DDL

```sql
-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- Asset type and source enumerations
CREATE TYPE asset_type AS ENUM (
    'sprite',
    'audio',
    'tilemap',
    'font',
    'shader',
    'script'
);

CREATE TYPE asset_source AS ENUM (
    'upload',
    'ai_generated',
    'marketplace',
    'github_ingestion',
    'platform_curated'
);

CREATE TYPE asset_license AS ENUM (
    'platform_only',       -- Use within platform only, non-distributable
    'cc0',                 -- Public domain
    'cc_by',               -- Attribution required
    'cc_by_nc',            -- Attribution + non-commercial
    'commercial',          -- Paid license, commercial use allowed
    'proprietary'          -- Creator's own, no redistribution
);

-- Core assets table
CREATE TABLE assets (
    id              UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id        UUID            NOT NULL,   -- FK → users.id
    name            TEXT            NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
    type            asset_type      NOT NULL,
    tags            TEXT[]          NOT NULL DEFAULT '{}',
    format          TEXT            NOT NULL,   -- e.g. 'png', 'mp3', 'json', 'woff2', 'glsl'
    file_size       BIGINT          NOT NULL CHECK (file_size > 0),  -- bytes
    cdn_url         TEXT            NOT NULL,   -- Full Cloudflare CDN URL
    thumbnail_url   TEXT,                       -- NULL until thumbnail generated
    license         asset_license   NOT NULL DEFAULT 'proprietary',
    source          asset_source    NOT NULL,
    play_count      BIGINT          NOT NULL DEFAULT 0,
    is_public       BOOLEAN         NOT NULL DEFAULT FALSE,
    is_deleted      BOOLEAN         NOT NULL DEFAULT FALSE,
    project_id      UUID,                       -- NULL = global library asset
    marketplace_id  TEXT,                       -- External marketplace asset ID
    ai_prompt       TEXT,                       -- Prompt used if source = ai_generated
    metadata        JSONB           NOT NULL DEFAULT '{}',  -- Type-specific metadata
    search_vector   TSVECTOR,                   -- Populated by trigger
    created_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

-- Full-text search index (GIN for tsvector — optimal for text search workloads)
CREATE INDEX idx_assets_search_vector ON assets USING GIN (search_vector);

-- Standard lookup indexes
CREATE INDEX idx_assets_owner_id       ON assets (owner_id) WHERE NOT is_deleted;
CREATE INDEX idx_assets_type           ON assets (type)     WHERE NOT is_deleted;
CREATE INDEX idx_assets_source         ON assets (source)   WHERE NOT is_deleted;
CREATE INDEX idx_assets_license        ON assets (license)  WHERE NOT is_deleted;
CREATE INDEX idx_assets_created_at     ON assets (created_at DESC) WHERE NOT is_deleted;
CREATE INDEX idx_assets_play_count     ON assets (play_count DESC) WHERE NOT is_deleted;
CREATE INDEX idx_assets_tags           ON assets USING GIN (tags);  -- array containment queries
CREATE INDEX idx_assets_project_id     ON assets (project_id) WHERE project_id IS NOT NULL;

-- Trigger to maintain tsvector column automatically
CREATE OR REPLACE FUNCTION assets_search_vector_update() RETURNS TRIGGER AS $$
BEGIN
    NEW.search_vector :=
        setweight(to_tsvector('english', COALESCE(NEW.name, '')), 'A') ||
        setweight(to_tsvector('english', COALESCE(array_to_string(NEW.tags, ' '), '')), 'B');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trig_assets_search_vector_update
    BEFORE INSERT OR UPDATE OF name, tags
    ON assets
    FOR EACH ROW EXECUTE FUNCTION assets_search_vector_update();

-- Updated_at maintenance trigger
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trig_assets_updated_at
    BEFORE UPDATE ON assets
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Asset versions table (for tracking AI regenerations and re-uploads)
CREATE TABLE asset_versions (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    asset_id    UUID        NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    version     INT         NOT NULL,
    cdn_url     TEXT        NOT NULL,
    file_size   BIGINT      NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (asset_id, version)
);
```

### 2.2 Full-Text Search Query

The canonical search query executed for `GET /v1/assets?q=forest&type=sprite&license=cc0`:

```sql
SELECT
    a.id,
    a.name,
    a.type,
    a.tags,
    a.format,
    a.file_size,
    a.cdn_url,
    a.thumbnail_url,
    a.license,
    a.source,
    a.play_count,
    a.created_at,
    ts_rank_cd(a.search_vector, query) AS rank
FROM
    assets a,
    plainto_tsquery('english', $1) AS query  -- $1 = 'forest'
WHERE
    a.is_deleted = FALSE
    AND a.is_public = TRUE   -- or owner_id = $current_user_id for private assets
    AND (
        $1 = ''              -- empty query returns all (browse mode)
        OR a.search_vector @@ query
    )
    AND ($2::asset_type IS NULL OR a.type = $2::asset_type)      -- $2 = 'sprite'
    AND ($3::asset_license IS NULL OR a.license = $3::asset_license)  -- $3 = 'cc0'
    AND ($4::asset_source IS NULL OR a.source = $4::asset_source)
    AND ($5::text[] IS NULL OR a.tags @> $5::text[])             -- tag containment
ORDER BY
    rank DESC,
    a.play_count DESC,
    a.created_at DESC
LIMIT  $6   -- page size, default 48
OFFSET $7;  -- pagination offset
```

---

## 3. API Specification

### 3.1 `GET /v1/assets` — Search & List

**Request:**
```
GET /v1/assets?q=forest&type=sprite&license=cc0&source=platform_curated&tags=nature,outdoor&page=1&page_size=48
Authorization: Bearer <jwt>
```

**Query Parameters:**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `q` | string | No | Full-text search query. Empty = browse all. |
| `type` | enum | No | `sprite\|audio\|tilemap\|font\|shader\|script` |
| `license` | enum | No | `cc0\|cc_by\|commercial\|platform_only\|proprietary` |
| `source` | enum | No | `upload\|ai_generated\|marketplace\|platform_curated` |
| `tags` | string (csv) | No | Comma-separated tags. Asset must contain ALL listed tags. |
| `owner_id` | UUID | No | Filter to a specific creator's assets. |
| `page` | int | No | Default: 1 |
| `page_size` | int | No | Default: 48, max: 100 |

**Response `200 OK`:**
```json
{
  "data": [
    {
      "id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      "name": "Forest Background - Parallax Layer 1",
      "type": "sprite",
      "tags": ["forest", "nature", "background", "parallax"],
      "format": "png",
      "file_size": 524288,
      "cdn_url": "https://assets.gamedomain.com/a1b2c3d4.png",
      "thumbnail_url": "https://assets.gamedomain.com/a1b2c3d4_thumb.webp",
      "license": "cc0",
      "source": "platform_curated",
      "play_count": 4821,
      "created_at": "2026-01-15T10:30:00Z"
    }
  ],
  "meta": {
    "total": 127,
    "page": 1,
    "page_size": 48,
    "query_time_ms": 12
  }
}
```

---

### 3.2 `POST /v1/assets/upload-url` — Get Presigned Upload URL

**Request:**
```json
{
  "filename": "forest_bg.png",
  "content_type": "image/png",
  "file_size": 524288
}
```

**Response `200 OK`:**
```json
{
  "upload_url": "https://r2.cloudflarestorage.com/assets/uploads/uuid-token?X-Amz-Signature=...",
  "asset_key": "uploads/a1b2c3d4-e5f6-7890-abcd-ef1234567890/forest_bg.png",
  "expires_at": "2026-05-20T22:19:00Z"
}
```

---

### 3.3 `POST /v1/assets` — Register Asset After Upload

**Request:**
```json
{
  "name": "Forest Background - Parallax Layer 1",
  "type": "sprite",
  "tags": ["forest", "nature", "background"],
  "asset_key": "uploads/a1b2c3d4.../forest_bg.png",
  "license": "cc0",
  "is_public": true,
  "project_id": null
}
```

**Response `201 Created`:**
```json
{
  "id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "name": "Forest Background - Parallax Layer 1",
  "cdn_url": "https://assets.gamedomain.com/a1b2c3d4.png",
  "thumbnail_url": null,
  "status": "processing"
}
```

---

### 3.4 `DELETE /v1/assets/{id}` — Soft-Delete Asset

- Authorization: Requester must be `owner_id` of the asset, or platform admin.
- Sets `is_deleted = TRUE`. CDN invalidation triggered asynchronously.

**Response `204 No Content`**

---

### 3.5 `GET /v1/assets/{id}` — Get Single Asset

**Response `200 OK`:** Full asset object with all fields.

---

## 4. Storage Architecture

### 4.1 Cloudflare R2 Bucket Layout

```
r2://platform-assets/
├── uploads/
│   └── {asset_id}/
│       ├── original.{ext}       # original uploaded file
│       └── thumb.webp           # generated thumbnail
├── ai-generated/
│   └── {asset_id}/
│       ├── original.{ext}
│       └── thumb.webp
└── platform-curated/
    └── {category}/
        └── {asset_id}.{ext}
```

### 4.2 Thumbnail Generation

| Asset Type | Method | Output Format |
|---|---|---|
| sprite (png/jpg/gif) | libvips: `vips thumbnail input.png output.webp 320` | WebP 320×320 max, aspect-preserved |
| tilemap (json + PNG sheet) | libvips on sprite sheet PNG | WebP 320×320 |
| audio (mp3/ogg/wav) | ffmpeg: extract waveform as PNG, convert to WebP | WebP 320×80 waveform |
| font (woff/woff2/ttf) | Server renders "Aa Bb 123" text using the font, captures as PNG | WebP 320×100 |
| shader (glsl) | Render shader on a 320×320 WebGL canvas (Node.js headless GL) | WebP 320×320 |
| script (js/ts) | Static: platform script icon with syntax-highlighted first 10 lines | WebP 320×320 |

### 4.3 CDN Cache Strategy

- **Cache TTL:** 1 year for asset files (content-addressed by UUID, immutable).
- **Thumbnail TTL:** 1 year (thumbnails regenerated = new filename with version suffix).
- **Cache Invalidation:** On asset delete, Cloudflare Cache Purge API called via Asset Service.
- **Signed URLs:** Assets with `license = 'proprietary'` or `is_public = false` served via Cloudflare signed URL tokens (24h TTL).
