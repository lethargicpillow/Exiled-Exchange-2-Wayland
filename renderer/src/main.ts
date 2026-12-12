import { createApp, watch } from "vue";
import App from "./web/App.vue";
import * as I18n from "./web/i18n";
import * as Data from "./assets/data";
import { initConfig, AppConfig } from "./web/Config";
import { Host } from "./web/background/IPC";
import { startHost } from "./web/background/startHost";
(async function () {
  await startHost(Host, initConfig);
  const i18nPlugin = await I18n.init(AppConfig().language);
  await Data.init(AppConfig().language);

  watch(
    () => AppConfig().language,
    async () => {
      await Data.loadForLang(AppConfig().language);
      await I18n.loadLang(AppConfig().language);
    },
  );

  const app = createApp(App);
  app.use(i18nPlugin);
  app.mount("#app");
  if (import.meta.env.DEV) {
    app.config.performance = true;
    console.error("DEV MODE");
  }
})().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown startup error";
  console.error("[EE2 startup]", message);
  const root = document.getElementById("app");
  if (root) root.textContent = "EE2 startup failed: " + message;
});
