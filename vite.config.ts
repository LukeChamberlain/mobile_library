import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const nodeProcess = (globalThis as typeof globalThis & {
  process?: { env?: Record<string, string | undefined> };
}).process;

export default defineConfig({
  base: nodeProcess?.env?.GITHUB_ACTIONS === 'true' ? '/mobile_library/' : '/',
  plugins: [react()],
});
