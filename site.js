import { officialDialog, page } from "./app.js";
import { ask } from "./dialogs.mjs";

export class AssistantMount {
  static GREETING = "I can explain the current estimates, describe which rules apply, and find the general document checklist. Use the form for private details.";
  static defaultReview;

  static async review(items, { currentPage = page, confirm = ask, origin = location.origin } = {}) {
    const owned = items.filter((item) => item.origin === origin && item.action === "open_official_page");
    if (!owned.length) return AssistantMount.defaultReview(items);
    if (items.length !== 1) throw new Error("Open one official page at a time.");
    const content = officialDialog(owned[0].arguments, currentPage);
    if (content.refusal) throw new Error(content.refusal);
    return confirm(content);
  }

  static async start() {
    const status = document.getElementById("assistant-status");
    status.textContent = "Connecting the assistant.";
    try {
      const { boot } = await import("./runtime/index.js");
      const base = new URL("./", import.meta.url);
      const { engine } = await boot("#agent-app", {
        originUrl: base.href,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href,
      });
      AssistantMount.defaultReview = engine.onActionConfirm;
      engine.onActionConfirm = AssistantMount.review;
      const first = document.querySelector("#ns-msgs .ns-msg.bot");
      if (first) first.textContent = AssistantMount.GREETING;
      page.attachAssistant(engine);
      status.textContent = engine.byokKey && engine.byokKey !== "demo"
        ? "The assistant is ready." : "Add your own API key in AI model settings to use the assistant. Use a model that can call tools: gpt-5.5 worked here. OpenAI refuses gpt-6-luna and gpt-5.6-luna at their default settings.";
      return engine;
    } catch {
      status.textContent = "The assistant could not load. Reload the page to try again. The form and downloads are still available.";
      return null;
    }
  }
}

if (typeof window !== "undefined") {
  const button = document.getElementById("enable-assistant");
  // Connecting loads this site's own files only. Nothing goes to a model until the visitor sends a message.
  const connect = async () => {
    button.disabled = true;
    const engine = await AssistantMount.start();
    button.hidden = Boolean(engine);
    button.disabled = Boolean(engine);
  };
  button.addEventListener("click", connect);
  void connect();
}
