const speedToggle=document.getElementById("speedToggle"),shinyToggle=document.getElementById("shinyToggle"),resetCounter=document.getElementById("resetCounter"),debugBtn=document.getElementById("debugBtn"),botToggle=document.getElementById("botToggle"),exportFights=document.getElementById("exportFights"),status=document.getElementById("status");
function setStatus(s){status.textContent=s.bot?"Bot is playing.":s.shinyHunt?"Shiny hunt is running.":"Bot is off."+(s.enabled?" Fast reset on.":"")}
document.getElementById("ver").textContent="v"+chrome.runtime.getManifest().version;
// Match the game: apply the look read from the open pokelike.xyz tab (cached, so it shows at once next time).
function applyTheme(t){
  if(!t)return;const r=document.documentElement.style,set=(k,v)=>{if(v)r.setProperty(k,v)};
  if(t.font&&t.family&&!document.getElementById("gameFont")){const st=document.createElement("style");st.id="gameFont";st.textContent=`@font-face{font-family:"PokelikeGame";src:url(${t.font})}`;document.head.appendChild(st);set("--font",`"PokelikeGame","${t.family}",monospace`)}
  else if(t.family)set("--font",`"${t.family}",monospace`);
  set("--bg",t.bg);set("--text",t.text);
  if(t.panel){set("--panel",t.panel.bg);set("--panel-border",t.panel.border);set("--panel-radius",t.panel.radius);set("--panel-shadow",t.panel.shadow)}
  if(t.btn){set("--btn",t.btn.bg);set("--btn-text",t.btn.color);set("--btn-border",t.btn.border||"0");set("--btn-radius",t.btn.radius);set("--btn-shadow",t.btn.shadow||"none");set("--btn-transform",t.btn.transform)}
  if(t.title){set("--title",t.title.color);set("--title-shadow",t.title.shadow||"none")}
}
chrome.storage.local.get("gameTheme").then(({gameTheme})=>applyTheme(gameTheme));
chrome.runtime.sendMessage({type:"GET_THEME"},r=>{if(!r?.data)return;try{const t=JSON.parse(r.data);applyTheme(t);chrome.storage.local.set({gameTheme:t})}catch(_){}});
function updateState(partial){chrome.runtime.sendMessage({type:"SET_STATE",...partial},r=>{if(r?.error){status.textContent="Error: open pokelike.xyz and try again.";return}speedToggle.checked=!!r?.enabled;shinyToggle.checked=!!r?.shinyHunt;botToggle.checked=!!r?.bot;setStatus(r||{})})}
chrome.runtime.sendMessage({type:"GET_STATE"},r=>{const s=r||{};speedToggle.checked=!!s.enabled;shinyToggle.checked=!!s.shinyHunt;botToggle.checked=!!s.bot;setStatus(s)});
speedToggle.addEventListener("change",()=>updateState({enabled:speedToggle.checked}));
botToggle.addEventListener("change",()=>updateState({bot:botToggle.checked}));
shinyToggle.addEventListener("change",()=>updateState({shinyHunt:shinyToggle.checked}));
resetCounter.addEventListener("click",()=>chrome.runtime.sendMessage({type:"RESET_SHINY_COUNTER"},r=>{status.textContent=r?.error?"Counter reset error.":"Counter reset."}));
debugBtn.addEventListener("click",()=>chrome.runtime.sendMessage({type:"DEBUG_SHINY"},r=>{if(r?.error){status.textContent="Debug error: open pokelike.xyz.";return}status.textContent="Debug snapshot sent to the page console.";console.log("Pokelike debug",r.result)}));

const exportAll=document.getElementById("exportAll");
function getExport(){return new Promise((ok,bad)=>chrome.runtime.sendMessage({type:"EXPORT_FIGHTS"},r=>r?.error||!r?.data?bad(r?.error||"no data"):ok(JSON.parse(r.data))))}
const pc=x=>x==null?"?":Math.round(x*100);
const hhmm=t=>(t||"").slice(11,16);
function mon(m){const it=m.item||(m.heldItem&&(m.heldItem.name||m.heldItem.id));return `${m.name} L${m.level}${m.hpFrac!=null&&m.hpFrac<1?" "+pc(m.hpFrac)+"%":""}${m.move?" "+m.move.name+"("+m.move.type+" "+m.move.power+")":""}${it?" @"+it:""}`}
// Short text: only what happened since the last copy. Easy, expected wins are just counted.
function shortReport(d,since){
  const fights=(d.fights||[]).filter(f=>!since||f.t>since),routes=(d.routes||[]).filter(r=>!since||r.t>since),decs=(d.decisions||[]).filter(x=>!since||x.t>since);
  const out=[`pokelike bot ${d.botVersion?"v"+d.botVersion+" ":""}log since ${since||"start"} — ${fights.length} fights, ${routes.length} route picks, ${decs.length} decisions`];
  let easy=0;
  for(const f of fights){
    const boring=!f.boss&&f.result==="win"&&(f.pWin==null||f.pWin>0.9);
    if(boring){easy++;continue}
    const where=f.tower?`T${f.tower.at}`:`m${f.map}`;
    const tc=f.towerCheck;
    const ctx=(f.tower&&(f.boss||f.result!=="win")?` | carry ${f.tower.carry}, traits ${f.tower.traits||"-"}, relics ${(f.tower.relics||[]).join(", ")||"-"}`:"")
      +(tc?` | tower said ${tc.expected} (of ${tc.bosses}, map ${tc.mapIndex}, currentMap ${tc.currentMap}, node ${tc.nodeMapIndex}, stage ${tc.endlessStage}, cleared ${tc.mapsCleared}, active ${tc.active}, args ${tc.args})${tc.ids?` ids ${tc.ids}`:""}${tc.abilities?` abilities ${tc.abilities}`:""}${tc.readAs?` read as ${tc.readAs}`:""}`:"");
    out.push(`${hhmm(f.t)} ${where} ${f.node}${f.label?":"+f.label:""} ${f.result.toUpperCase()} pred${pc(f.pWin)}${f.simP!=null?(f.simSrc==="game"?" game":" sim")+pc(f.simP):""} | foe: ${(f.enemy||[]).map(mon).join(", ")} | us: ${(f.mine||[]).map(mon).join(", ")}${f.mineAfter?" | after: "+f.mineAfter.join(", "):""}${f.order?" | "+f.order:""}${ctx}`);
  }
  out.push(`(+${easy} easy wins not shown)`);
  // Tower decisions: relic picks, catches (rerolls are only counted), and how each tower run ended.
  if(decs.length)out.push("decisions:");
  let catches=0;
  for(const x of decs){
    if(x.kind==="reroll")continue;
    if(x.kind==="catch"){catches++;continue}
    const at=x.tower?`T${x.tower}`:`m${x.map}`;
    if(x.kind==="tower-end"){out.push(`${hhmm(x.t)} TOWER RUN ${x.chose.toUpperCase()} at ${x.at}${x.bosses!=null?`, ${x.bosses} bosses`:""} | team ${(x.team||[]).join(" / ")} | relics ${(x.relics||[]).join(", ")||"-"} | traits ${x.traits||"-"} | last fight ${x.lastFight||"?"}`);continue}
    out.push(`${hhmm(x.t)} ${at} ${x.kind}: ${(x.options||[]).map(o=>`${o.n} ${o.v}`).join(" | ")} => ${x.chose}${x.rerolls?` (${x.rerolls} rerolls)`:""}`);
  }
  if(catches)out.push(`(+${catches} catches not shown)`);
  // Runs: one line per run with how far it got, then the risky route picks.
  const byRun={};for(const r of routes)(byRun[r.run]=byRun[r.run]||[]).push(r);
  for(const [run,rs] of Object.entries(byRun)){
    const last=rs[rs.length-1];
    out.push(`RUN ${run}: reached map ${last.map}, badges ${last.badges}, team ${(last.team||[]).join(" / ")}`);
    for(const r of rs){
      const c=(r.options||[]).find(o=>o.id===r.chose)||{};
      const risky=r.why!=="best path"||(c.win!=null&&c.win<90)||r.fainted||r.hp<50||(c.type==="boss"&&r.gymWin<80);
      if(!risky)continue;
      const alts=(r.options||[]).filter(o=>o.id!==r.chose).map(o=>`${o.type}${o.trainer?":"+o.trainer:""} s${o.score??""} b${o.badge??""}`).join("; ");
      out.push(`  m${r.map} hp${r.hp} fainted${r.fainted} gym${r.gymWin}/${r.gymWinHealed} ${r.why}: chose ${c.type||r.chose}${c.trainer?":"+c.trainer:""} win${c.win??""} badge${c.badge??""} path ${c.path||""}${alts?" | alt: "+alts:""}`);
    }
  }
  // The tower run in progress: where it is and what it is built from (relics with the bot's scores).
  const tn=d.towerNow;
  if(tn) out.push(`TOWER NOW at ${tn.at}, ${tn.cleared} bosses beaten | carry ${tn.carry||"-"} | traits ${tn.traits||"-"} | relics ${(tn.relics||[]).join(", ")||"-"} | team ${(tn.team||[]).join(" / ")}`);
  // Tower learning summary: what the bot has learned by itself, so the whole log rarely needs pasting.
  const tl=d.towerLearn;
  if(tl&&tl.runs){
    const avg=tl.prog/tl.runs,adj=s=>Math.max(-.5,Math.min(.5,((s.prog/s.n-avg)/(avg+1))*s.n/(s.n+4)));
    const fmt=o=>Object.entries(o||{}).filter(([,s])=>s.n).map(([k,s])=>[k,adj(s),s.n]).sort((a,b)=>b[1]-a[1]).map(([k,a,n])=>`${k}${a>=0?"+":""}${Math.round(a*100)}%(${n})`).join(" ");
    out.push(`tower learned: ${tl.runs} runs, avg ${avg.toFixed(1)} bosses | relics ${fmt(tl.relics)} | traits ${fmt(tl.traits)}`);
  }
  const b=d.brain||{};
  if(b.runs)out.push(`brain: fights ${b.fights}, winRate ${b.winRate}, runs ${b.runs.n} badges ${b.runs.badges} deaths ${b.runs.deaths}, weights ${JSON.stringify(b.weights)}`);
  return out.join("\n");
}
exportFights.addEventListener("click",async()=>{try{
  const d=await getExport();const {lastExportT}=await chrome.storage.local.get("lastExportT");
  const text=shortReport(d,lastExportT);await navigator.clipboard.writeText(text);
  const newest=(d.fights||[]).concat(d.routes||[],d.decisions||[]).reduce((m,x)=>x.t>m?x.t:m,lastExportT||"");
  await chrome.storage.local.set({lastExportT:newest});
  status.textContent=`Copied ${text.split("\n").length} lines (new since last copy, ${Math.round(text.length/1000)}k chars).`;
}catch(e){status.textContent="Export error: open pokelike.xyz. "+e}});
exportAll.addEventListener("click",()=>chrome.runtime.sendMessage({type:"EXPORT_FIGHTS"},async r=>{if(r?.error){status.textContent="Export error: open pokelike.xyz.";return}try{await navigator.clipboard.writeText(r.data);status.textContent=`Copied everything (${Math.round(r.data.length/1000)}k chars).`}catch(e){status.textContent="Could not copy to the clipboard."}}));
