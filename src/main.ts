import { createApp } from "vue";
import "./styles/core.css";
import { removeHomeStartup } from "./services/startup";
import { installTooltips } from "./services/tooltip";

if (!document.documentElement.hasAttribute("data-home-startup")) removeHomeStartup();

async function boot() {
  const params = new URLSearchParams(location.search);
  if (!params.has("print")) installTooltips();
  if (params.has("print")) {
    const { default: View } = await import("@/components/printing/PrintView.vue");
    createApp(View).mount("#app");
  } else if (params.has("print-panel")) {
    const { default: View } = await import("@/components/printing/PrintPanel.vue");
    createApp(View).mount("#app");
  } else if (params.has("preview")) {
    const [{ default: App }] = await Promise.all([
      import("./App.vue"),
      import("@/components/preview/PreviewWorkspace.vue"),
    ]);
    createApp(App).mount("#app");
  } else {
    const { default: App } = await import("./App.vue");
    createApp(App).mount("#app");
  }
}

void boot().catch(() => {
  const error = document.createElement("p");
  error.setAttribute("role", "alert");
  error.textContent = "界面加载失败，请关闭窗口后重试。";
  document.getElementById("app")?.append(error);
  removeHomeStartup();
});
export {};
