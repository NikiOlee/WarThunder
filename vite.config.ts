import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

function disableClientHmrWsPlugin(): Plugin {
  return {
    name: 'disable-client-hmr-ws',
    apply: 'serve',
    enforce: 'post',
    transform(code, id) {
      if (id.replace(/\\/g, '/').endsWith('vite/dist/client/client.mjs')) {
        return code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR WebSocket disabled in cloud reverse-proxy environment */',
        );
      }
      return null;
    },
  };
}

export default defineConfig(() => {
  const [repoOwner, repoName] = (process.env.GITHUB_REPOSITORY || '').split('/');
  const isUserPagesRepo =
    !!repoOwner && repoName?.toLowerCase() === `${repoOwner.toLowerCase()}.github.io`;
  const base =
    process.env.VITE_BASE ||
    (process.env.GITHUB_ACTIONS === 'true' && repoName && !isUserPagesRepo
      ? `/${repoName}/`
      : '/');

  const isCloudHttpsProxy = Boolean(
    process.env.K_SERVICE ||
      process.env.CLOUD_RUN_SERVICE ||
      process.env.APP_URL?.startsWith('https://'),
  );
  const disableHmr =
    process.env.DISABLE_HMR === 'true' ||
    (isCloudHttpsProxy && process.env.ENABLE_CLOUD_HMR !== 'true');

  return {
    base,
    plugins: [
      // ...
      react(),
      tailwindcss(),
      ...(disableHmr ? [disableClientHmrWsPlugin()] : []),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // Disable HMR & file watching when DISABLE_HMR=true or behind Cloud Run reverse proxy
      // (unless ENABLE_CLOUD_HMR=true, which routes WS upgrades over wss:// port 443).
      hmr: !disableHmr,
      ws: disableHmr
        ? (false as const)
        : isCloudHttpsProxy
          ? {protocol: 'wss' as const, clientPort: 443}
          : undefined,
      watch: disableHmr ? null : {},
    },
  };
});
