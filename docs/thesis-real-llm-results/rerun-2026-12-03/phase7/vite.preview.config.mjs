// Stand-in for apps/web/nginx.conf on this Windows machine (no nginx installed):
// serves the production build (apps/web/dist) on :8080 with SPA fallback and proxies
// /api and /socket.io (WebSocket) to the API on :3000, like the nginx config does.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../src/apps/web');
export default {
  root: web,
  build: { outDir: path.join(web, 'dist') },
  preview: {
    port: 8080,
    strictPort: true,
    cors: false, // vite preview would add Access-Control-Allow-Origin: * itself; nginx does not
    host: '127.0.0.1',
    proxy: {
      '/api': { target: 'http://127.0.0.1:3000' },
      '/socket.io': { target: 'http://127.0.0.1:3000', ws: true },
    },
  },
};
