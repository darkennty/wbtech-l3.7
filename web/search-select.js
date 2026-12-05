"use strict";
// Keep native select values as the source of truth for forms and map integration.
const searchableSelects = new Map();
const referenceSelect = select => /(?:warehouse|owner|partner|source_document|zone|cell|category|assigned_to)/.test(select.name || select.id);
function enhanceReferenceSelects() {
 for (const [select, widget] of searchableSelects) {
  if (!select.isConnected) { widget.dispose(); searchableSelects.delete(select); }
 }
 for (const select of document.querySelectorAll("select")) {
  if (!referenceSelect(select) || select.multiple) continue;
  let widget = searchableSelects.get(select);
  if (!widget) widget = createReferenceSelect(select);
  widget.sync();
 }
}
function createReferenceSelect(select) {
 const root = document.createElement("div");
 root.className = "reference-lookup";
 const input = document.createElement("input");
 input.type = "search"; input.autocomplete = "off";
 input.id = select.id + "-search";
 input.dataset.selectId = select.id;
 input.dataset.selectName = select.name;
 input.setAttribute("aria-label", select.labels?.[0]?.textContent || "Поиск и выбор");
 input.setAttribute("aria-expanded","false");
 input.setAttribute("aria-haspopup","true");
 input.setAttribute("aria-describedby", select.getAttribute("aria-describedby") || "");
 const results = document.createElement("div");
 results.className = "reference-results"; results.hidden = true;
 results.id = input.id + "-results"; input.setAttribute("aria-controls", results.id);
 select.before(root); root.append(input,results); select.hidden = true;
 select.labels?.forEach(label => label.htmlFor = input.id);
 let editing = false, signature = "", current = select.value;
 const choices = () => [...select.options].filter(o => !o.disabled && !o.hidden);
 const close = () => { results.hidden = true; input.setAttribute("aria-expanded","false"); };
 const pick = value => {
  const option = choices().find(o => o.value === value);
  if (!option) return;
  select.value = value; current = value; editing = false;
  input.value = value ? option.textContent : ""; input.setCustomValidity("");
  select.dispatchEvent(new Event("input",{bubbles:true}));
  select.dispatchEvent(new Event("change",{bubbles:true}));
  input.focus({preventScroll:true}); close();
 };
 const show = () => {
  if (select.disabled) return;
  const query = editing ? input.value.trim().toLocaleLowerCase("ru") : "";
  const matches = choices().filter(o => !query || o.textContent.toLocaleLowerCase("ru").includes(query));
  results.replaceChildren();
  for (const option of matches.slice(0,20)) {
   const button = document.createElement("button"); button.type="button"; button.className="secondary";
   button.textContent=option.textContent; button.dataset.referenceValue=option.value;
   button.addEventListener("click", () => pick(option.value)); results.append(button);
  }
  const status=document.createElement("p"); status.setAttribute("role","status");
  status.textContent = !matches.length ? "Доступных вариантов не найдено." : matches.length>20 ? "Первые 20 вариантов. Уточните название или код." : "Выберите вариант из списка.";
  results.append(status);
  results.style.top=(input.offsetTop+input.offsetHeight+4)+"px";
  results.hidden=false; input.setAttribute("aria-expanded","true");
 };
 const sync = () => {
  const next = select.value + "|" + select.disabled + "|" + select.innerHTML;
  if (next===signature) return; signature=next;
  input.disabled=select.disabled;
  input.placeholder=select.options[0]?.textContent || "Название или код";
  // An external map choice replaces the search text. Removed choices invalidate selection.
  if (!editing || select.value !== current) {
   editing=false; current=select.value;
   input.value=select.value ? select.selectedOptions[0]?.textContent || "" : "";
   input.setCustomValidity("");
  }
  if (select.selectedOptions[0]?.disabled && select.value) {
   select.value="";current="";input.value="";
  }
  if (select.disabled || (select.closest("dialog") && !select.closest("dialog").open)) close();
  else if (!results.hidden) show();
 };
 input.addEventListener("focus",show);
 input.addEventListener("input",event => {
  // Do not rebuild operation lines while the user is typing a search query.
  event.stopPropagation(); editing=true; select.value="";current="";
  input.dataset.validationChanged="true";
  input.setCustomValidity(input.value.trim() ? "Выберите существующий доступный вариант из списка." : "");
  show(); scheduleFormReadiness();
 });
 input.addEventListener("keydown",event => {
  if (event.key==="Escape") {event.preventDefault();event.stopPropagation();close();}
  if (event.key==="ArrowDown") {event.preventDefault();if(results.hidden)show();results.querySelector("button")?.focus();}
  if (event.key==="Enter") {
   event.preventDefault();
   const exact=choices().filter(o=>o.value && o.textContent.trim().toLocaleLowerCase("ru")===input.value.trim().toLocaleLowerCase("ru"));
   if(exact.length===1)pick(exact[0].value);else show();
  }
 });
 for(const name of ["pointerdown","mousedown"]) results.addEventListener(name,event=>{
  if(event.button===0 && event.target.closest("button"))event.preventDefault();
 });
 results.addEventListener("keydown",event=>{
  const buttons=[...results.querySelectorAll("button")],index=buttons.indexOf(document.activeElement);
  if(event.key==="Escape"){event.preventDefault();event.stopPropagation();input.focus();close();}
  if(["ArrowDown","ArrowUp"].includes(event.key)){event.preventDefault();buttons[Math.max(0,Math.min(buttons.length-1,index+(event.key==="ArrowDown"?1:-1)))]?.focus();}
 });
 root.addEventListener("focusout",()=>queueMicrotask(()=>{if(!root.contains(document.activeElement))close();}));
 const outside = event=>{if(!root.contains(event.target))close();};
 document.addEventListener("pointerdown",outside);
 const widget={root,sync,reset(){editing=false;signature="";input.setCustomValidity("");close();sync();},dispose(){document.removeEventListener("pointerdown",outside);root.remove();}};searchableSelects.set(select,widget);return widget;
}
let referenceSyncQueued=false;
function scheduleReferenceSelects(){
 if(referenceSyncQueued)return;referenceSyncQueued=true;
 queueMicrotask(()=>{referenceSyncQueued=false;enhanceReferenceSelects();});
}
new MutationObserver(scheduleReferenceSelects).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["disabled","open"]});
document.addEventListener("change",scheduleReferenceSelects);
document.addEventListener("input",scheduleReferenceSelects);
document.addEventListener("reset",event=>queueMicrotask(()=>{
 for(const [select,widget] of searchableSelects) if(select.form===event.target) widget.reset();
 scheduleReferenceSelects();
}));
scheduleReferenceSelects();
