import { defineManifest } from "@crxjs/vite-plugin";

export default defineManifest({
  manifest_version: 3,
  name: "ExamFill",
  version: "0.1.0",
  description: "Fill Indian government exam application forms from your saved profile. You review and submit.",
  permissions: ["sidePanel", "storage"],
  // Content script must read/fill any exam portal; LLM APIs are reached from the side panel.
  host_permissions: ["https://*/*", "http://*/*"],
  background: { service_worker: "src/background/index.ts", type: "module" },
  side_panel: { default_path: "src/sidepanel/index.html" },
  action: { default_title: "Open ExamFill" },
  content_scripts: [{ matches: ["https://*/*", "http://*/*"], js: ["src/content/index.ts"], all_frames: false }],
});
