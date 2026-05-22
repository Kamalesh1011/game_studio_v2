import express, { Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { Pool } from 'pg';
import Redis from 'redis';

const app = express();
const port = process.env.PORT || 3002;

// Middleware
app.use(express.json());

// Configuration
const postgresPool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const redisClient = Redis.createClient({
  url: process.env.REDIS_URL
});

// Concept types from the specification
export type ConceptType =
  | 'MECHANIC'
  | 'GENRE'
  | 'AESTHETIC'
  | 'PROGRESSION_SYSTEM'
  | 'ECONOMY'
  | 'NARRATIVE_STRUCTURE'
  | 'MULTIPLAYER_MODE'
  | 'PLATFORM_CONSTRAINT'
  | 'GAME_FEEL'
  | 'PLAYER_PSYCHOLOGY';

export type EdgeType =
  | 'REQUIRES'
  | 'ENHANCES'
  | 'CONFLICTS_WITH'
  | 'COMPOSED_OF'
  | 'DEPRECATED_BY';

export interface ConceptNode {
  id: string;
  type: ConceptType;
  name: string;
  description?: string;
  properties?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface ConceptEdge {
  id: string;
  source_id: string;
  target_id: string;
  type: EdgeType;
  weight: number; // 0.0 to 1.0
  conditions?: Record<string, unknown>;
  created_at: string;
}

// Initialize database
async function initializeDB() {
  // Create tables
  const createTablesQuery = `
    CREATE TABLE IF NOT EXISTS concept_nodes (
      id UUID PRIMARY KEY,
      type VARCHAR(50) NOT NULL,
      name VARCHAR(255) NOT NULL,
      description TEXT,
      properties JSONB,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS concept_edges (
      id UUID PRIMARY KEY,
      source_id UUID REFERENCES concept_nodes(id) ON DELETE CASCADE,
      target_id UUID REFERENCES concept_nodes(id) ON DELETE CASCADE,
      type VARCHAR(50) NOT NULL,
      weight DECIMAL(3,2) NOT NULL CHECK (weight >= 0.0 AND weight <= 1.0),
      conditions JSONB,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    -- Indexes for performance
    CREATE INDEX IF NOT EXISTS idx_nodes_type ON concept_nodes(type);
    CREATE INDEX IF NOT EXISTS idx_nodes_name ON concept_nodes(name);
    CREATE INDEX IF NOT EXISTS idx_edges_source ON concept_edges(source_id);
    CREATE INDEX IF NOT EXISTS idx_edges_target ON concept_edges(target_id);
    CREATE INDEX IF NOT EXISTS idx_edges_type ON concept_edges(type);
  `;

  await postgresPool.query(createTablesQuery);

  // Connect to Redis
  await redisClient.connect();

  console.log('Database initialized');
}

// Health check endpoint
app.get('/healthz', (req: Request, res: Response) => {
  res.status(200).send('OK');
});

// Create concept node
app.post('/v1/concepts', async (req: Request, res: Response) => {
  try {
    const { type, name, description, properties } = req.body;

    // Validate concept type
    const validTypes: ConceptType[] = [
      'MECHANIC', 'GENRE', 'AESTHETIC', 'PROGRESSION_SYSTEM', 'ECONOMY',
      'NARRATIVE_STRUCTURE', 'MULTIPLAYER_MODE', 'PLATFORM_CONSTRAINT',
      'GAME_FEEL', 'PLAYER_PSYCHOLOGY'
    ];

    if (!validTypes.includes(type as ConceptType)) {
      return res.status(400).json({ error: 'Invalid concept type' });
    }

    if (!name || typeof name !== 'string') {
      return res.status(400).json({ error: 'Name is required and must be a string' });
    }

    const conceptId = uuidv4();
    const now = new Date().toISOString();

    const insertQuery = `
      INSERT INTO concept_nodes (id, type, name, description, properties, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING *
    `;

    const values = [
      conceptId,
      type,
      name,
      description || null,
      properties ? JSON.stringify(properties) : null,
      now,
      now
    ];

    const result = await postgresPool.query(insertQuery, values);
    const concept = result.rows[0];

    // Cache in Redis for fast lookup
    await redisClient.setEx(
      `concept:${conceptId}`,
      3600, // 1 hour TTL
      JSON.stringify(concept)
    );

    res.status(201).json(concept);
  } catch (error) {
    console.error('Create concept error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get concept node
app.get('/v1/concepts/:conceptId', async (req: Request, res: Response) => {
  try {
    const { conceptId } = req.params;

    // Try Redis cache first
    const cached = await redisClient.get(`concept:${conceptId}`);
    if (cached) {
      return res.status(200).json(JSON.parse(cached));
    }

    // Fallback to PostgreSQL
    const query = 'SELECT * FROM concept_nodes WHERE id = $1';
    const result = await postgresPool.query(query, [conceptId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Concept not found' });
    }

    const concept = result.rows[0];

    // Cache the result
    await redisClient.setEx(
      `concept:${conceptId}`,
      3600,
      JSON.stringify(concept)
    );

    res.status(200).json(concept);
  } catch (error) {
    console.error('Get concept error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Create concept edge
app.post('/v1/concepts/:sourceId/edges', async (req: Request, res: Response) => {
  try {
    const { sourceId } = req.params;
    const { targetId, type, weight, conditions } = req.body;

    // Validate edge type
    const validTypes: EdgeType[] = [
      'REQUIRES', 'ENHANCES', 'CONFLICTS_WITH', 'COMPOSED_OF', 'DEPRECATED_BY'
    ];

    if (!validTypes.includes(type as EdgeType)) {
      return res.status(400).json({ error: 'Invalid edge type' });
    }

    if (weight === undefined || weight === null || typeof weight !== 'number' || weight < 0 || weight > 1) {
      return res.status(400).json({ error: 'Weight must be a number between 0.0 and 1.0' });
    }

    // Validate that both concepts exist
    const [sourceCheck, targetCheck] = await Promise.all([
      postgresPool.query('SELECT id FROM concept_nodes WHERE id = $1', [sourceId]),
      postgresPool.query('SELECT id FROM concept_nodes WHERE id = $1', [targetId])
    ]);

    if (sourceCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Source concept not found' });
    }

    if (targetCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Target concept not found' });
    }

    const edgeId = uuidv4();
    const now = new Date().toISOString();

    const insertQuery = `
      INSERT INTO concept_edges (id, source_id, target_id, type, weight, conditions, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING *
    `;

    const values = [
      edgeId,
      sourceId,
      targetId,
      type,
      weight,
      conditions ? JSON.stringify(conditions) : null,
      now
    ];

    const result = await postgresPool.query(insertQuery, values);
    const edge = result.rows[0];

    // Invalidate relevant caches
    await redisClient.del(`concept:${sourceId}`);
    await redisClient.del(`concept:${targetId}`);
    await redisClient.del(`compatible:${sourceId}`);

    res.status(201).json(edge);
  } catch (error) {
    console.error('Create edge error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get compatible concepts
app.get('/v1/concepts/:conceptId/compatible', async (req: Request, res: Response) => {
  try {
    const { conceptId } = req.params;

    // Check cache first
    const cached = await redisClient.get(`compatible:${conceptId}`);
    if (cached) {
      return res.status(200).json(JSON.parse(cached));
    }

    // Verify concept exists
    const conceptCheck = await postgresPool.query('SELECT id FROM concept_nodes WHERE id = $1', [conceptId]);
    if (conceptCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Concept not found' });
    }

    # Find compatible concepts based on ENHANCES edges (weight > 0.5)
    # Also include concepts connected via REQUIRES (both directions)
    # Exclude concepts with CONFLICTS_WITH edges

    const query = `
      WITH enhanced AS (
        SELECT DISTINCT cn.*
        FROM concept_nodes cn
        JOIN concept_edges ce ON cn.id = ce.target_id
        WHERE ce.source_id = $1
          AND ce.type = 'ENHANCES'
          AND ce.weight > 0.5
      ), required AS (
        SELECT DISTINCT cn.*
        FROM concept_nodes cn
        JOIN concept_edges ce ON cn.id = ce.target_id
        WHERE ce.source_id = $1 AND ce.type = 'REQUIRES'
        UNION
        SELECT DISTINCT cn.*
        FROM concept_nodes cn
        JOIN concept_edges ce ON cn.id = ce.source_id
        WHERE ce.target_id = $1 AND ce.type = 'REQUIRES'
      ), conflicting AS (
        SELECT DISTINCT cn.id
        FROM concept_nodes cn
        JOIN concept_edges ce ON cn.id = ce.target_id
        WHERE ce.source_id = $1 AND ce.type = 'CONFLICTS_WITH'
        UNION
        SELECT DISTINCT cn.id
        FROM concept_nodes cn
        JOIN concept_edges ce ON cn.id = ce.source_id
        WHERE ce.target_id = $1 AND ce.type = 'CONFLICTS_WITH'
      )
      SELECT DISTINCT cn.*
      FROM concept_nodes cn
      LEFT JOIN conflicting cf ON cn.id = cf.id
      WHERE (cn.id IN (SELECT id FROM enhanced)
             OR cn.id IN (SELECT id FROM required))
        AND cf.id IS NULL
        AND cn.id != $1
      ORDER BY cn.name
      LIMIT 100
    `;

    const result = await postgresPool.query(query, [conceptId]);
    const compatibleConcepts = result.rows.map(row => ({
      ...row,
      properties: row.properties ? JSON.parse(row.properties) : undefined
    }));

    // Cache for 5 minutes (compatibility doesn't change frequently)
    await redisClient.setEx(
      `compatible:${conceptId}`,
      300,
      JSON.stringify(compatibleConcepts)
    );

    res.status(200).json(compatibleConcepts);
  } catch (error) {
    console.error('Get compatible concepts error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// List concepts (with optional filtering)
app.get('/v1/concepts', async (req: Request, res: Response) => {
  try {
    const { type, limit = 50, offset = 0 } = req.query;

    let query = 'SELECT * FROM concept_nodes';
    const params: any[] = [];
    let paramIndex = 1;

    if (type) {
      query += ` WHERE type = $${paramIndex++}`;
      params.push(type);
    }

    query += ` ORDER BY created_at DESC LIMIT $${paramIndex++} OFFSET $${paramIndex++}`;
    params.push(parseInt(limit as string), parseInt(offset as string));

    const result = await postgresPool.query(query, params);
    const concepts = result.rows.map(row => ({
      ...row,
      properties: row.properties ? JSON.parse(row.properties) : undefined
    }));

    res.status(200).json(concepts);
  } catch (error) {
    console.error('List concepts error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Start server
async function startServer() {
  await initializeDB();

  app.listen(port, () => {
    console.log(`Concept graph service running on port ${port}`);
  });
}

startServer().catch(console.error);