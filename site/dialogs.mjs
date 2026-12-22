export function ask(content, signal) {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    const make = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
    const heading = make("h2", content.title);
    heading.id = "review-title";
    dialog.setAttribute("aria-labelledby", heading.id);
    heading.tabIndex = -1;
    heading.autofocus = true;
    dialog.append(heading, make("p", content.sentence));
    const details = document.createElement("dl");
    for (const [label, value] of Object.entries(content.details)) {
      details.append(make("dt", label), make("dd", String(value)));
    }
    dialog.append(details);
    const approve = make("button", content.confirm);
    const refuse = make("button", content.decline);
    refuse.className = "assistant-decline";
    approve.addEventListener("click", () => dialog.close("confirm"));
    refuse.addEventListener("click", () => dialog.close("decline"));
    const abort = () => dialog.close("decline");
    signal?.addEventListener("abort", abort, { once: true });
    dialog.addEventListener("close", () => {
      dialog.remove();
      signal?.removeEventListener("abort", abort);
      resolve(dialog.returnValue === "confirm");
    }, { once: true });
    dialog.append(approve, refuse);
    document.body.append(dialog);
    dialog.showModal();
  });
}
