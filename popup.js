const speedToggle=document.getElementById("speedToggle"),shinyToggle=document.getElementById("shinyToggle"),resetCounter=document.getElementById("resetCounter"),debugBtn=document.getElementById("debugBtn"),status=document.getElementById("status");
function setStatus(s){status.textContent=`${s.enabled?"fast reset ON":"fast reset OFF"} — ${s.shinyHunt?"shiny hunt ON":"shiny hunt OFF"}`}
function updateState(partial){chrome.runtime.sendMessage({type:"SET_STATE",...partial},r=>{if(r?.error){status.textContent="Error: open pokelike.xyz and try again.";return}speedToggle.checked=!!r?.enabled;shinyToggle.checked=!!r?.shinyHunt;setStatus(r||{})})}
chrome.runtime.sendMessage({type:"GET_STATE"},r=>{const s=r||{};speedToggle.checked=!!s.enabled;shinyToggle.checked=!!s.shinyHunt;setStatus(s)});
speedToggle.addEventListener("change",()=>updateState({enabled:speedToggle.checked}));
shinyToggle.addEventListener("change",()=>updateState({shinyHunt:shinyToggle.checked}));
resetCounter.addEventListener("click",()=>chrome.runtime.sendMessage({type:"RESET_SHINY_COUNTER"},r=>{status.textContent=r?.error?"Counter reset error.":"Counter reset."}));
debugBtn.addEventListener("click",()=>chrome.runtime.sendMessage({type:"DEBUG_SHINY"},r=>{if(r?.error){status.textContent="Debug error: open pokelike.xyz.";return}status.textContent="Debug snapshot sent to the page console.";console.log("Pokelike debug",r.result)}));
