import express, { Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { Storage } from '@google-cloud/storage';
import multer from 'multer';
import { Pool } from 'pg';
import sharp from 'sharp';

const app = express();
const port = process.env.PORT || 3001;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Configuration
const storage = new Storage({
  projectId: process.env.GCLOUD_PROJECT,
  keyFilename: process.env.GCLOUD_KEY_FILE,
});
const bucketName = process.env.ASSETS_BUCKET || 'game-assets';
const bucket = storage.bucket(bucketName);

// PostgreSQL connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// Multer configuration for file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 100 * 1024 * 1024, // 100MB limit
  },
});

// Initialize database
async function initializeDB() {
  const createTableQuery = `
    CREATE TABLE IF NOT EXISTS assets (
      id UUID PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      type VARCHAR(50) NOT NULL,
      size BIGINT NOT NULL,
      bucket_path VARCHAR(500) NOT NULL,
      metadata JSONB,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_assets_type ON assets(type);
    CREATE INDEX IF NOT EXISTS idx_assets_created_at ON assets(created_at);
  `;

  await pool.query(createTableQuery);
}

// Health check endpoint
app.get('/healthz', (req: Request, res: Response) => {
  res.status(200).send('OK');
});

// Asset upload endpoint
app.post('/v1/assets/upload', upload.single('file'), async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file provided' });
    }

    const assetId = uuidv4();
    const file = req.file;
    const timestamp = Date.now();

    // Determine file type
    const type = file.mimetype.split('/')[0]; // image, video, audio, etc.
    const subtype = file.mimetype.split('/')[1]; // png, jpeg, mp4, etc.

    // Generate bucket path
    const bucketPath = `assets/${assetId}/${file.originalname}`;

    // Upload to Cloud Storage
    const blob = bucket.file(bucketPath);
    const blobStream = blob.createWriteStream({
      metadata: {
        contentType: file.mimetype,
        metadata: {
          originalName: file.originalname,
          uploadedBy: req.user?.id || 'anonymous',
        }
      }
    });

    blobStream.on('error', (err) => {
      return res.status(500).json({ error: `Unable to upload: ${err}` });
    });

    blobStream.on('finish', async () => {
      // Create thumbnail for images
      let thumbnailPath = null;
      if (type === 'image') {
        try {
          thumbnailPath = await createThumbnail(file.buffer, assetId);
        } catch (err) {
          console.warn('Thumbnail creation failed:', err);
        }
      }

      // Save asset metadata to database
      const insertQuery = `
        INSERT INTO assets (id, name, type, size, bucket_path, metadata)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING *
      `;

      const values = [
        assetId,
        file.originalname,
        subtype,
        file.size,
        bucketPath,
        JSON.stringify({
          originalName: file.originalname,
          mimetype: file.mimetype,
          thumbnailPath,
          uploadedBy: req.user?.id || 'anonymous',
          uploadTimestamp: timestamp,
        })
      ];

      const result = await pool.query(insertQuery, values);

      // Generate signed URL for direct access (valid for 1 hour)
      const [url] = await blob.getSignedUrl({
        action: 'read',
        expires: Date.now() + 3600 * 1000, // 1 hour
      });

      res.status(201).json({
        id: assetId,
        name: file.originalname,
        type: subtype,
        size: file.size,
        bucketPath,
        downloadUrl: url,
        thumbnailPath,
        createdAt: new Date().toISOString(),
      });
    });

    blobStream.end(file.buffer);
  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get asset metadata
app.get('/v1/assets/:assetId', async (req: Request, res: Response) => {
  try {
    const { assetId } = req.params;

    const query = 'SELECT * FROM assets WHERE id = $1';
    const result = await pool.query(query, [assetId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Asset not found' });
    }

    const asset = result.rows[0];

    // Generate signed URL for download
    const [url] = await bucket.file(asset.bucket_path).getSignedUrl({
      action: 'read',
      expires: Date.now() + 3600 * 1000, // 1 hour
    });

    res.status(200).json({
      id: asset.id,
      name: asset.name,
      type: asset.type,
      size: asset.size,
      bucketPath: asset.bucket_path,
      metadata: asset.metadata,
      downloadUrl: url,
      createdAt: asset.created_at,
      updatedAt: asset.updated_at,
    });
  } catch (error) {
    console.error('Get asset error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Delete asset
app.delete('/v1/assets/:assetId', async (req: Request, res: Response) => {
  try {
    const { assetId } = req.params;

    // Get asset info first
    const selectQuery = 'SELECT bucket_path FROM assets WHERE id = $1';
    const selectResult = await pool.query(selectQuery, [assetId]);

    if (selectResult.rows.length === 0) {
      return res.status(404).json({ error: 'Asset not found' });
    }

    const bucketPath = selectResult.rows[0].bucket_path;

    // Delete from Cloud Storage
    await bucket.file(bucketPath).delete();

    // Delete thumbnail if exists
    const asset = selectResult.rows[0];
    if (asset.metadata && typeof asset.metadata === 'object' && asset.metadata.thumbnailPath) {
      try {
        await bucket.file(asset.metadata.thumbnailPath).delete();
      } catch (err) {
        console.warn('Failed to delete thumbnail:', err);
      }
    }

    // Delete from database
    const deleteQuery = 'DELETE FROM assets WHERE id = $1';
    await pool.query(deleteQuery, [assetId]);

    res.status(204).send();
  } catch (error) {
    console.error('Delete asset error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get signed URL for asset
app.get('/v1/assets/signed-url/:assetId', async (req: Request, res: Response) => {
  try {
    const { assetId } = req.params;
    const { expiration } = req.query;

    const query = 'SELECT bucket_path FROM assets WHERE id = $1';
    const result = await pool.query(query, [assetId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Asset not found' });
    }

    const bucketPath = result.rows[0].bucket_path;
    const expiresIn = expiration ? parseInt(expiration as string) * 1000 : 3600 * 1000; // Default 1 hour

    const [url] = await bucket.file(bucketPath).getSignedUrl({
      action: 'read',
      expires: Date.now() + expiresIn,
    });

    res.status(200).json({
      url,
      expiresIn: Math.floor(expiresIn / 1000),
    });
  } catch (error) {
    console.error('Signed URL error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Helper function to create thumbnail
async function createThumbnail buffer: Buffer, assetId: string): Promise<string> {
  const thumbnailBuffer = await sharp(buffer)
    .resize(256, 256, { fit: 'inside' })
    .toFormat('jpeg')
    .jpeg({ quality: 80 })
    .toBuffer();

  const thumbnailPath = `thumbnails/${assetId}-thumb.jpg`;
  const thumbnailBlob = bucket.file(thumbnailPath);
  const thumbnailStream = thumbnailBlob.createWriteStream({
    metadata: {
      contentType: 'image/jpeg',
    }
  });

  return new Promise((resolve, reject) => {
    thumbnailStream.on('error', (err) => reject(err));
    thumbnailStream.on('finish', () => resolve(thumbnailPath));
    thumbnailStream.end(thumbnailBuffer);
  });
}

// Start server
async function startServer() {
  await initializeDB();

  app.listen(port, () => {
    console.log(`Asset service running on port ${port}`);
  });
}

startServer().catch(console.error);