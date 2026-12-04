import { createApp } from './src/app.js';
import { createConfig, loadEnvFile } from './src/config.js';

loadEnvFile();
const config = createConfig(process.env);

if (config.defaultPlayerTagWarning) {
  console.warn(`[config] DEFAULT_PLAYER_TAG ignored: ${config.defaultPlayerTagWarning}`);
}

if (config.demoMode) {
  console.warn('[config] DEMO_MODE=true — serving sample data instead of the official API.');
} else if (!config.token) {
  console.warn('[config] CLASH_ROYALE_API_TOKEN is not set. Copy .env.example to .env and add your token.');
}

if (config.allowedCidrs.length > 0) {
  console.info(`[config] API token is restricted to IP(s): ${config.allowedCidrs.join(', ')}`);
}

const server = createApp(config);

server.listen(config.port, config.host, () => {
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  console.log(`Clash Royale win/loss server running on http://${config.host}:${port}`);
});

function shutdown(signal) {
  console.log(`\nReceived ${signal}, shutting down...`);
  server.close(() => process.exit(0));
  // Force-close idle keep-alive connections so restarts are immediate.
  server.closeIdleConnections?.();
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
