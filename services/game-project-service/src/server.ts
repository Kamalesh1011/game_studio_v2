import express, { Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { Pool } from 'pg';

const app = express();
const port = process.env.PORT || 3003;

// Middleware
app.use(express.json());

// Configuration
const postgresPool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// Initialize database
async function initializeDB() {
  const createTablesQuery = `
    CREATE TABLE IF NOT EXISTS game_projects (
      id UUID PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      owner_id UUID NOT NULL,
      collaboration_token VARCHAR(255),
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS game_scenes (
      id UUID PRIMARY KEY,
      project_id UUID REFERENCES game_projects(id) ON DELETE CASCADE,
      name VARCHAR(255) NOT NULL,
      width INTEGER NOT NULL DEFAULT 1280,
      height INTEGER NOT NULL DEFAULT 720,
      background_color VARCHAR(7) DEFAULT '#1a1a2e',
      root_component_ids UUID[] DEFAULT '{}',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS game_components (
      id UUID PRIMARY KEY,
      scene_id UUID REFERENCES game_scenes(id) ON DELETE CASCADE,
      type VARCHAR(50) NOT NULL,
      name VARCHAR(255) NOT NULL,
      transform JSONB NOT NULL,
      properties JSONB,
      parent_id UUID REFERENCES game_components(id) ON DELETE SET NULL,
      children UUID[] DEFAULT '{}',
      z_index INTEGER DEFAULT 0,
      visible BOOLEAN DEFAULT TRUE,
      locked BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS game_versions (
      id UUID PRIMARY KEY,
      project_id UUID REFERENCES game_projects(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      changelog TEXT,
      created_by UUID NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      scene_data JSONB NOT NULL,
      components_data JSONB NOT NULL
    );

    CREATE TABLE IF NOT EXISTS game_forks (
      id UUID PRIMARY KEY,
      original_project_id UUID REFERENCES game_projects(id) ON DELETE CASCADE,
      forked_project_id UUID REFERENCES game_projects(id) ON DELETE CASCADE,
      forked_by UUID NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    -- Indexes for performance
    CREATE INDEX IF NOT EXISTS idx_projects_owner ON game_projects(owner_id);
    CREATE INDEX IF NOT EXISTS idx_scenes_project ON game_scenes(project_id);
    CREATE INDEX IF NOT EXISTS idx_components_scene ON game_components(scene_id);
    CREATE INDEX IF NOT EXISTS idx_versions_project ON game_versions(project_id);
    CREATE INDEX IF NOT EXISTS idx_forks_original ON game_forks(original_project_id);
  `;

  await postgresPool.query(createTablesQuery);
  console.log('Database initialized');
}

// Health check endpoint
app.get('/healthz', (req: Request, res: Response) => {
  res.status(200).send('OK');
});

// Create a new game project
app.post('/v1/games', async (req: Request, res: Response) => {
  try {
    const { name, template_id, owner_id } = req.body;

    if (!name || typeof name !== 'string') {
      return res.status(400).json({ error: 'Name is required and must be a string' });
    }

    if (!owner_id) {
      return res.status(400).json({ error: 'Owner ID is required' });
    }

    const projectId = uuidv4();
    const collaborationToken = uuidv4(); // Simple token for collaboration
    const now = new Date().toISOString();

    // Insert project
    const projectQuery = `
      INSERT INTO game_projects (id, name, owner_id, collaboration_token, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `;

    const projectValues = [projectId, name, owner_id, collaborationToken, now, now];
    const projectResult = await postgresPool.query(projectQuery, projectValues);

    // Create default scene
    const sceneId = uuidv4();
    const sceneQuery = `
      INSERT INTO game_scenes (id, project_id, name, width, height, background_color, root_component_ids, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *
    `;

    const sceneValues = [sceneId, projectId, 'Main Scene', 1280, 720, '#1a1a2e', '{}', now, now];
    const sceneResult = await postgresPool.query(sceneQuery, sceneValues);

    // Create initial version (version 1)
    const versionId = uuidv4();
    const versionQuery = `
      INSERT INTO game_versions (id, project_id, version_number, changelog, created_by, scene_data, components_data)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `;

    const sceneData = {
      id: sceneId,
      name: 'Main Scene',
      width: 1280,
      height: 720,
      background_color: '#1a1a2e',
      root_component_ids: [],
    };

    const componentsData = {
      components: [],
      nextId: 1
    };

    const versionValues = [versionId, projectId, 1, 'Initial version', owner_id,
      JSON.stringify(sceneData), JSON.stringify(componentsData)];
    await postgresPool.query(versionQuery, versionValues);

    res.status(201).json({
      id: projectResult.rows[0].id,
      name: projectResult.rows[0].name,
      owner_id: projectResult.rows[0].owner_id,
      collaboration_token: projectResult.rows[0].collaboration_token,
      created_at: projectResult.rows[0].created_at,
      updated_at: projectResult.rows[0].updated_at,
      default_scene_id: sceneId
    });
  } catch (error) {
    console.error('Create project error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get game project
app.get('/v1/games/:gameId', async (req: Request, res: Response) => {
  try {
    const { gameId } = req.params;

    const projectQuery = `
      SELECT p.*, s.id as default_scene_id, s.name as default_scene_name
      FROM game_projects p
      LEFT JOIN game_scenes s ON p.id = s.project_id AND s.root_component_ids = '{}'::uuid[]
      WHERE p.id = $1
    `;

    const result = await postgresPool.query(projectQuery, [gameId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Game project not found' });
    }

    const project = result.rows[0];

    res.status(200).json({
      id: project.id,
      name: project.name,
      owner_id: project.owner_id,
      collaboration_token: project.collaboration_token,
      created_at: project.created_at,
      updated_at: project.updated_at,
      default_scene_id: project.default_scene_id,
      default_scene_name: project.default_scene_name
    });
  } catch (error) {
    console.error('Get project error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Update game project
app.patch('/v1/games/:gameId', async (req: Request, res: Response) => {
  try {
    const { gameId } = req.params;
    const { name } = req.body;

    const updates: string[] = [];
    const values: any[] = [];
    let paramIndex = 1;

    if (name !== undefined) {
      if (typeof name !== 'string') {
        return res.status(400).json({ error: 'Name must be a string' });
      }
      updates.push(`name = $${paramIndex++}`);
      values.push(name);
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }

    updates.push(`updated_at = $${paramIndex++}`);
    values.push(new Date().toISOString());
    values.push(gameId); // for WHERE clause

    const query = `
      UPDATE game_projects
      SET ${updates.join(', ')}
      WHERE id = $${paramIndex}
      RETURNING *
    `;

    const result = await postgresPool.query(query, values);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Game project not found' });
    }

    res.status(200).json(result.rows[0]);
  } catch (error) {
    console.error('Update project error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Fork game project
app.post('/v1/games/:gameId/fork', async (req: Request, res: Response) => {
  try {
    const { gameId } = req.params;
    const { forked_by } = req.body;

    if (!forked_by) {
      return res.status(400).json({ error: 'Forked by user ID is required' });
    }

    // Get original project
    const projectQuery = 'SELECT * FROM game_projects WHERE id = $1';
    const projectResult = await postgresPool.query(projectQuery, [gameId]);

    if (projectResult.rows.length === 0) {
      return res.status(404).json({ error: 'Game project not found' });
    }

    const originalProject = projectResult.rows[0];

    // Create forked project
    const forkedProjectId = uuidv4();
    const collaborationToken = uuidv4();
    const now = new Date().toISOString();

    const forkedProjectQuery = `
      INSERT INTO game_projects (id, name, owner_id, collaboration_token, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `;

    const forkedProjectValues = [
      forkedProjectId,
      `${originalProject.name} (Fork)`,
      forked_by,
      collaborationToken,
      now,
      now
    ];

    const forkedProjectResult = await postgresPool.query(forkedProjectQuery, forkedProjectValues);

    // Copy scenes and components (simplified - in reality would do deep copy)
    // For now, we'll just record the fork relationship

    const forkRecordQuery = `
      INSERT INTO game_forks (id, original_project_id, forked_project_id, forked_by, created_at)
      VALUES ($1, $2, $3, $4, $5)
    `;

    const forkId = uuidv4();
    const forkRecordValues = [forkId, gameId, forkedProjectId, forked_by, now];
    await postgresPool.query(forkRecordQuery, forkRecordValues);

    res.status(201).json({
      id: forkedProjectResult.rows[0].id,
      name: forkedProjectResult.rows[0].name,
      owner_id: forkedProjectResult.rows[0].owner_id,
      collaboration_token: forkedProjectResult.rows[0].collaboration_token,
      created_at: forkedProjectResult.rows[0].created_at,
      updated_at: forkedProjectResult.rows[0].updated_at,
      forked_from: gameId
    });
  } catch (error) {
    console.error('Fork project error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get project versions
app.get('/v1/games/:gameId/versions', async (req: Request, res: Response) => {
  try {
    const { gameId } = req.params;

    const query = `
      SELECT id, version_number, changelog, created_by, created_at
      FROM game_versions
      WHERE project_id = $1
      ORDER BY version_number DESC
    `;

    const result = await postgresPool.query(query, [gameId]);

    const versions = result.rows.map(version => ({
      id: version.id,
      version_number: version.version_number,
      changelog: version.changelog,
      created_by: version.created_by,
      created_at: version.created_at
    }));

    res.status(200).json(versions);
  } catch (error) {
    console.error('Get versions error:', error);
    res.status(500).json({ error: 'Internal server error' );
  }
});

// Start server
async function startServer() {
  await initializeDB();

  app.listen(port, () => {
    console.log(`Game project service running on port ${port}`);
  });
}

startServer().catch(console.error);