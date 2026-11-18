'use strict';
let planSequence = 0;
const planPreferences = new Map();

function planCellReason(c, picker) {
 const z=Z(c.zone_id);
 if(c.blocked)return 'Ячейка заблокирована. Выберите другую ячейку.';
 if(!z?.active||!W(z.warehouse_id)?.active)return 'Отдел или склад отключён.';
 if(!picker)return '';
 if(wms.picker?.mode==='destination'&&wms.draft?.kind==='move'&&wms.picker.sourceCell===c.id)return 'Это исходная ячейка. Выберите другую.';
 return cellChoiceReason(c);
}
function planCellState(c,picker){
 if(planCellReason(c,picker))return 'unavailable';
 if(c.quantity>=c.max_units||c.used_weight_g>=c.max_weight_g)return 'full';
 return c.quantity?'occupied':'vacant';
}
function cellConditions(c){const z=Z(c.zone_id);return c.climate?{climate:c.climate,temperature_min:c.temperature_min,temperature_max:c.temperature_max}:z;}
function warehousePlan(warehouse,picker=false,tier=null,view={}) {
 warehouse=Number(warehouse);
 const departments=wms.structure.zones.filter(z=>z.warehouse_id===warehouse);
 const cells=wms.structure.cells.filter(c=>departments.some(z=>z.id===c.zone_id));
 const preference=picker?{}:planPreferences.get(warehouse)||{};
 const source=C(wms.picker?.sourceCell);
 let zone=Number(view.zone||preference.zone||(picker&&source?source.zone_id:0));
 if(!departments.some(z=>z.id===zone))zone=departments[0]?.id||0;
 const overview=view.overview??preference.overview??true;
 const zoneCells=overview?cells:cells.filter(c=>c.zone_id===zone),tiers=[...new Set(zoneCells.map(c=>c.tier))].sort((a,b)=>a-b);
 tier=Number(view.tier||tier||preference.tier||(picker&&source?.zone_id===zone?source.tier:1));
 if(!tiers.includes(tier))tier=tiers[0]||1;
 const selected=zoneCells.find(c=>c.id===Number(view.selected)&&c.tier===tier)?.id||0;
 const scale=Math.min(1.5,Math.max(.25,Number(view.scale||preference.scale)||.5));
 const racks=[...new Set(zoneCells.map(c=>c.rack))].sort((a,b)=>a-b);
 const z=Z(zone),id='warehouse-plan-'+(++planSequence);
 const visible=zoneCells.filter(c=>c.tier===tier);
 queueMicrotask(()=>setupWarehousePlan(id));
 return `<section id="${id}" class="warehouse-plan" data-warehouse="${warehouse}" data-picker="${picker}" data-zone="${zone}" data-tier="${tier}" data-selected="${selected}" data-overview="${overview}" data-scale="${scale}">
  <div class="seat-navigation"><div><h3>Отделы склада</h3><p>Выберите отдел, затем ярус и ячейку.</p></div><div class="seat-search"><label for="${id}-search">Поиск ячейки по коду</label><div><input id="${id}-search" type="search" data-plan-search value="${esc(view.query||'')}" placeholder="Например, DRY-01-01"><button type="button" class="secondary" data-plan-find>Найти</button></div></div></div>
  <div class="seat-departments" aria-label="Отделы склада"><button type="button" class="seat-department" data-plan-overview aria-pressed="${overview}"><span>Весь склад</span><small>Приёмка → хранение → отгрузка</small></button>${departments.map(d=>{const cc=cells.filter(c=>c.zone_id===d.id);return `<button type="button" class="seat-department" data-plan-zone="${d.id}" aria-pressed="${!overview&&zone===d.id}"><span>${esc(d.name)}</span><small>${esc(d.code)} · ${cc.length} ячеек${d.active?'':' · отключён'}</small></button>`;}).join('')}</div>
  <div class="seat-search-results" data-plan-results role="status"></div>
  ${z?`<div class="seat-location"><div><h3>${overview?'Схема склада':esc(z.name)}</h3><p>${overview?'Приёмка → размещение → комплектация → отгрузка':esc(zonePurposes[z.purpose])} · ${overview?'все условия хранения':['receiving','shipping'].includes(z.purpose)?'условия указаны у каждого места':esc(zones[z.climate])}${!overview&&z.temperature_min!=null?' · '+z.temperature_min+'…'+z.temperature_max+' °C':''}</p></div></div>

  ${picker&&wms.picker?.item?`<div class="seat-transfer"><strong>${esc(wms.picker.item.name)} · ${wms.picker.quantity} ${unitLabel(wms.picker.item)}</strong><span>Откуда: ${source?esc(Z(source.zone_id)?.name+' / '+source.code):'Указано в документе'} → выберите назначение</span></div>`:''}
  <div class="seat-workspace"><div class="seat-map-column"><div class="seat-map-toolbar"><span>Каждая рамка — стеллаж · номера внутри — позиции</span><div class="seat-zoom"><button type="button" class="secondary" data-plan-zoom="out" aria-label="Уменьшить ячейки">−</button><output data-plan-scale aria-live="polite">${Math.round(scale*100)}%</output><button type="button" class="secondary" data-plan-zoom="in" aria-label="Увеличить ячейки">+</button><button type="button" class="secondary" data-plan-zoom="reset">100%</button></div></div>
  <div class="seat-legend" aria-label="Обозначения ячеек"><span><i class="seat-vacant"></i>Пустая</span><span><i class="seat-occupied"></i>Есть товар</span><span><i class="seat-full"></i>Заполнена</span><span><i class="seat-unavailable">×</i>Недоступна</span><span><i class="seat-selected">✓</i>Выбрана</span></div>
  <div class="seat-map-frame"><div class="seat-levels"><strong>Ярус</strong><div class="seat-level-buttons" aria-label="Выбор яруса">${tiers.map(t=>`<button type="button" data-plan-level="${t}" aria-label="Ярус ${t}" aria-pressed="${t===tier}">${t}</button>`).join('')}</div></div><div class="seat-viewport" tabindex="0" aria-label="Ячейки отдела ${esc(z.name)}, ярус ${tier}"><div class="seat-grid">
   ${overview?renderWarehouseFloor(departments,cells,tier,picker,selected):racks.map(r=>renderPlanRack(r,zoneCells,visible,picker,selected,tier)).join('')}
  </div>${!visible.length?'<p class="empty">На этом ярусе пока нет ячеек.</p>':''}</div></div>
  <p class="seat-caption">Между стеллажами — проходы. Номера на местах обозначают позиции ячеек. Стрелки клавиатуры перемещают фокус по схеме.</p>
  </div><dialog class="cell-popover" data-plan-popup aria-label="Информация о ячейке"><div class="seat-detail" data-plan-detail></div><div class="cell-popover-footer"><button type="button" class="secondary close-button" data-plan-close>Закрыть</button></div></dialog></div>
  ${isAdmin()&&!picker&&!overview?`<details class="plan-settings"><summary>Настройки отдела и ячеек</summary><div><button type="button" class="secondary" data-config="zones" data-id="${zone}">Настроить отдел</button><button type="button" class="secondary" data-config="cells" data-zone="${zone}">Добавить ячейку</button></div></details>`:''}`:'<p class="empty">На складе ещё нет отделов. Добавьте отдел и его ячейки.</p>'}
 </section>`;
}
function renderWarehouseFloor(departments,cells,tier,picker,selected){
 const lanes=[['receiving','Приёмка'],['storage','Хранение и карантин'],['shipping','Отгрузка']];
 return `<div class="warehouse-floor">${lanes.map(([purpose,label])=>{const zz=departments.filter(z=>purpose==='storage'?['storage','quarantine'].includes(z.purpose):z.purpose===purpose);return `<section class="floor-lane floor-${purpose}"><h3>${label}</h3><div class="floor-zones">${zz.map(z=>{const cc=cells.filter(c=>c.zone_id===z.id),visible=cc.filter(c=>c.tier===tier),racks=[...new Set(cc.map(c=>c.rack))].sort((a,b)=>a-b);return `<section class="floor-zone"><h4>${esc(z.name)}</h4><div class="floor-racks">${racks.map(r=>renderPlanRack(r,cc,visible,picker,selected,tier)).join('')}</div></section>`;}).join('')||'<p>Зона ещё не создана.</p>'}</div></section>`;}).join('')}</div>`;
}
function renderPlanRack(r,zoneCells,visible,picker,selected,tier){
 const positions=[...new Set(zoneCells.filter(c=>c.rack===r).map(c=>c.position))].sort((a,b)=>a-b);
 const cells=visible.filter(c=>c.rack===r);
 return `<section class="seat-rack" aria-label="Стеллаж ${r}, ярус ${tier}" data-plan-rack="${r}"><div class="seat-rack-heading"><h4>Стеллаж ${String(r).padStart(2,'0')}</h4><span>Ярус ${tier} · ${cells.length} ячеек${cells[0]?' · '+esc(zones[cellConditions(cells[0]).climate]):''}</span></div><div class="seat-rack-places">${positions.map(pos=>{
 const c=cells.find(c=>c.position===pos);if(!c)return `<span class="seat-missing" aria-label="Позиция ${pos}: на ярусе ${tier} ячейки нет">—</span>`;
 const reason=planCellReason(c,picker),status=planCellState(c,picker),isSource=picker&&wms.picker?.sourceCell===c.id;
 return `<button type="button" class="seat-cell seat-${status} ${isSource?'seat-source':''}" data-plan-cell="${c.id}" aria-pressed="${selected===c.id}" aria-label="${esc(c.code)}, стеллаж ${r}, ярус ${tier}, позиция ${pos}, ${c.quantity} единиц${reason?', '+esc(reason):''}" title="${esc(c.code)}${reason?' · '+esc(reason):''}"><strong>${String(pos).padStart(2,'0')}</strong><small>${reason?'×':c.quantity?c.quantity+' ед.':'Пусто'}</small><span class="seat-tick" aria-hidden="true">✓</span></button>`;
 }).join('')}</div></section>`;
}
function setupWarehousePlan(id){
 const root=$(id);if(!root)return;
 const picker=root.dataset.picker==='true';
 const popup=root.querySelector('[data-plan-popup]');
 root.querySelector('[data-plan-close]').addEventListener('click',()=>popup.close());
 popup.addEventListener('cancel',e=>{e.preventDefault();popup.close();});
 popup.addEventListener('click',e=>{if(e.target.closest('[data-cell-pick]:not(:disabled)'))popup.close();},true);

 const view=()=>({zone:Number(root.dataset.zone),tier:Number(root.dataset.tier),selected:Number(root.dataset.selected),scale:Number(root.dataset.scale),overview:root.dataset.overview==='true',query:root.querySelector('[data-plan-search]').value});
 const replace=(changes,focus)=>{const oldViewport=root.querySelector('.seat-viewport'),offset=oldViewport?{left:oldViewport.scrollLeft,top:oldViewport.scrollTop}:null;const options={...view(),...changes},holder=document.createElement('div');holder.innerHTML=warehousePlan(root.dataset.warehouse,picker,null,options);const next=holder.firstElementChild;root.replaceWith(next);if(!picker)planPreferences.set(Number(root.dataset.warehouse),options);queueMicrotask(()=>{if(changes.tier&&offset){const viewport=next.querySelector('.seat-viewport');if(viewport){viewport.scrollLeft=offset.left;viewport.scrollTop=offset.top;}}const el=next.querySelector(focus||`[data-plan-level="${options.tier}"]`);el?.focus({preventScroll:true});});return next;};
 root.querySelectorAll('[data-plan-level]').forEach(button=>button.addEventListener('click',()=>replace({tier:Number(button.dataset.planLevel),selected:0},`[data-plan-level="${button.dataset.planLevel}"]`)));
 root.querySelector('[data-plan-overview]').addEventListener('click',()=>replace({overview:true,selected:0},'[data-plan-overview]'));
 root.querySelectorAll('[data-plan-zone]').forEach(b=>b.addEventListener('click',()=>replace({zone:Number(b.dataset.planZone),overview:false,selected:0},`[data-plan-zone="${b.dataset.planZone}"]`)));
 const setScale=value=>{const scale=Math.max(.25,Math.min(1.5,value));root.dataset.scale=scale;const grid=root.querySelector('.seat-grid');grid?.style.setProperty('zoom',String(scale));root.querySelector('[data-plan-scale]').textContent=Math.round(scale*100)+'%';root.querySelector('[data-plan-zoom="out"]').disabled=scale<=.25;root.querySelector('[data-plan-zoom="in"]').disabled=scale>=1.5;if(!picker)planPreferences.set(Number(root.dataset.warehouse),view());};
 root.querySelectorAll('[data-plan-zoom]').forEach(b=>b.addEventListener('click',()=>setScale(b.dataset.planZoom==='reset'?1:Number(root.dataset.scale)+(b.dataset.planZoom==='in'?.15:-.15))));
 if(root.querySelector('.seat-grid'))setScale(Number(root.dataset.scale));
 const select=id=>{root.dataset.selected=id;root.querySelectorAll('[data-plan-cell]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.planCell)===id)));renderPlanSelection(root,id,picker);if(!popup.open)popup.showModal();popup.scrollTop=0;};
 root.querySelectorAll('[data-plan-cell]').forEach(b=>b.addEventListener('click',()=>select(Number(b.dataset.planCell))));
 const navigate=c=>{const next=replace({zone:c.zone_id,tier:c.tier,selected:c.id,overview:false},`[data-plan-cell="${c.id}"]`);queueMicrotask(()=>revealWithin(next.querySelector(`[data-plan-cell="${c.id}"]`)));};
 const search=()=>{const q=root.querySelector('[data-plan-search]').value.trim().toLowerCase(),result=root.querySelector('[data-plan-results]'),zz=wms.structure.zones.filter(z=>z.warehouse_id===Number(root.dataset.warehouse));const all=wms.structure.cells.filter(c=>zz.some(z=>z.id===c.zone_id));const exact=all.filter(c=>c.code.toLowerCase()===q);const matches=q?(exact.length?exact:all.filter(c=>c.code.toLowerCase().includes(q))):[];if(matches.length===1){navigate(matches[0]);return;}result.innerHTML=!q?'Введите код ячейки.':!matches.length?'Ячейка не найдена. Проверьте код или выберите другой склад.':`<p>Найдено: ${matches.length}. Уточните код или выберите ячейку:</p>${matches.slice(0,30).map(c=>`<button type="button" class="secondary" data-plan-match="${c.id}">${esc(Z(c.zone_id)?.name)} · ${esc(c.code)} · ярус ${c.tier}</button>`).join('')}`;result.querySelectorAll('[data-plan-match]').forEach(b=>b.addEventListener('click',()=>navigate(C(b.dataset.planMatch))));};
 root.querySelector('[data-plan-find]').addEventListener('click',search);root.querySelector('[data-plan-search]').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();search();}});
 const viewport=root.querySelector('.seat-viewport');
 viewport?.addEventListener('wheel',e=>{if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();setScale(Number(root.dataset.scale)+(e.deltaY<0?.15:-.15));},{passive:false});
 viewport?.addEventListener('keydown',e=>{const b=e.target.closest('[data-plan-cell]');if(!b)return;const c=C(b.dataset.planCell),buttons=[...root.querySelectorAll('[data-plan-cell]')];let candidates=[];if(e.key==='ArrowRight'||e.key==='ArrowLeft')candidates=buttons.filter(x=>C(x.dataset.planCell).rack===c.rack&&Math.sign(C(x.dataset.planCell).position-c.position)===(e.key==='ArrowRight'?1:-1)).sort((a,b)=>Math.abs(C(a.dataset.planCell).position-c.position)-Math.abs(C(b.dataset.planCell).position-c.position));if(e.key==='ArrowDown'||e.key==='ArrowUp')candidates=buttons.filter(x=>C(x.dataset.planCell).position===c.position&&Math.sign(C(x.dataset.planCell).rack-c.rack)===(e.key==='ArrowDown'?1:-1)).sort((a,b)=>Math.abs(C(a.dataset.planCell).rack-c.rack)-Math.abs(C(b.dataset.planCell).rack-c.rack));if(e.key.startsWith('Arrow')){e.preventDefault();focusWithin(candidates[0]);}});
 let drag=null;
 viewport?.addEventListener('pointerdown',e=>{if(e.button!==0||e.target.closest('button'))return;e.preventDefault();viewport.classList.add('is-panning');drag={x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};viewport.setPointerCapture?.(e.pointerId);});
 viewport?.addEventListener('pointermove',e=>{if(drag){viewport.scrollLeft=drag.left+drag.x-e.clientX;viewport.scrollTop=drag.top+drag.y-e.clientY;}});
 for(const event of ['pointerup','pointercancel','lostpointercapture'])viewport?.addEventListener(event,()=>{drag=null;viewport.classList.remove('is-panning');});
 if(Number(root.dataset.selected))select(Number(root.dataset.selected));
}
async function renderPlanSelection(root,id,picker){
 const c=C(id),z=Z(c.zone_id),detail=root.querySelector('[data-plan-detail]'),reason=planCellReason(c,picker),status=planCellState(c,picker);
 const description={vacant:'Пустая ячейка',occupied:'Есть товар',full:'Заполнена',unavailable:'Недоступна для выбора'}[status];
 detail.innerHTML=`<div class="seat-detail-heading"><span>Выбранная ячейка</span><h3>${esc(c.code)}</h3><p>${esc(z.name)}</p></div><div class="seat-address"><div><small>Стеллаж</small><strong>${c.rack}</strong></div><div><small>Ярус</small><strong>${c.tier}</strong></div><div><small>Позиция</small><strong>${c.position}</strong></div></div><p class="seat-state seat-text-${status}">${esc(description)}</p><dl class="seat-specs"><div><dt>Остаток / лимит</dt><dd>${c.quantity} / ${c.max_units} ед.</dd></div><div><dt>В резерве</dt><dd>${c.reserved} ед.</dd></div><div><dt>Вес / лимит</dt><dd>${Math.round(c.used_weight_g/100)/10} / ${c.max_weight_g/1000} кг</dd></div><div><dt>Условия</dt><dd>${esc(zones[cellConditions(c).climate])}${cellConditions(c).temperature_min!=null?' · '+cellConditions(c).temperature_min+'…'+cellConditions(c).temperature_max+' °C':''}</dd></div><div><dt>Размеры</dt><dd>${c.length_mm} × ${c.width_mm} × ${c.height_mm} мм</dd></div></dl>${reason?`<p class="seat-reason" role="status">${esc(reason)}</p>`:''}${picker?`<button type="button" class="primary full" data-cell-pick="${id}" ${reason?'disabled':''}>${wms.picker?.mode==='source'?'Брать из этой ячейки':'Выбрать эту ячейку'}</button><p class="seat-caption">Выбор не меняет остатки. Перемещение выполняется после подтверждения документа.</p>`:`<div data-plan-stock role="status">Загружаем товары…</div>`}`;
 const popup=root.querySelector('[data-plan-popup]'),footer=popup.querySelector('.cell-popover-footer');footer.querySelector('[data-cell-pick]')?.remove();const confirm=detail.querySelector('[data-cell-pick]');if(confirm){confirm.classList.remove('full');footer.prepend(confirm);}
 if(picker){if(wms.picker?.item){const label=document.createElement('p');label.className='plan-task-note';label.textContent='Товар: '+wms.picker.item.name+' · '+(wms.picker.item.sku||'');detail.prepend(label);}const stock=document.createElement('div');stock.dataset.planStock='';stock.setAttribute('role','status');stock.textContent='Загружаем товары…';detail.append(stock);}
 try{const data=await api('/wms/stock?'+new URLSearchParams({cell_id:id,limit:200}));if(!root.isConnected||Number(root.dataset.selected)!==id)return;
 const stock=detail.querySelector('[data-plan-stock]');
 stock.innerHTML=(picker?'':cellActions(c))+(data.stock.length?`<h4>Товары в ячейке · ${data.total} позиций</h4>`+stockTable(data.stock,picker):'<p class="muted">В ячейке нет товара.</p>')+ (data.total>data.stock.length?`<p class="muted">Показано ${data.stock.length} из ${data.total} позиций.</p>`:'');
 }catch(e){if(root.isConnected&&Number(root.dataset.selected)===id)detail.querySelector('[data-plan-stock]').textContent=e.message;}

}
async function mapMoveFromStock(id,warehouse,cell){
 const data=await api('/wms/stock?'+new URLSearchParams({cell_id:cell,limit:200})),s=data.stock.find(s=>s.id===id);
 if(!s||s.available<1){flash('Свободный остаток изменился. Обновите ячейку.');return;}
 const item=(await api('/items/'+s.item_id)).item;wms.products.set(s.item_id,item);

 await openWMSDocument({kind:'move',from_warehouse_id:warehouse,to_warehouse_id:warehouse,lines:[{item_id:s.item_id,stock_id:s.id,quantity:1,to_cell_id:0,condition:s.condition,lot_number:s.lot_number,serial:s.serial,manufactured_on:s.manufactured_on,expires_on:s.expires_on,from_cell:s.cell,_stock:s,_item:item,_name:s.name,_sku:s.sku}]});
 await openCellPicker('destination',0);
}
