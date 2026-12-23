# Benefit Ballpark

A browser tool for people checking US benefits after a job loss, a birth or a change in care, and for counselors helping them prepare. It compares household information with dated federal rule copies and gives **Likely**, **Maybe**, or **Unlikely**, with the rule used, source and date. It also provides a general document checklist and links to official guidance. The relevant agency makes the decision. This is an independent project.

Try it at <https://driedsandwich.github.io/benefit-ballpark/>.

## One-minute demo, no model key

1. Choose **Contiguous US + DC**, 4 people, an annual income of `42900`, **School age** and **Yes** for school, then select **Check**. Five estimates appear, each with its reason, source and copy date. School meals meets the $42,900 free-meal line.
2. Select **Edit household**, change the income to `42901` and select **Check** again. School meals now cites the $61,050 reduced-price line instead. One dollar moved the household from the free line to the reduced-price line.
3. Look at the bar at the bottom: **0** household or income fields sent by the form.

The calculation runs in the browser on dated copies of the published rules. These steps contact no other site.

## Run from the repository

Use Node.js 22.15 or later. The project uses static files and the included runtime.

```sh
node scripts/set_addresses.mjs --local
node scripts/stage_sites.mjs ./local-bundle
```

The `local-bundle` folder must not exist yet, and the second command stops with an `EEXIST` error if it does. To run again, remove the folder or pick a new name.

Open two terminals at the repository root.

```sh
node vendor/agentify-website/scripts/serve_site.mjs ./local-bundle/site --port 8080
```

```sh
node scripts/serve_rules.mjs ./local-bundle/rules
```

Open the estimator's local address in `config/addresses.json`. The two local hosts are intentionally distinct because loopback BYOK settings can be shared in a host cookie.

- **With no key**, use the form, Check, Official guidance and Export checklist. Check uses the same-origin public snapshots dated December 3, 2026. Read live rule copies optionally calls a model-free bridge read after the visitor approves the checker and the destination. It uses the bundled copy whenever a live copy is unavailable, declined, blocked or differs from the dated source. The rule site's bridge gets the region and year, plus the read's name and a random request ID. The calculation runs in the runtime's isolated Worker. Household values stay in the browser and the deterministic form has no model fees. See [site/README.md](site/README.md).
- **With a key**, open AI model settings, and choose the router, model and credential there. Hosted Otari is the default router. A supported router must allow browser CORS. Try “Explain my current estimates” or “What documents should I prepare?” Chat words and information read from the page, potentially including household values, go to the chosen model provider. Keep values in the form if you want to avoid sharing them in your messages. Use the runtime's profile deletion to remove saved settings.
- **Translation** uses the requested language and the same full document list that Export checklist produces. Peer Preflight first receives the translation network's address and a random request ID, and checks the address. A Pass or Caution for the exact URL lets the user review the destination, language and full checklist before proceeding. After approval the page reads only the translation network's public files, and the translation runs in this browser on the caller's model: the model provider receives the full checklist, the language name and the translation network's public instructions using the caller's key. The result is shown as an unverified translation. No eligibility result or household input is included. Language choices are requests and availability is unverified.

**Where your key is kept.** **Save and start** saves the key in this browser's `localStorage`, which every page on the same origin shares, and in the tab's `sessionStorage`. On the public site that origin is `driedsandwich.github.io`: scripts on any page there can read the key, including pages outside this project, and our other agentic pages there will use the saved setup. Do not enter a key on a shared computer. To remove it, open **AI model settings** and **Advanced settings**, choose the setup, select **Delete setup**, and close every tab where you entered it. A copy hosted elsewhere shares the key with the pages of its own origin in the same way. The one-minute demo needs no key.

**Which model.** Chat needs a model that can call tools. `gpt-5.5` worked on the public page on December 23, 2026. OpenAI refused `gpt-6-luna` and `gpt-5.6-luna` in our tests: their default reasoning setting does not accept tools through Chat Completions, which this runtime uses. The organizer's default model was not tested.

The model should handle tool calls, short explanations and internal delegation. The manifest and HOCON use the organizer template's hosted router and default model. On December 23, 2026, the public site was checked in Chrome. All five live rule copies were read after consent, with no key. With `gpt-5.5`, the assistant explained the estimates and listed documents to prepare. With `qwen3.8-27b`, one request for an explanation returned no figures, and the cause is unknown. A reliable minimum model size, the live default-model path, and the other site's supported languages and translation behavior are **Unverified**.

## Call from another agent site

Use the full network URL ending in the exported name in `config/addresses.json`. For rules, append the program folder and configured network name to `rulesBase`. The public network names, manifest paths and documents are generated together. The top manifest points to the action bridge. The bridge exposes one read with `callerOrigins: ["*"]`. A caller must review the destination and request under its own consent policy.

After consent and any peer checks, load the site's manifest without credentials. Match the exact network name, then use the runtime's `ActionBridgeClient` from `runtime/action-transport.js` to connect to the manifest's `actions.bridge` on that same origin. Request its `catalog` and validate the named `read` with `availability: "bridge"` and its schema before calling `execute` with `{ name, args, requestId: crypto.randomUUID() }`. Dispose the client when finished. The caller's page should allow that origin in `frame-src`. A bridge read needs no model key.

### Rule reads

Request `get_rules` from a rule site. Send only the table region and publication year. Regions are `contiguous`, `alaska`, and `hawaii`. Use `2026` for the 2026–27 school-meal table. Lifeline and school-meal reads return published table values. Head Start returns the federal poverty guideline and percentage formula. The Marketplace read returns the 2025 guideline used for the 2026 tax credit and the percentage range and table. Calculations derived from published guidelines are identified as comparisons.

```json
{"region":"contiguous","year":2026}
```

The Lifeline response includes the following fields in addition to its full selected table, program categories, quotation, sources, and unverified items.

```json
{
  "ok": true,
  "region": "contiguous",
  "id": "phone-discount",
  "year": 2026,
  "rule": {
    "values": {
      "income_rule": {"percent_of_fpl":135,"formula":"annual household income <= 1.35 x FPL for household size"},
      "published_table_2026_fpl_135pct_annual_usd": {"48_states_dc_territories":{"1":21546}}
    },
    "source": {
      "url":"https://www.lifelinesupport.org/how-to-qualify/",
      "page_version_or_date":"No last-updated date shown",
      "retrieved_on":"2026-12-03"
    }
  }
}
```

### Household estimate

Request `estimate` from the estimator's bridge. The read runs in the estimator frame in the caller's browser. It holds the values only in memory for this request and neither stores them nor sends them to a server. The caller controls how it obtains and uses the inputs and the returned estimates. Keep household values out of delegated agent prompts. The estimator's declarative agent network can also be loaded by a peer. For a model-free structured estimate, call the bridge directly.

```json
{
  "region": "contiguous",
  "householdSize": 3,
  "annualIncome": 28800,
  "childAgeBand": "both",
  "schoolEnrolled": true,
  "filingStatus": "single",
  "qualifyingChildren": 1,
  "adjustedGrossIncome": 28800,
  "earnedIncome": 28800,
  "investmentIncome": 0
}
```

Inputs are optional so missing details can return Maybe. Income fields are annual USD. Child age bands are `early-childhood`, `school-age`, `both`, and `none`. Filing status is `joint`, `single`, `head-of-household`, `surviving-spouse`, or `other`. EITC uses the separately confirmed qualifying-child count and distinct income measures. `marketplaceIncome` is the annual Form 8962 household income when known.

The reply has `ok`, a notice and five results. An excerpt for the example request follows. Each result also has the copied period, guidance URL, supporting sources and unverified details when available.

```json
{
  "ok": true,
  "notice": "Estimate only. The relevant agency makes the decision.",
  "results": [
    {
      "id": "school-meals",
      "title": "School meals",
      "estimate": "Likely",
      "reason": "Meets the $35,516 annual free-meal income line in the published school-year table.",
      "source": {
        "url":"https://public-inspection.federalregister.gov/2026-06842.pdf",
        "retrieved_on":"2026-12-03"
      }
    }
  ]
}
```

## Rule sources

Primary sources and versions are listed below. The [public rule files](rules/) include quoted text, quote provenance, supplemental references and source-specific unverified items.

| Material | Version copied | Copy date | Source |
| --- | --- | --- | --- |
| 2026 poverty guidelines for the contiguous states and DC, Alaska and Hawaii | ASPE page without a last-updated date. It points to Federal Register document 2026-00755, published January 15, 2026 | 2026-12-03 | [ASPE Poverty Guidelines](https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines) |
| School meals | Public-inspection PDF filed April 8, 2026. Guidelines effective July 1, 2026 through June 30, 2027 | 2026-12-03 | [Federal Register public-inspection copy](https://public-inspection.federalregister.gov/2026-06842.pdf) |
| Head Start | 45 CFR 1302.12, eCFR version as of December 1, 2026 | 2026-12-03 | [eCFR](https://www.ecfr.gov/api/versioner/v1/full/2026-12-01/title-45.xml?part=1302&section=1302.12) |
| Lifeline | USAC table for 2026, page without a last-updated date. 47 CFR 54.409 dated December 1, 2026 was also consulted | 2026-12-03 | [USAC](https://www.lifelinesupport.org/how-to-qualify/), [eCFR](https://www.ecfr.gov/api/versioner/v1/full/2026-12-01/title-47.xml?part=54&section=54.409) |
| Earned Income Tax Credit | Rev. Proc. 2025-32, section 4.06. IRS tables reviewed November 16, 2026 | 2026-12-03 | [Revenue procedure](https://www.irs.gov/pub/irs-drop/rp-25-32.pdf), [IRS EITC tables](https://www.irs.gov/credits-deductions/individuals/earned-income-tax-credit/eitc-income-limits-maximum-credit-amounts-and-tax-law-updates) |
| Marketplace premium tax credit | Early-release draft Form 8962 instructions dated October 20, 2026. Applicable percentages from Rev. Proc. 2025-25, sections 3.01–3.02. IRS Q&A reviewed September 21, 2026 | 2026-12-03 | [Draft IRS instructions](https://www.irs.gov/pub/irs-dft/i8962--dft.pdf), [Revenue procedure](https://www.irs.gov/pub/irs-drop/rp-25-25.pdf), [IRS Q&A](https://www.irs.gov/affordable-care-act/individuals-and-families/questions-and-answers-on-the-premium-tax-credit) |

### Unverified rules and limits

- The published Federal Register text for the 2026 poverty guidelines and the final printed school-meal table were not checked line by line. The school-meal comparison uses the public-inspection table.
- FCC reforms adopted in 2026 may add identity and lawful residence verification to Lifeline eligibility. The post-reform text is unverified. The sources listed here did not identify a change to the 135% line. Additional routes listed for survivors are unverified and are excluded from the estimate.
- Which programs count as public assistance for Head Start remains unverified. The rule copy also leaves specialized enrollment rules and the quoted wording unverified.
- EITC non-income rules, including qualifying-child, age, Social Security number and residency rules, are outside the comparison. The release date and bulletin citation of the revenue procedure were unverified in the copy read.
- The Marketplace uses an early-release draft of the 2026 Form 8962 instructions. Final filing guidance, later legislative changes, coverage and immigration exceptions, employer affordability, and state Medicaid eligibility are outside the comparison.
- This tool screens the copied US federal lines. It does not check state rules or decide eligibility, and changes in law can make the copies stale. Some verified URLs are source documents or guidance pages. The publisher has not verified direct application URLs or tested the service with people. Check the official program for current forms and document requirements.

## Build, test and stage

```sh
node --test "site/tests/*.test.mjs"
node scripts/set_addresses.mjs --check
node scripts/check_local.mjs
node scripts/check_local.mjs --staged ./local-bundle
node scripts/set_addresses.mjs --public
node scripts/stage_sites.mjs ./public-bundle
```

The `public-bundle` folder must not exist yet; to run again, remove it or pick a new name.

Run the HTTP checker while both local servers are running. The staged check uses the same organizer checker against files and the generated headers. To check one external network when connected, use `node scripts/check_partner.mjs NETWORK_URL --origin ESTIMATOR_ORIGIN` and substitute the configured values.

Stage the estimator bundle at the configured estimator site base and the five rule folders under the configured rule host base. Use HTTPS. The stage script writes Vercel and compatible `_headers` configuration for CORS on manifests, networks, links, discovery, and rule data. Serve the Worker with `Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'`. Static hosts without a header configuration can use the bundled same-origin service worker to add the policy to that Worker response. A host that sends the policy directly also supports bridge callers whose browser restricts service workers in cross-origin frames. Keep the generated bridge pages frameable. The organizer directory can list the exact configured network URL once the production publication is reachable.

The site uses the published settings to bind the page-owned peer calls. The model's runtime origin policy is closed and its tools have no route around the preflight and consent gate. Peer Preflight checks public files and observes the target URL. A Pass or Caution is a point-in-time observation. The peer request ledger is tab-local and records destination, action, time and field names. Chat-provider traffic is disclosed beside the chat. The organizer runtime (tag 0.2.3) asks before an irreversible website tool runs. The official-page confirmation shows the program name, program ID and full URL. Before an assistant save or undo, the household form shows the affected fields and their before and after values. Select **Stop** during the brief preview to cancel the change. After saving, the same line shows **Changed by the assistant** and **Undo household update**, which restores the previous saved values in one step.

- [Organizer and entry directory](https://github.com/cognizant-ai-labs/agentic-web)
- [Browser runtime upstream](https://github.com/cognizant-ai-lab/nsdeploy)
- [Neuro SAN HOCON reference](https://github.com/cognizant-ai-lab/neuro-san/blob/main/docs/agent_hocon_reference.md)

## License

Project code is [Apache-2.0](LICENSE). The agent network runs in the page on the challenge organizer's browser runtime, release 0.2.3, copied unchanged with its [license](runtime/LICENSE.txt). The organizer's scripts and templates are also unchanged copies; their [source](vendor/agentify-website/SOURCE.md) and [license](vendor/agentify-website/LICENSE) are in the same folder. Each rule copy names its federal source.
