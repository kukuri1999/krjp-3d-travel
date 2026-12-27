import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Packages per chunk. Their dependencies follow them. A plain list for `manualChunks` would put
 * React into the three.js chunk, which depends on it too, and leave its own chunk empty.
 */
const VENDOR_CHUNKS: [chunk: string, packages: string[]][] = [
  ['vendor-react', ['react', 'react-dom', 'scheduler']],
  ['vendor-three', ['three', '@react-three/fiber', '@react-three/drei']],
  ['vendor-leaflet', ['leaflet']],
];

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    host: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: (id) =>
          VENDOR_CHUNKS.find(([, packages]) =>
            packages.some((name) => id.includes(`/node_modules/${name}/`)),
          )?.[0],
      },
    },
  },
});
