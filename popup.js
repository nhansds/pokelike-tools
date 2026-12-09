const speedToggle=document.getElementById("speedToggle"),shinyToggle=document.getElementById("shinyToggle"),resetCounter=document.getElementById("resetCounter"),debugBtn=document.getElementById("debugBtn"),botToggle=document.getElementById("botToggle"),exportFights=document.getElementById("exportFights"),status=document.getElementById("status");
function setStatus(s){status.textContent=`${s.enabled?"fast reset ON":"fast reset OFF"} — ${s.shinyHunt?"shiny hunt ON":"shiny hunt OFF"} — ${s.bot?"bot ON":"bot OFF"}`}
function updateState(partial){chrome.runtime.sendMessage({type:"SET_STATE",...partial},r=>{if(r?.error){status.textContent="Error: open pokelike.xyz and try again.";return}speedToggle.checked=!!r?.enabled;shinyToggle.checked=!!r?.shinyHunt;botToggle.checked=!!r?.bot;setStatus(r||{})})}
chrome.runtime.sendMessage({type:"GET_STATE"},r=>{const s=r||{};speedToggle.checked=!!s.enabled;shinyToggle.checked=!!s.shinyHunt;botToggle.checked=!!s.bot;setStatus(s)});
speedToggle.addEventListener("change",()=>updateState({enabled:speedToggle.checked}));
botToggle.addEventListener("change",()=>updateState({bot:botToggle.checked}));
shinyToggle.addEventListener("change",()=>updateState({shinyHunt:shinyToggle.checked}));
resetCounter.addEventListener("click",()=>chrome.runtime.sendMessage({type:"RESET_SHINY_COUNTER"},r=>{status.textContent=r?.error?"Counter reset error.":"Counter reset."}));
debugBtn.addEventListener("click",()=>chrome.runtime.sendMessage({type:"DEBUG_SHINY"},r=>{if(r?.error){status.textContent="Debug error: open pokelike.xyz.";return}status.textContent="Debug snapshot sent to the page console.";console.log("Pokelike debug",r.result)}));

exportFights.addEventListener("click",()=>chrome.runtime.sendMessage({type:"EXPORT_FIGHTS"},async r=>{if(r?.error){status.textContent="Export error: open pokelike.xyz.";return}try{await navigator.clipboard.writeText(r.data);let n=0;try{n=JSON.parse(r.data).fights.length}catch(e){}status.textContent=`Copied ${n} fight(s) and what the bot learned.`}catch(e){status.textContent="Could not copy to the clipboard."}}));
