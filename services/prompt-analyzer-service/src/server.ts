import express, { Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { VertexAI } from '@google-cloud/aiplatform';
import axios from 'axios';

const app = express();
const port = process.env.PORT || 3004;

// Middleware
app.use(express.json());

// Configuration
const vertexAI = new VertexAI({
  project: process.env.GCLOUD_PROJECT || 'game-studio',
  location: 'us-central1'
});

const conceptGraphServiceURL = process.env.CONCEPT_GRAPH_SERVICE_URL || 'http://localhost:3002';

// Initialize Vertex AI (simplified - in production would use proper authentication)
let generativeModel: any;
try {
  // This is a simplified initialization - in reality would need proper auth
  const model = vertexAI.predectionModel('gemini-1.5-pro-001');
  generativeModel = model;
} catch (error) {
  console.warn('Failed to initialize Vertex AI, using mock implementation:', error);
}

// Health check endpoint
app.get('/healthz', (req: Request, res: Response) => {
  res.status(200).send('OK');

// Analyze prompt endpoint
app.post('/v1/prompts/analyze', async (req: Request, res: Response) => {
  try {
    const { prompt } = req.body;

    if (!prompt || typeof prompt !== 'string' || prompt.trim() === '') {
      return res.status(400).json({ error: 'Prompt is required and must be a non-empty string' });
    }

    if (prompt.length > 2000) {
      return res.status(400).json({ error: 'Prompt exceeds maximum length of 2000 characters' });
    }

    // Parse intent using AI (or mock implementation)
    const intent = await parsePromptIntent(prompt);

    // Map intent to concept graph queries
    const conceptQuery = await mapIntentToConcepts(intent);

    // Generate response
    const response: ConceptGraphQueryResponse = {
      id: uuidv4(),
      prompt,
      intent,
      concept_query: conceptQuery,
      created_at: new Date().toISOString(),
    };

    res.status(200).json(response);
  } catch (error) {
    console.error('Prompt analysis error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Parse prompt intent using AI
async function parsePromptIntent(prompt: string): Promise<PromptIntent> {
  // If we have a real model, use it
  if (generativeModel) {
    try {
      const schema = {
        type: 'object',
        properties: {
          genre: { type: 'string' },
          mechanics: { type: 'array', items: { type: 'string' } },
          player_count: { type: 'string', enum: ['single_player', 'multiplayer', 'mmo'] },
          art_style: { type: 'string' },
          game_length: { type: 'string', enum: ['short', 'medium', 'long'] },
          perspective: { type: 'string', enum: ['top_down', 'side_scroller', 'first_person', 'third_person', 'isometric'] },
          mood: { type: 'string' },
          target_audience: { type: 'string', enum: ['children', 'teen', 'adult', 'mature'] }
        },
        required: ['genre', 'mechanics', 'player_count', 'art_style', 'game_length']
      };

      // In a real implementation, we would call the model with structured output
      const request = {
        instances: [{ prompt }],
        parameters: {
          temperature: 0.2,
          maxOutputTokens: 1024,
        }
      };

      // Mock response for now since we don't have real Vertex AI setup
      return mockParsePrompt(prompt);
    } catch (error) {
      console.error('AI parsing error:', error);
      return mockParsePrompt(prompt);
    }
  }

  // Fallback to mock implementation
  return mockParsePrompt(prompt);
}

// Mock implementation for intent parsing
function mockParsePrompt(prompt: string): PromptIntent {
  const lowerPrompt = prompt.toLowerCase();

  // Basic keyword matching for demo purposes
  const genres: Record<string, string> = {
    'roguelite': 'ROGUELITE',
    'roguelike': 'ROGUELIKE',
    'platformer': 'PLATFORMER',
    'rpgi': 'RPG',
    'rpg': 'RPG',
    'shooter': 'SHOOTER',
    'fps': 'FPS',
    'racing': 'RACING',
    'puzzle': 'PUZZLE',
    'strategy': 'STRATEGY',
    'simulation': 'SIMULATION',
    'sports': 'SPORTS',
    'fighting': 'FIGHTING'
  };

  const mechanics: Record<string, string[]> = {
    'jump': ['PLATFORMING', 'DOUBLE_JUMP'],
    'shoot': ['SHOOTING', 'PROJECTILE'],
    'craft': ['CRAFTING', 'RESOURCE_GATHERING'],
    'build': ['BUILDING', 'CONSTRUCTION'],
    'explore': ['EXPLORATION', 'OPEN_WORLD'],
    'fight': ['COMBAT', 'MELEE_COMBAT'],
    'puzzle': ['PUZZLE_SOLVING', 'LOGIC_PUZZLE'],
    'race': ['RACING', 'TIME_TRIAL'],
    'stealth': ['STEALTH', 'HIDDEN'],
    'survive': ['SURVIVAL', 'RESOURCE_MANAGEMENT']
  };

  let genre = 'RPG'; // Default
  let mechanicsList: string[] = ['BASIC_MOVEMENT']; // Default
  let playerCount: 'single_player' | 'multiplayer' | 'mmo' = 'single_player';
  let artStyle = 'pixel_art'; // Default
  let gameLength: 'short' | 'medium' | 'long' = 'medium';
  let perspective: 'top_down' | 'side_scroller' | 'first_person' | 'third_person' | 'isometric' = 'top_down';
  let mood = 'adventure'; // Default
  let targetAudience = 'teen'; // Default

  // Detect genre
  for (const [keyword, genreValue] of Object.entries(genres)) {
    if (lowerPrompt.includes(keyword)) {
      genre = genreValue as any;
      break;
    }
  }

  // Detect mechanics
  mechanicsList = [];
  for (const [keyword, mechanicList] of Object.entries(mechanics)) {
    if (lowerPrompt.includes(keyword)) {
      mechanicsList.push(...mechanicList);
    }
  }

  // Remove duplicates
  mechanicsList = [...new Set(mechanicsList)];

  // Ensure we have at least one mechanic
  if (mechanicsList.length === 0) {
    mechanicsList = ['BASIC_INTERACTION'];
  }

  // Detect player count
  if (lowerPrompt.includes('multiplayer') || lowerPrompt.includes('co-op') || lowerPrompt.includes('cooperative')) {
    playerCount = 'multiplayer';
  } else if (lowerPrompt.includes('mmo') || lowerPrompt.includes('massive')) {
    playerCount = 'mmo';
  }

  // Detect art style
  const artStyles: Record<string, string> = {
    'pixel': 'PIXEL_ART',
    '8bit': 'PIXEL_ART',
    '16bit': 'PIXEL_ART',
    'low poly': 'LOW_POLY_3D',
    'hand drawn': 'HAND_DRAWN',
    'cartoon': 'CARTOON',
    'realistic': 'REALISTIC_3D',
    '3d': 'REALISTIC_3D',
    '2d': 'FLAT_2D',
    'anime': 'ANIME_STYLE',
    'dark': 'DARK_FANTASY',
    'cyberpunk': 'CYBERPUNK'
  };

  for (const [keyword, styleValue] of Object.entries(artStyles)) {
    if (lowerPrompt.includes(keyword)) {
      artStyle = styleValue as any;
      break;
    }
  }

  // Detect game length
  if (lowerPrompt.includes('short') || lowerPrompt.includes('quick') || lowerPrompt.includes('mini')) {
    gameLength = 'short';
  } else if (lowerPrompt.includes('long') || lowerPrompt.includes('epic') || lowerPrompt.includes('expansive')) {
    gameLength = 'long';
  }

  // Detect perspective
  if (lowerPrompt.includes('first person') || lowerPrompt.includes('fps')) {
    perspective = 'first_person';
  } else if (lowerPrompt.includes('third person') || lowerPrompt.includes('over the shoulder')) {
    perspective = 'third_person';
  } else if (lowerPrompt.includes('side scroll') || lowerPrompt.includes('side-scroller') || lowerPrompt.includes('platformer')) {
    perspective = 'side_scroller';
  } else if (lowerPrompt.includes('isometric')) {
    perspective = 'isometric';
  } else if (lowerPrompt.includes('top down') || lowerPrompt.includes('top-down')) {
    perspective = 'top_down';
  }

  // Detect mood
  const moods: Record<string, string> = {
    'dark': 'DARK',
    'horror': 'HORROR',
    'scary': 'HORROR',
    'funny': 'COMEDY',
    'comedy': 'COMEDY',
    'cute': 'CUTE',
    'kawaii': 'KAWAII',
    'serious': 'SERIOUS',
    'epic': 'EPIC',
    'chill': 'CHILL',
    'relaxing': 'RELAXING'
  };

  for (const [keyword, moodValue] of Object.entries(moods)) {
    if (lowerPrompt.includes(keyword)) {
      mood = moodValue as any;
      break;
    }
  }

  // Detect target audience
  if (lowerPrompt.includes('kids') || lowerPrompt.includes('children') || lowerPrompt.includes('child')) {
    targetAudience = 'children';
  } else if (lowerPrompt.includes('adult') || lowerPrompt.includes('mature')) {
    targetAudience = 'adult';
  } else if (lowerPrompt.includes('teen') || lowerPrompt.includes('teenager')) {
    targetAudience = 'teen';
  }

  return {
    genre,
    mechanics: mechanicsList,
    player_count,
    art_style: artStyle,
    game_length,
    perspective,
    mood,
    target_audience: targetAudience
  };
}

// Map intent to concept graph queries
async function mapIntentToConcepts(intent: PromptIntent): Promise<ConceptQuery> {
  const { genre, mechanics, player_count, art_style, game_length, perspective, mood, target_audience } = intent;

  // Build concept IDs based on intent
  const conceptIds: string[] = [];

  // Add genre concept
  conceptIds.push(`genre_${genre.toLowerCase()}`);

  // Add mechanic concepts
  for (const mechanic of mechanics) {
    conceptIds.push(`mechanic_${mechanic.toLowerCase()}`);
  }

  // Add player count concept
  conceptIds.push(`player_count_${player_count}`);

  // Add art style concept
  conceptIds.push(`aesthetic_${art_style.toLowerCase()}`);

  // Add game length concept
  conceptIds.push(`progression_${game_length}_length`);

  // Add perspective concept
  conceptIds.push(`platform_constraint_${perspective}`);

  // Add mood concept (could map to aesthetic or game feel)
  conceptIds.push(`game_feel_${mood.toLowerCase()}`);

  // Add target audience concept (could map to player psychology)
  conceptIds.push(`player_psychology_${target_audience}_audience`);

  # Query concept graph service for these concepts and their compatibility
  try {
    # We would normally make HTTP requests to the concept graph service
    # For this mock implementation, we'll return a structured response

    return {
      concept_ids: conceptIds,
      compatibility_query: {
        required_concepts: conceptIds.filter(id =>
          id.includes('genre_') ||
          id.includes('mechanic_') ||
          id.includes('player_count_')
        ),
        enhancing_concepts: conceptIds.filter(id =>
          id.includes('aesthetic_') ||
          id.includes('game_feel_') ||
          id.includes('platform_constraint_')
        ),
        constraints: []
      },
      estimated_compatibility_score: 0.85
    };
  } catch (error) {
    console.error('Error querying concept graph service:', error);
    # Return a basic query even if service is unavailable
    return {
      concept_ids: conceptIds,
      compatibility_query: {
        required_concepts: conceptIds,
        enhancing_concepts: [],
        constraints: []
      },
      estimated_compatibility_score: 0.5
    };
  }
}

// Start server
async function startServer() {
  app.listen(port, () => {
    console.log(`Prompt analyzer service running on port ${port}`);
  });
}

startServer().catch(console.error);

// Types
interface PromptIntent {
  genre: string;
  mechanics: string[];
  player_count: 'single_player' | 'multiplayer' | 'mmo';
  art_style: string;
  game_length: 'short' | 'medium' | 'long';
  perspective: 'top_down' | 'side_scroller' | 'first_person' | 'third_person' | 'isometric';
  mood: string;
  target_audience: 'children' | 'teen' | 'adult' | 'mature';
}

interface ConceptQuery {
  concept_ids: string[];
  compatibility_query: {
    required_concepts: string[];
    enhancing_concepts: string[];
    constraints: string[];
  };
  estimated_compatibility_score: number;
}

interface ConceptGraphQueryResponse {
  id: string;
  prompt: string;
  intent: PromptIntent;
  concept_query: ConceptQuery;
  created_at: string;
}