import { cpSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
cpSync(fileURLToPath(new URL('../src/research-assets/', import.meta.url)),
  fileURLToPath(new URL('../dist/research-assets/', import.meta.url)), { recursive:true });
