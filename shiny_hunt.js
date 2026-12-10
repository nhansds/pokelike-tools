(() => {
  const VERSION = "1.5.0";
  const OPTIONS = {
    tickMs: 60,
    minResetGapMs: 180,
    afterActionGraceMs: 120,
    maxAttempts: 100000,
    storageKey: "pokelikeShinyHuntAttempts",
    targetKey: "pokelikeShinyHuntTargetStarter"
  };

  const shinyRe = /\bshiny\b|chromatique|sparkle|sparkles|✨|⭐|★|\bstar\b/i;
  const starterTitleRe = /choose\s+your\s+starter|choisis\s+ton\s+starter|choisissez\s+votre\s+starter/i;
  const badScopeRe = /pokedex|pokédex|achievements?|hall of fame|patch notes|privacy|credits|settings|discord|login|signup|main menu/i;
  const pokemonNameRe = /^[A-Z][a-zA-Z.' -]{2,24}$/;

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const norm = s => String(s || "").replace(/\s+/g, " ").trim();
  const lower = s => norm(s).toLowerCase();

  const visible = el => {
    if (!el || !(el instanceof Element)) return false;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) !== 0 && r.width > 3 && r.height > 3;
  };

  const textOf = el => norm([
    el?.id,
    el?.className,
    el?.getAttribute?.("alt"),
    el?.getAttribute?.("title"),
    el?.getAttribute?.("aria-label"),
    el?.getAttribute?.("src"),
    el?.getAttribute?.("data-shiny"),
    el?.getAttribute?.("data-is-shiny"),
    el?.getAttribute?.("data-testid"),
    el?.textContent
  ].filter(Boolean).join(" "));

  function pageText() { return document.body?.innerText || document.documentElement?.innerText || ""; }

  function rectOf(el) {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  }

  function clickEl(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const opts = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    el.dispatchEvent(new PointerEvent("pointerdown", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
    el.dispatchEvent(new PointerEvent("pointerup", opts));
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    el.dispatchEvent(new MouseEvent("click", opts));
    if (typeof el.click === "function") el.click();
    return true;
  }

  function clickableOf(el) {
    let cur = el;
    for (let i = 0; cur && i < 5; i++, cur = cur.parentElement) {
      if (cur.matches?.("button,a,[role='button'],[onclick],[tabindex]")) return cur;
    }
    return el;
  }

  function findTeamRoot() {
    const candidates = [...document.querySelectorAll("aside,section,article,div")].filter(visible).map(el => {
      const t = norm(el.innerText || "");
      const r = el.getBoundingClientRect();
      let score = 0;
      if (/\bTEAM\b/i.test(t)) score += 80;
      if (/\bLv\s*\d+\b/i.test(t)) score += 30;
      if (el.querySelectorAll?.("img,canvas,svg,picture").length) score += 20;
      if (r.x < innerWidth * 0.35) score += 15;
      if (r.y < innerHeight * 0.35) score += 10;
      if (r.width > innerWidth * 0.55 || r.height > innerHeight * 0.55) score -= 80;
      if (badScopeRe.test(t.replace(/\bTEAM\b/i, ""))) score -= 120;
      return { el, score, t, r };
    }).sort((a, b) => b.score - a.score);
    return candidates[0]?.score >= 90 ? candidates[0].el : null;
  }

  function parseStarterNameFromTeam(root = findTeamRoot()) {
    if (!root) return null;
    const lines = norm(root.innerText || "").split(/\s+/);
    for (let i = 0; i < lines.length; i++) {
      const token = lines[i].replace(/[^A-Za-z.'-]/g, "");
      if (!token || /^(TEAM|Lv|HP|Items|Badges)$/i.test(token)) continue;
      if (pokemonNameRe.test(token)) return token;
    }
    // fallback plus souple sur le texte complet
    const m = norm(root.innerText || "").match(/\bTEAM\b\s+([A-Z][a-zA-Z.' -]{2,24})\b/);
    return m?.[1]?.trim() || null;
  }

  function isRunStarted() {
    return !!parseStarterNameFromTeam();
  }

  function getTargetStarter() {
    return localStorage.getItem(OPTIONS.targetKey) || null;
  }

  function setTargetStarter(name) {
    if (!name) return;
    localStorage.setItem(OPTIONS.targetKey, name);
  }

  function findStarterScreenRoot() {
    const candidates = [...document.querySelectorAll("main,section,article,dialog,[role='dialog'],[class*='starter' i],[id*='starter' i],div")]
      .filter(visible)
      .map(el => {
        const t = norm(el.innerText || "");
        const r = el.getBoundingClientRect();
        let score = 0;
        if (starterTitleRe.test(t)) score += 100;
        score += Math.min((el.querySelectorAll?.("img,canvas,svg,picture,button,[role='button']").length || 0) * 4, 40);
        if (badScopeRe.test(t.replace(starterTitleRe, ""))) score -= 50;
        if (r.width > innerWidth * .97 && r.height > innerHeight * .92) score -= 50;
        return { el, score };
      }).sort((a, b) => b.score - a.score);
    return candidates[0]?.score >= 80 ? candidates[0].el : null;
  }

  function starterCards(root = findStarterScreenRoot()) {
    if (!root) return [];
    const nodes = [...root.querySelectorAll("button,[role='button'],[class*='card' i],[class*='starter' i],img,canvas,svg,picture")].filter(visible);
    const cards = new Set();
    for (const node of nodes) {
      let cur = node;
      for (let i = 0; cur && cur !== root && i < 5; i++, cur = cur.parentElement) {
        const r = cur.getBoundingClientRect();
        const media = cur.querySelectorAll?.("img,canvas,svg,picture").length || (cur.matches?.("img,canvas,svg,picture") ? 1 : 0);
        if (media && r.width >= 24 && r.height >= 24 && r.width < innerWidth * .8 && r.height < innerHeight * .8) cards.add(clickableOf(cur));
      }
    }
    return [...cards].filter(visible);
  }

  function chooseTargetStarter() {
    const root = findStarterScreenRoot();
    if (!root) return "no-starter-screen";
    const target = getTargetStarter();
    const cards = starterCards(root);
    if (!cards.length) return "no-starter-card";
    let card = null;
    if (target) {
      const re = new RegExp(target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      card = cards.find(c => re.test(textOf(c) + " " + norm(c.innerText || "")));
    }
    card ||= cards[0];
    clickEl(card);
    return `starter-clicked${target ? `:${target}` : ":first"}`;
  }

  function domTeamShinyCandidates() {
    const root = findTeamRoot();
    if (!root) return [];
    const out = [];
    const nodes = [root, ...root.querySelectorAll("img,picture,svg,canvas,button,span,div,[data-shiny],[data-is-shiny]")].filter(visible);
    for (const el of nodes) {
      const text = textOf(el);
      const attrShiny = /^(true|1|yes)$/i.test(String(el.getAttribute?.("data-shiny") || el.getAttribute?.("data-is-shiny") || ""));
      if (!attrShiny && !shinyRe.test(text)) continue;
      const allText = norm(root.innerText || "");
      if (badScopeRe.test(allText.replace(/\bTEAM\b/i, ""))) continue;
      out.push({ el, tag: el.tagName, text, rect: rectOf(el) });
    }
    return out;
  }

  function reactFiberRoots() {
    const roots = [];
    const nodes = [document.getElementById("root"), document.body, document.documentElement, ...document.querySelectorAll("body *")].filter(Boolean);
    const seen = new Set();
    for (const node of nodes) {
      for (const k of Object.keys(node)) {
        if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) {
          const f = node[k];
          let root = f;
          while (root?.return) root = root.return;
          if (root && !seen.has(root)) { seen.add(root); roots.push(root); }
        }
      }
      if (roots.length > 5) break;
    }
    return roots;
  }

  function isObj(v) { return v && typeof v === "object"; }

  function readBoolShiny(obj) {
    if (!isObj(obj)) return false;
    for (const k of ["shiny", "isShiny", "is_shiny", "isChromatic", "chromatique", "shinyPokemon"]) {
      if (obj[k] === true || obj[k] === 1 || obj[k] === "true") return true;
    }
    return false;
  }

  function readName(obj) {
    if (!isObj(obj)) return null;
    const vals = [obj.name, obj.species, obj.speciesName, obj.pokemonName, obj.displayName, obj.nickname, obj.id, obj.dexName];
    for (const v of vals) {
      if (typeof v === "string" && pokemonNameRe.test(v)) return v;
      if (isObj(v)) {
        const n = readName(v);
        if (n) return n;
      }
    }
    return null;
  }

  function scanObjectForShiny(rootObj, targetName) {
    const queue = [{ v: rootObj, path: "root", depth: 0 }];
    const seen = new WeakSet();
    const matches = [];
    while (queue.length && matches.length < 20) {
      const { v, path, depth } = queue.shift();
      if (!isObj(v) || seen.has(v) || depth > 9) continue;
      seen.add(v);

      const p = path.toLowerCase();
      const bad = /pokedex|pokédex|dex|caught|seen|owned|collection|halloffame|achievement|settings|spritecache|assets/i.test(p);
      const teamish = /team|party|player|run|state|save|pokemon|mon/i.test(p);
      const shiny = readBoolShiny(v);
      if (shiny && !bad && teamish) {
        const name = readName(v);
        if (!targetName || !name || lower(name) === lower(targetName)) {
          matches.push({ path, name, keys: Object.keys(v).slice(0, 30) });
        }
      }

      for (const [k, child] of Object.entries(v)) {
        if (typeof child === "function") continue;
        if (k === "_owner" || k === "stateNode" || k === "return" || k === "child" || k === "sibling") continue;
        if (/pokedex|pokédex|dex|caught|seen|owned|collection|hall|achievement|settings|cache|sprite|audio|asset/i.test(k)) continue;
        if (isObj(child)) queue.push({ v: child, path: `${path}.${k}`, depth: depth + 1 });
      }
    }
    return matches;
  }

  function reactTeamShinyCandidates() {
    const target = getTargetStarter() || parseStarterNameFromTeam();
    const fibers = [];
    const roots = reactFiberRoots();
    for (const root of roots) {
      const stack = [root];
      const seen = new Set();
      while (stack.length && fibers.length < 500) {
        const f = stack.pop();
        if (!f || seen.has(f)) continue;
        seen.add(f); fibers.push(f);
        if (f.child) stack.push(f.child);
        if (f.sibling) stack.push(f.sibling);
      }
    }
    const out = [];
    for (const f of fibers) {
      const name = f.elementType?.name || f.type?.name || f.type || "fiber";
      for (const field of ["memoizedProps", "pendingProps", "memoizedState"]) {
        const matches = scanObjectForShiny(f[field], target);
        for (const m of matches) out.push({ fiber: String(name).slice(0, 80), field, ...m });
        if (out.length >= 10) return out;
      }
    }
    return out;
  }

  function findShiny() {
    const dom = domTeamShinyCandidates();
    if (dom.length) return { type: "team-dom", candidate: dom[0], all: dom.slice(0, 6) };
    const react = reactTeamShinyCandidates();
    if (react.length) return { type: "react-current-team", candidate: react[0], all: react.slice(0, 6) };
    return null;
  }

  function findButtonByText(re) {
    return [...document.querySelectorAll("button,[role='button'],a")].filter(visible).find(el => re.test(textOf(el)));
  }

  function rightToolbarResetCandidate() {
    const all = [...document.querySelectorAll("button,a,[role='button'],[onclick],[tabindex],img,svg,div,span")].filter(visible);
    const candidates = [];
    for (const el of all) {
      const r = el.getBoundingClientRect();
      if (r.x < innerWidth - 95) continue;
      if (r.y < 90 || r.y > Math.min(innerHeight * 0.55, 360)) continue;
      if (r.width > 80 || r.height > 80) continue;
      const click = clickableOf(el);
      const t = textOf(click) + " " + textOf(el);
      let score = 0;
      if (/reset|restart|refresh|reload|replay|run/i.test(t)) score += 120;
      if (/pokedex|pokédex|book|settings|fullscreen|close|exit|x|delete/i.test(t)) score -= 80;
      const cy = r.y + r.height / 2;
      score += Math.max(0, 45 - Math.abs(cy - innerHeight * 0.28));
      try {
        const cs = getComputedStyle(el);
        const colorText = `${cs.color} ${cs.backgroundColor}`;
        if (/rgb\((2[0-5][0-9]|1[5-9][0-9]),\s*([0-9]{1,2}|1[0-3][0-9]),\s*([0-9]{1,2}|1[0-3][0-9])\)/.test(colorText)) score += 12;
      } catch (_) {}
      if (score > 20) candidates.push({ el: click, score, text: t.slice(0, 120), rect: rectOf(el) });
    }
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0] || null;
  }

  async function confirmResetIfNeeded() {
    await sleep(25);
    const btn = findButtonByText(/^(confirm|yes|oui|ok|reset|restart|recommencer|delete|supprimer)$/i);
    if (btn) { clickEl(btn); return true; }
    return false;
  }

  let __cachedResetClickTarget = null;

  async function triggerReset() {
    if (__cachedResetClickTarget && visible(__cachedResetClickTarget)) {
      clickEl(__cachedResetClickTarget);
      await confirmResetIfNeeded();
      return "cached-reset-icon";
    }
    const textBtn = findButtonByText(/^\s*reset\s+run\s*$/i) || findButtonByText(/reset\s+run/i);
    if (textBtn) {
      __cachedResetClickTarget = textBtn;
      clickEl(textBtn);
      await confirmResetIfNeeded();
      return "reset-run-text-button";
    }
    const side = rightToolbarResetCandidate();
    if (side) {
      __cachedResetClickTarget = side.el;
      clickEl(side.el);
      await confirmResetIfNeeded();
      return `right-toolbar-icon@${side.rect.x},${side.rect.y}`;
    }
    return "reset-icon-not-found";
  }

  // Bottom-right badge, styled like the game's HUD panels (same look as the play bot's badge).
  function ensureBadge() {
    let badge = document.getElementById("pokelike-shiny-hunt-badge");
    if (badge && badge.querySelector("[data-t]")) return badge;
    badge?.remove(); // an old-style badge from an earlier version
    badge = document.createElement("div");
    badge.id = "pokelike-shiny-hunt-badge";
    badge.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:2147483647;padding:8px 10px 8px 12px;font-size:11px;line-height:1.45;pointer-events:none;white-space:pre-line;max-width:360px";
    badge.innerHTML = '<div data-t style="font-size:9px;letter-spacing:1px;text-transform:uppercase;margin-bottom:3px">Shiny hunt</div><div data-b></div>';
    const src = [...document.querySelectorAll(".hud-box, .game-modal")].find(e => e.offsetParent !== null);
    const cs = src && getComputedStyle(src), body = getComputedStyle(document.body);
    const solid = c => c && c !== "rgba(0, 0, 0, 0)" && c !== "transparent" ? c : null;
    badge.style.fontFamily = body.fontFamily || "monospace";
    badge.style.background = (cs && solid(cs.backgroundColor)) || "rgba(18,19,28,.94)";
    badge.style.color = (cs && cs.color) || body.color || "#f2f2f2";
    badge.style.border = cs && cs.borderTopWidth !== "0px" ? `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}` : "2px solid #3b4060";
    badge.style.borderRadius = (cs && cs.borderTopLeftRadius) || "6px";
    badge.style.boxShadow = (cs && cs.boxShadow !== "none" && cs.boxShadow) || "0 3px 0 rgba(0,0,0,.55)";
    document.documentElement.appendChild(badge);
    return badge;
  }

  function setBadge(text, good = false, warn = false) {
    const b = ensureBadge();
    const col = good ? "#00ff4a" : warn ? "#ffcb05" : "#7fb2ff";
    b.style.borderLeft = `4px solid ${col}`;
    b.querySelector("[data-t]").style.color = col;
    b.querySelector("[data-b]").textContent = text;
  }

  function beep() {
    try {
      const audio = new AudioContext();
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.connect(gain); gain.connect(audio.destination);
      osc.frequency.value = 880; gain.gain.value = 0.06; osc.start();
      setTimeout(() => { osc.stop(); audio.close(); }, 450);
    } catch (_) {}
  }

  function createHunt() {
    let running = false;
    let timer = null;
    let attempts = Number(localStorage.getItem(OPTIONS.storageKey) || 0);
    let lastResetAt = 0;
    let lastMethod = "-";
    let lastReason = "init";
    async function tick() {
      if (!running) return;

      const teamRoot = findTeamRoot();
      const teamStarter = parseStarterNameFromTeam(teamRoot);
      if (teamStarter) setTargetStarter(teamStarter);
      const target = getTargetStarter();

      if (!teamStarter) {
        const starterRoot = findStarterScreenRoot();
        if (starterRoot) {
          lastMethod = chooseTargetStarter();
          lastReason = "starter selection";
          setBadge(`Auto shiny hunt active\n${attempts} reset(s) — ${lastMethod}`);
          timer = setTimeout(tick, OPTIONS.afterActionGraceMs);
          return;
        }
        lastReason = target ? `attente run/starter (${target})` : "attente run ou choix starter";
        setBadge(`Auto shiny hunt active\n${attempts} reset(s) — ${lastReason}`);
        timer = setTimeout(tick, OPTIONS.tickMs);
        return;
      }

      const shiny = findShiny();
      if (shiny) {
        running = false;
        clearTimeout(timer);
        setBadge(`✨ Starter shiny detected !\n${teamStarter} — ${attempts} reset(s) — ${shiny.type}`, true);
        if (shiny.candidate?.el) shiny.candidate.el.style.outline = "4px solid gold";
        beep();
        console.log("[Pokelike Shiny Hunt] Shiny détecté", shiny);
        return;
      }

      if (attempts >= OPTIONS.maxAttempts) {
        running = false;
        setBadge(`Limite atteinte: ${attempts} resets`, false, true);
        return;
      }

      const now = Date.now();
      if (now - lastResetAt < OPTIONS.minResetGapMs) {
        lastReason = "cooldown";
        timer = setTimeout(tick, OPTIONS.tickMs);
        return;
      }

      lastResetAt = now;
      lastMethod = await triggerReset();
      if (lastMethod === "reset-icon-not-found") {
        lastReason = "reset icon not found";
        setBadge(`Auto shiny hunt active\n${attempts} reset(s)\n${lastReason}`, false, true);
        timer = setTimeout(tick, 250);
        return;
      }

      attempts += 1;
      localStorage.setItem(OPTIONS.storageKey, String(attempts));
      lastReason = `reset sent for ${teamStarter}`;
      setBadge(`Auto shiny hunt active\n${target || teamStarter}\nreset #${attempts} via ${lastMethod}`);
      timer = setTimeout(tick, OPTIONS.afterActionGraceMs);
    }

    return {
      start() {
        if (running) return;
        running = true;
        setBadge(`Auto shiny hunt active\n${attempts} reset(s)`);
        timer = setTimeout(tick, 30);
        console.log(`[Pokelike Shiny Hunt] active v${VERSION} — mode turbo, detects in TEAM, resets via side icon, no R key`);
      },
      stop(reason = "stopped") {
        running = false;
        clearTimeout(timer);
        timer = null;
        setBadge(`Auto shiny hunt ${reason}\n${attempts} reset(s)`);
      },
      resetCounter() {
        attempts = 0;
        localStorage.setItem(OPTIONS.storageKey, "0");
        setBadge("Counter reset");
      },
      debug() {
        const teamRoot = findTeamRoot();
        const starterRoot = findStarterScreenRoot();
        const resetCandidate = rightToolbarResetCandidate();
        const snapshot = {
          version: VERSION,
          running,
          attempts,
          targetStarter: getTargetStarter(),
          teamRoot: teamRoot ? { tag: teamRoot.tagName, id: teamRoot.id || "", cls: String(teamRoot.className || "").slice(0, 200), rect: rectOf(teamRoot), text: norm(teamRoot.innerText || "").slice(0, 800) } : null,
          parsedTeamStarter: parseStarterNameFromTeam(teamRoot),
          starterScreen: starterRoot ? { rect: rectOf(starterRoot), text: norm(starterRoot.innerText || "").slice(0, 800), cards: starterCards(starterRoot).slice(0, 8).map(c => ({ rect: rectOf(c), text: textOf(c).slice(0, 300), html: c.outerHTML.slice(0, 500) })) } : null,
          domTeamCandidates: domTeamShinyCandidates().slice(0, 8).map(c => ({ tag: c.tag, rect: c.rect, text: c.text.slice(0, 300) })),
          reactTeamCandidates: reactTeamShinyCandidates().slice(0, 8),
          resetCandidate,
          visibleRightClickables: [...document.querySelectorAll("button,a,[role='button'],[onclick],[tabindex],img,svg")].filter(visible).filter(el => el.getBoundingClientRect().x > innerWidth - 110).slice(0, 30).map(el => ({ tag: el.tagName, rect: rectOf(el), text: textOf(el).slice(0, 160) })),
          lastMethod,
          lastReason,
          pageTextSample: pageText().slice(0, 1000)
        };
        localStorage.setItem("pokelikeShinyHuntLastDebug", JSON.stringify(snapshot));
        console.group("[Pokelike Shiny Hunt] Debug snapshot");
        console.log(snapshot);
        console.groupEnd();
        return snapshot;
      },
      status() { return { running, attempts, lastMethod, lastReason, version: VERSION, targetStarter: getTargetStarter(), teamStarter: parseStarterNameFromTeam() }; }
    };
  }

  window.__pokelikeShinyHunt?.stop?.("reloaded");
  window.__pokelikeShinyHunt = createHunt();
  window.__pokelikeShinyHunt.start();
})();
