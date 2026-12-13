// Serves the whole repo for the test index: node serve.mjs [port]  ->  http://127.0.0.1:8000/
import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { serve } from './webcodecs/tests/server.mjs';
const { url } = await serve(path.dirname(fileURLToPath(import.meta.url)), +(process.argv[2] || 8000));
console.log(url);
