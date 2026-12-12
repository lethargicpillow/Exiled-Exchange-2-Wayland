// The authenticated transport must be ready before the first /config fetch
// or a configuration recovery that sends a WebSocket message.
export async function startHost(
  host: { init(): Promise<void> },
  initConfig: () => Promise<void>,
): Promise<void> {
  await host.init();
  await initConfig();
}
