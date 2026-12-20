import { defineConfig } from 'vite';
import framer from 'vite-plugin-framer';
import mkcert from 'vite-plugin-mkcert';

export default defineConfig({
  plugins: [mkcert(), framer()],
});
