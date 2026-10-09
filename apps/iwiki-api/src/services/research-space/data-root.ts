import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
/** Deployment override is optional; build copies audited source assets next to the emitted API. */
export const researchDataRoot = process.env.RESEARCH_DATA_DIR?.trim()
  || resolve(dirname(fileURLToPath(import.meta.url)), '../../research-assets');
