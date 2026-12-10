async function getState() {
  const { enabled = false, shinyHunt = false, bot = false } = await chrome.storage.local.get(["enabled", "shinyHunt", "bot"]);
  return { enabled, shinyHunt, bot };
}
function isPokelikeUrl(url = "") { return /^https:\/\/pokelike\.xyz\//.test(url); }
async function injectFile(tabId, file) {
  return chrome.scripting.executeScript({ target: { tabId }, files: [file], world: "MAIN" });
}
async function applyStateToTab(tabId, url, state) {
  if (!tabId || !isPokelikeUrl(url)) return;
  await injectFile(tabId, state.enabled ? "patch.js" : "unpatch.js");
  await injectFile(tabId, state.shinyHunt ? "shiny_hunt.js" : "shiny_stop.js");
  if (state.bot) await injectFile(tabId, "bot_brain.js");
  await injectFile(tabId, state.bot ? "bot_play.js" : "bot_stop.js");
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (message.type === "GET_STATE") return sendResponse(await getState());
    if (message.type === "SET_STATE") {
      const current = await getState();
      const next = { ...current };
      if ("enabled" in message) next.enabled = Boolean(message.enabled);
      if ("shinyHunt" in message) next.shinyHunt = Boolean(message.shinyHunt);
      if ("bot" in message) next.bot = Boolean(message.bot);
      // The play bot and the shiny hunt both drive the game, so only one may run.
      if (message.bot && next.shinyHunt) next.shinyHunt = false;
      if (message.shinyHunt && next.bot) next.bot = false;
      await chrome.storage.local.set(next);
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id) await applyStateToTab(tab.id, tab.url, next);
      return sendResponse(next);
    }
    // The game's own look (font, panel and button colours), so the popup can match it. The font file is read
    // by the page itself (same origin) and handed over as a data URL, since the popup can't load it directly.
    if (message.type === "GET_THEME") {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !isPokelikeUrl(tab.url)) return sendResponse({ error: "Open pokelike.xyz" });
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", func: async () => {
        const cs = el => el ? getComputedStyle(el) : null;
        const pick = sel => [...document.querySelectorAll(sel)].find(e => e.offsetParent !== null) || document.querySelector(sel);
        const body = cs(document.body), panel = cs(pick(".hud-box") || pick(".game-modal") || pick(".item-card")),
          btn = cs(pick(".btn-primary")), title = cs(pick("h1") || pick(".screen-title") || pick("h2"));
        const solid = c => c && c !== "rgba(0, 0, 0, 0)" && c !== "transparent" ? c : null;
        const family = (body?.fontFamily || "").split(",")[0].trim().replace(/^["']|["']$/g, "");
        let font = null;
        try {
          for (const sh of document.styleSheets) {
            let rules; try { rules = sh.cssRules; } catch (_) { continue; }
            for (const r of rules) {
              if (!(r instanceof CSSFontFaceRule)) continue;
              if (r.style.getPropertyValue("font-family").replace(/["']/g, "").trim() !== family) continue;
              const m = /url\(["']?([^"')]+)["']?\)/.exec(r.style.getPropertyValue("src"));
              if (!m) continue;
              const blob = await (await fetch(new URL(m[1], sh.href || location.href))).blob();
              if (blob.size > 600000) break;
              font = await new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(blob); });
              break;
            }
            if (font) break;
          }
        } catch (_) {}
        return JSON.stringify({
          family, font,
          bg: solid(body?.backgroundColor) || solid(cs(document.documentElement)?.backgroundColor),
          text: body?.color,
          panel: panel && { bg: solid(panel.backgroundColor), border: panel.borderTopWidth !== "0px" ? `${panel.borderTopWidth} ${panel.borderTopStyle} ${panel.borderTopColor}` : null, radius: panel.borderTopLeftRadius, shadow: panel.boxShadow !== "none" ? panel.boxShadow : null, color: panel.color },
          btn: btn && { bg: solid(btn.backgroundColor), color: btn.color, border: btn.borderTopWidth !== "0px" ? `${btn.borderTopWidth} ${btn.borderTopStyle} ${btn.borderTopColor}` : null, radius: btn.borderTopLeftRadius, shadow: btn.boxShadow !== "none" ? btn.boxShadow : null, transform: btn.textTransform },
          title: title && { color: title.color, shadow: title.textShadow !== "none" ? title.textShadow : null }
        });
      } });
      return sendResponse({ ok: true, data: res?.result || "{}" });
    }
    if (message.type === "EXPORT_FIGHTS") {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !isPokelikeUrl(tab.url)) return sendResponse({ error: "Open pokelike.xyz" });
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", func: () => JSON.stringify({
        fights: JSON.parse(localStorage.getItem("pokelikeBotFights") || "[]"),
        routes: JSON.parse(localStorage.getItem("pokelikeBotRoutes") || "[]"),
        decisions: JSON.parse(localStorage.getItem("pokelikeBotDecisions") || "[]"),
        towerLearn: JSON.parse(localStorage.getItem("pokelikeBotTowerLearn") || "null"),
        botVersion: (() => { try { return window.__pokelikeBot && window.__pokelikeBot.version || null; } catch (_) { return null; } })(),
        towerNow: (() => { try { return window.__pokelikeBot && window.__pokelikeBot.towerSnapshot ? window.__pokelikeBot.towerSnapshot() : null; } catch (_) { return null; } })(),
        brain: window.__pokelikeBrain ? window.__pokelikeBrain.summary() : JSON.parse(localStorage.getItem("pokelikeBotBrain") || "null")
      }) });
      return sendResponse({ ok: true, data: res?.result || "[]" });
    }
    if (message.type === "RESET_SHINY_COUNTER" || message.type === "DEBUG_SHINY") {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !isPokelikeUrl(tab.url)) return sendResponse({ error: "Open pokelike.xyz" });
      const result = await injectFile(tab.id, message.type === "DEBUG_SHINY" ? "shiny_debug.js" : "shiny_reset_counter.js");
      return sendResponse({ ok: true, result: result?.[0]?.result });
    }
  })().catch(error => sendResponse({ error: String(error) }));
  return true;
});
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete" || !isPokelikeUrl(tab.url)) return;
  try { await applyStateToTab(tabId, tab.url, await getState()); }
  catch (e) { console.error("[Pokelike] injection failed", e); }
});
