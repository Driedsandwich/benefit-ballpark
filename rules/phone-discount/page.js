import { settings } from "./settings.mjs";

const byId = (id) => document.getElementById(id);
const element = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });

document.title = settings.brand;
byId("title").textContent = settings.brand;
try {
  const response = await fetch("./rules.json", { credentials: "omit", redirect: "error" });
  if (!response.ok) throw new Error();
  const copy = await response.json();
  const entries = [copy.rule, copy.povertyGuidelines].filter(Boolean);
  byId("status").textContent = copy.rule.year_or_period;
  for (const { source } of entries) {
    const label = element("dt", source.page_title);
    const details = element("dd", `${source.page_version_or_date} · Copied ${source.retrieved_on} · `);
    const sourceLink = element("a", "Read source");
    sourceLink.href = source.url;
    details.append(sourceLink);
    byId("sources").append(label, details);
  }
  byId("official").href = copy.officialUrl;
  byId("official").hidden = false;
  byId("unverified").replaceChildren(...entries.flatMap(({ unverified }) => unverified.map((item) => element("li", item))));
} catch {
  byId("status").textContent = "The rule copy is unavailable.";
}
