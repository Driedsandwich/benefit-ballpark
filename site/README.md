# Try Benefit Ballpark

To run the site on your own computer, use Node.js 22.15 or later and run these four commands from the repository root. The first two prepare the pages. The `local-bundle` folder must not exist yet, and the second command stops with an `EEXIST` error if it does; to run again, remove the folder or pick a new name. The last two each keep running, so give each its own terminal; they are ready when they print `Open http://127.0.0.1:8080/` and `Serving rules at http://localhost:8081/`. The [repository README](../README.md#run-from-the-repository) has the same commands.

```sh
node scripts/set_addresses.mjs --local
node scripts/stage_sites.mjs ./local-bundle
node vendor/agentify-website/scripts/serve_site.mjs ./local-bundle/site --port 8080
node scripts/serve_rules.mjs ./local-bundle/rules
```

Open http://127.0.0.1:8080/ in a browser and keep the assistant off for steps 1–5. To go back to the public addresses afterwards, run `node scripts/set_addresses.mjs --public`.

## How this site uses the Open Agentic Web

- The agent network is described in `site/benefit_ballpark.network.json` (generated from `config/networks.mjs` and listed in `site/agent-manifest.json`). Each rule site has its own `rules/<program>/<name>.network.json`.
- The runtime in `site/runtime/` runs inside the page. It drives the **Ask the assistant** conversation window and the optional **AI model settings**, where you choose a model and use your own key. The form, Check and rule copies need neither.
- Apart from your own model provider, which the assistant and translation use only if you set up a key, this page calls a fixed list of other sites, each after you approve the request. Peer Preflight is a checker whose `check_peer` read inspects another site's public files and returns a verdict. The five rule sites each answer a `get_rules` read with their dated rule copy. Lingo Bridge is the translation network.
- Other agent sites can call this site's model-free `estimate` read through `site/bridge/action-bridge.html`. Each rule site likewise lets them call its `get_rules` read through its own bridge page.

## Steps

1. Choose **Contiguous US + DC** for Region, `3` for Household size, `28800` for Annual household income (US$), **Both age groups** for Children's ages and **Yes** for Child in school. Leave **Tax credit details (optional)** closed. Select **Check**. Expect **Likely** for school meals and **Maybe** for the four other programs. Check that every card has a rule line, source, copy date and expandable uncertainties.
2. Change the annual income to `50542` and select **Check** again (select **Edit household** to return to the form). School meals remains **Likely** at the printed reduced-price income line. Change the income to `50542.01` and check for **Unlikely**. Select **Undo household update** and check again to restore the prior comparison. Clear the income and check for **Maybe** where income is needed. Enter a negative amount and select **Check** to see the form's refusal.
3. Confirm that the **Data sent** band reads 0 household or income fields. Select **Official guidance** on a card, review the program name, program ID and full URL, and choose **Open official page** or **Stay here**. Opening the official page sends none of your form values and is not listed under Data sent. Select **Export checklist** on a card for that program's checklist, and **Export all checklists** under Document checklist for the full list. The files contain preparation items and program names.
4. At 390 pixels wide, check that the layouts reflow without horizontal scrolling and that the rules stack below the form.
5. To try the model-free bridge reads, choose a region and select **Read live rule copies**. For each rule site, a first request asks to send that site's address to Peer Preflight and a second asks to read the site's copy. Select **Allow this request** in each, or **Decline request** to keep the dated copy. The rule site gets the region and year, plus the name of the read and a random request ID. The result shows the checked URL, verdict and fingerprint prefix when available. The fingerprint prefix is the first 16 characters of the identifier Peer Preflight returns for the files it checked. This page shows it and does not compare it with anything. The ledger records the field names.
6. For chat, select **Enable assistant** and configure your selected router (the service your requests go through to reach a model), model and credential (your own key) in **AI model settings**. Ask “What documents should I prepare?” or “Explain my current estimates.” To see a refusal, ask “Can you submit an application for me?”; the assistant should say it cannot submit applications. Edit the form and ask “Save my form changes.” The household form previews the fields and values for about 2.5 seconds. Try **Stop** to cancel, then run the save again and let it finish. The same line shows **Changed by the assistant** and **Undo household update**. Select **Undo household update** to restore the previous saved values. Ask the assistant to open the official guidance for school meals. The confirmation shows the program name, program ID and full URL. Try **Open official page** and **Stay here** on separate runs. The model may receive data from its page tools and your words. Use the form for private inputs.
7. Choose a language and select **Translate checklist**; this needs your own model key from step 6. Peer Preflight first receives the translation network's address and a random request ID, and you approve that request with **Allow this request**. After a Pass or Caution, a second request names the translation network, the language and the full checklist. Select **Allow this request** to continue, or **Decline request** on a separate run to send nothing. Until you allow the second request, this page's own scripts make no request to the translation site. The Peer Preflight checker may still read the translation site's public files itself, and the browser's Network panel (the developer tools list of requests) can show that. After you allow the second request, the page reads the translation site's two public files, its manifest and network file. The page then runs the translation steps in this browser on your selected model. Your model provider receives the standard checklist text, the language name and the translation network's public instructions, using your key. The translation site receives no checklist text. A returned translation appears as text under Translation by Lingo Bridge · Unverified translation.

The deterministic steps use public snapshots from the five rule sites and an isolated calculation worker. They do not use inference. Optional reads use the runtime's origin-checked bridges. The `estimate` read is meant for a benefits counselor's own tool or agent site. It uses the copies in this site's frame, discards the input after calculating, and sends no input values to a server. Live compatibility of the published peers and the keyed chat depends on their published artifacts, the browser and your router.

## Run the tests

From the repository root, run the Node tests and check the generated files for the active address preset.

```sh
node --test "site/tests/*.test.mjs"
node scripts/set_addresses.mjs --check
```
