import { defineManifest } from "@crxjs/vite-plugin";
import pkg from "./package.json";

export default defineManifest({
  manifest_version: 3,
  name: "ExamFill",
  version: pkg.version, // bump in package.json; release tags use the same number
  description: "Fill Indian government exam application forms from your saved profile. You review and submit.",
  permissions: ["sidePanel", "storage"],
  // Content script must read/fill any exam portal; LLM APIs are reached from the side panel.
  host_permissions: ["https://*/*", "http://*/*"],
  background: { service_worker: "src/background/index.ts", type: "module" },
  side_panel: { default_path: "src/sidepanel/index.html" },
  icons: { 16: "icons/icon-16.png", 32: "icons/icon-32.png", 48: "icons/icon-48.png", 128: "icons/icon-128.png" },
  action: {
    default_title: "Open ExamFill",
    default_icon: { 16: "icons/icon-16.png", 32: "icons/icon-32.png", 48: "icons/icon-48.png" },
  },
  content_scripts: [{ matches: ["https://*/*", "http://*/*"], js: ["src/content/index.ts"], all_frames: false }],
});
