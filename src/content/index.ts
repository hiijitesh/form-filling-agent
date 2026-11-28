import { fill, highlight, snapshot, storeCredential } from "./dom";
import type { ContentRequest } from "../lib/types";

chrome.runtime.onMessage.addListener((msg: ContentRequest, _sender, reply) => {
  if (msg.type === "snapshot") reply(snapshot());
  else if (msg.type === "highlight") reply(highlight(msg.selector));
  else if (msg.type === "storeCredential") {
    storeCredential(msg.id, msg.password).then(reply);
    return true;
  }
  else if (msg.type === "fill") {
    fill(msg.items).then(reply);
    return true; // async reply
  }
});
