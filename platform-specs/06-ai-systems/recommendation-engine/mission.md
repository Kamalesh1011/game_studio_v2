# Recommendation Engine — Mission

## Purpose

Surface the right game, template, or asset to each creator at the right moment.
Recommendations drive discovery, engagement, and remixing across the Game Studio platform.
The engine converts a passive library into an active, personalized creative assistant.

---

## Service-Level Objectives

| SLO | Target | Measurement Window | Alert Threshold |
|-----|--------|--------------------|-----------------|
| Recommendation API latency (p99) | < 100 ms | Rolling 5-minute window | > 120 ms for 3 consecutive minutes |
| Click-through rate (CTR) | > 15% vs. random baseline | Weekly A/B test evaluation | < 12% for 7 consecutive days |
| Recommendation freshness | < 1 hour stale | Time since last Redis write per user | > 2 hours stale for > 5% of active users |
| Personalized coverage | > 80% of active users (non-cold-start) | Daily active user cohort | < 70% coverage on any day |

**Active user** = user with ≥ 1 session in the past 7 days.
**Personalized** = served from ALS model, not popularity fallback.
**Freshness** = `NOW() - redis_write_timestamp` for the user's `recs:{user_id}:*` keys.

---

## Recommendation Types

### 1. Game Recommendations

**Purpose:** Surface games that a creator is likely to play or remix based on their interaction history and the preferences of similar creators.

**Business value:**
- Drives **plays** — increases DAU and session length by routing creators to games matched to their taste.
- Drives **remixes** — high-signal item (remix weight = 3.0×) generates new content from existing games.
- Primary lever for **session extension**: a well-timed game rec pulls a creator back into the explore loop after finishing their own game.

**Key signals:** `play_count`, `remix_count`, `like_count`, `time_spent_seconds`, `concept_overlap`, `recency_decay`.

**Endpoint:** `GET /v1/recommendations/games`

**Primary business metric:** DAU, session_length_seconds, remix_rate

---

### 2. Template Recommendations

**Purpose:** Recommend starter templates (pre-built game scaffolds) matched to a creator's genre preferences and skill level.

**Business value:**
- Reduces **time-to-first-game** — new creators who receive a matched template create their first game 2.3× faster (internal benchmark target).
- Reduces abandonment at the blank-canvas problem: most churn happens at session start with no starting point.
- Drives template marketplace engagement and incentivizes template creators.

**Key signals:** Creator's completed genre history, template complexity score vs. creator skill estimate, trending templates in creator's genre cohort.

**Endpoint:** `GET /v1/recommendations/templates`

**Primary business metric:** time_to_first_publish, new_creator_D7_retention

---

### 3. Asset Recommendations

**Purpose:** Recommend sprites, audio clips, tilesets, and scripts that a creator is likely to incorporate into their current or next game.

**Business value:**
- Drives **asset library engagement** and asset download rate — monetizable via premium asset packs.
- Surfaces niche assets that would otherwise never be discovered (long-tail discovery problem).
- Reduces creative friction: a creator mid-build who sees the exact sprite they need stays in flow state.

**Key signals:** Current game's concept tags, creator's asset download history, co-download patterns (users who downloaded asset A also downloaded asset B), asset recency.

**Endpoint:** `GET /v1/recommendations/assets`

**Primary business metric:** asset_download_rate, premium_asset_conversion_rate

---

### 4. Creator Recommendations

**Purpose:** Recommend other creators to follow based on shared genre interests, remix lineage, and social graph proximity.

**Business value:**
- Grows the **social graph** — creator-to-creator follows increase notification surface area, keeping creators returning to see new content from followed creators.
- Increases **remix rate**: creators who follow active remixers are 40% more likely to remix (target benchmark).
- Supports community cohesion and guild/team formation for collaborative game projects.

**Key signals:** Shared genre tags, mutual followers, remix lineage (A remixed B's game → recommend B to A's followers), creator activity recency.

**Endpoint:** `GET /v1/recommendations/creators`

**Primary business metric:** creator_follow_rate, social_graph_density, notification_open_rate

---

## Business Metrics This Module Drives

| Metric | Definition | Primary Rec Type |
|--------|-----------|-----------------|
| DAU (Daily Active Users) | Unique users with ≥ 1 session per day | Game |
| session_length_seconds | Median seconds per session | Game |
| remix_rate | remixes / total_plays, 7-day rolling | Game |
| asset_download_rate | Downloads per active user per day | Asset |
| creator_follow_rate | New follows per active user per day | Creator |
| time_to_first_publish | Seconds from signup to first published game | Template |
| new_creator_D7_retention | % of new creators returning on day 7 | Template |

---

## Non-Goals

- **Real-time model inference** at serve time. All recommendations are pre-computed in nightly batch. Latency SLO is met via Redis cache reads, not model inference.
- **Content moderation.** The recommendation engine does not filter inappropriate content; that is the responsibility of the content moderation service. Items flagged by moderation are excluded via a blocklist at compute time.
- **Advertising / paid placement.** The rec engine is purely relevance-based. Sponsored slots are injected by a separate ad-serving layer downstream.
- **Cross-tenant recommendations.** Recommendations are scoped to a single tenant namespace. User-game interactions do not cross tenant boundaries.
