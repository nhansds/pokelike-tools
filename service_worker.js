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
