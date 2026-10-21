import { buildLicenseApp } from './app';
import { ConfigError, loadConfig } from './config';

try {
  const config = loadConfig();
  const app = await buildLicenseApp({ config });
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(error.message);
    process.exit(2);
  }
  throw error;
}
