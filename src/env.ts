import dotenv from 'dotenv';

// Load .env with override so explicit environment file settings take precedence over stale shell defaults
dotenv.config({ override: true });
