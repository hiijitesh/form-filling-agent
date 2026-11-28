import { defineManifest } from "@crxjs/vite-plugin";
import pkg from "./package.json";

export default defineManifest({
  manifest_version: 3,
  // Fixed public key = fixed extension ID, so data survives loading the build from a new folder.
  // Public key only; the private key is not needed for unpacked installs. Remove before a Chrome Web Store upload (the store assigns its own ID).
  key: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0TwLjzJzsSZwnxtITdrAIs0erfNJy/6NH5mqAFDxX5BjEzZRNyg8mPxYprtoU1FdiKaLkmrAUIIkitcaDUzeCD3VKYeFB4VPW1byosNSp4nxl6SS3/P67X3E95yrm9atL+N6iLgUt6i1JSHKm9JvKCeOVrYkBG1UoK+BQmNniMp4+djUfl9Ce+4U+bZh7TiVGmkXX6BZKweKrFPzMcOk6S9Vp4x/temWo+1h2uf6RDAH05fWVcCdCUDPqWI3qKUK9GBBatPW3pT+DIjlKvp2nygzIZjB5+Crk6MvIiJvfst8IvwgD/2+Qeyee78w4UaQmG1HS3024UF49Vl+QxfgCwIDAQAB",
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
