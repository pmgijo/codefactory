import { startE2eServer } from "./server";

/**
 * Start one real CodeFactory server for the run and hand its URLs to the tests through the
 * environment (workers inherit it). Returns the teardown.
 */
export default async function globalSetup() {
  const server = await startE2eServer();
  process.env.CODEFACTORY_E2E_URL = server.url;
  process.env.CODEFACTORY_E2E_LAUNCH_URL = server.launchUrl;
  process.env.CODEFACTORY_E2E_REPO = server.repo;
  process.env.CODEFACTORY_E2E_TOKEN = server.token;
  process.env.CODEFACTORY_E2E_HOME = server.home;
  process.env.CODEFACTORY_E2E_USER_HOME = server.userHome;
  return async () => {
    await server.stop();
  };
}
