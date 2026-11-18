// DOM-only regression checks; no browser, application server, or real database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function run(Window) {
 const window = new Window({url:'http://warehouse.test',settings:{disableJavaScriptFileLoading:true,disableCSSFileLoading:true}});
 const root=path.join(__dirname,'..');
 window.fetch=async()=>({ok:false,status:401,json:async()=>({error:'Нет сеанса'})});
 window.structuredClone=structuredClone;
 window.HTMLElement.prototype.scrollIntoView=function(){};
 window.document.write(fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,''));
 for(const file of ['styles.css','wms.css','warehouse-map.css']){const style=window.document.createElement('style');style.textContent=fs.readFileSync(path.join(root,file),'utf8');window.document.head.appendChild(style);}
 window.eval(['app.js','products.js','wms.js','warehouse-map.js'].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n')+'\nwindow.testAPI={showPage,showProduct,state,wms,catalog,setAPI(fn){api=fn},loadWMS,openWMSDocument,lookupWMS,openCellPicker,openWMSAction,renderWMSDocument,renderWMS,openConfig,closeDialog,formError,mapMoveFromStock,revealWithin,focusWithin,warehousePlan,cellChoiceReason};');
 const pause=()=>new Promise(resolve=>setTimeout(resolve,0));await pause();
 const h=window.testAPI,$=id=>window.document.getElementById(id),click=selector=>{const el=window.document.querySelector(selector);assert.ok(el,selector);el.click();},submit=id=>$(id).dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
 const product={id:10,sku:'SKU-TEST',name:'Тестовый товар',category:'other',status:'active',price:100,quantity:10,description:'Описание',characteristics:{},images:[],updated_at:new Date().toISOString(),details:{brand:'Тест',storage_zone:'dry',package_length_mm:100,package_width_mm:100,package_height_mm:100,gross_weight_g:100,unit:'piece',stackable:true}};
 const structure={warehouses:[{id:1,name:'Склад А',code:'A',active:true},{id:2,name:'Склад Б',code:'B',active:true}],partners:[{id:1,name:'Поставщик',kind:'supplier',active:true},{id:2,name:'ПВЗ',kind:'pickup',active:true}],zones:[{id:1,warehouse_id:1,name:'Приёмка',code:'R',purpose:'receiving',climate:'dry',categories:[],active:true},{id:2,warehouse_id:1,name:'Хранение',code:'S',purpose:'storage',climate:'dry',categories:[],active:true},{id:3,warehouse_id:1,name:'Карантин',code:'Q',purpose:'quarantine',climate:'dry',categories:[],active:true},{id:4,warehouse_id:2,name:'Хранение Б',code:'B',purpose:'storage',climate:'dry',categories:[],active:true}],cells:[1,2,3,4].map(n=>({id:n,zone_id:n,code:'CELL-'+n,rack:1,tier:1,position:1,length_mm:1000,width_mm:1000,height_mm:1000,max_weight_g:100000,max_units:100,quantity:n===1?10:0,reserved:0,used_weight_g:n===1?1000:0,used_volume_mm3:n===1?10000000:0,blocked:false}))};
 const stock={id:100,item_id:10,sku:product.sku,name:product.name,category:'other',details:product.details,warehouse_id:1,warehouse:'Склад А',cell_id:1,cell:'CELL-1',zone:'Приёмка',lot_id:1,lot_number:'LOT',serial:'',manufactured_on:'',expires_on:'',supplier_id:1,supplier:'Поставщик',condition:'good',quantity:10,reserved:0,available:10,version:1};
 const sent=[];let saved,received,assigned;
 h.setAPI(async(url,options={})=>{
  if(url==='/wms/workers')return {workers:[{username:'admin',name:'Администратор'},{username:'runner',name:'Исполнитель'}]};
  if(url==='/wms/documents/20/assign'){assigned=JSON.parse(options.body);return {document:{...h.wms.document,assigned_to:assigned.assigned_to,status:'assigned',version:2}};}
  if(url==='/wms/structure')return structuredClone(structure);
  if(url==='/wms/summary')return {on_hand:10,available:10,reserved:0,in_transit:0,quarantine:0,expiring:0};
  if(url==='/product-categories')return {categories:[{id:'other',name:'Прочие товары',attributes:[]}]};
  if(url.startsWith('/items?'))return {items:[product],total:100};
  if(url.startsWith('/items/logs?'))return {logs:[]};
  if(url==='/items/10')return {item:product};
  if(url.startsWith('/wms/stock?'))return {stock:[stock],total:1};
  if(url.startsWith('/wms/documents?'))return {documents:[],total:0};
  if(url==='/wms/documents'&&options.method==='POST'){
   const body=JSON.parse(options.body);sent.push(body);
   saved={...body,id:20,number:'WMS-TEST',version:1,status:'draft',created_by:'admin',created_at:new Date().toISOString(),updated_at:new Date().toISOString(),lines:body.lines.map((l,n)=>({...l,id:201+n,name:product.name,sku:product.sku,received_quantity:0,lost_quantity:0,returned_quantity:0})),events:[]};return {document:saved};
  }
  if(url==='/wms/documents/20/post')return {document:{...saved,status:'completed',version:2}};
  if(url==='/wms/documents/20/receive'){received=JSON.parse(options.body);return {document:{...h.wms.document,status:'partial',version:4}};}
  throw new Error('Unexpected test API '+url);
 });
 try{
  h.state.user={id:1,username:'admin',name:'Администратор',role:'admin'};
  assert.match(window.getComputedStyle(window.document.querySelector('#login-form .primary.full')).backgroundColor,/^(#176650|rgb\(23, 102, 80\))$/,'map states must not recolor full-width primary buttons');
  // A section jump must scroll only the editor pane, without changing the URL,
  // dialog scroll offset or document scroll position. Geometry is controlled here;
  // this is a behavioral regression check, not a browser rendering test.
  const pane=window.document.querySelector('#item-form .editor-sections'),dialog=$('item-dialog');
  const originalPaneRect=pane.getBoundingClientRect;
  pane.getBoundingClientRect=()=>({top:120,left:200,bottom:620,right:900});
  Object.defineProperty(pane,'clientHeight',{configurable:true,value:500});
  Object.defineProperty(pane,'clientWidth',{configurable:true,value:700});
  const sections=[...pane.querySelectorAll('.editor-section')],rects=sections.map(x=>x.getBoundingClientRect);
  sections.forEach((section,n)=>{section.getBoundingClientRect=()=>({top:120+n*600-pane.scrollTop,bottom:720+n*600-pane.scrollTop,left:200,right:900});});
  dialog.showModal();dialog.scrollTop=41;window.document.documentElement.scrollTop=377;
  const hash=window.location.hash;
  for(const [n,section] of sections.entries()){
   click('[data-editor-section="'+section.id+'"]');
   assert.equal(pane.scrollTop,n*600);assert.equal(dialog.scrollTop,41);assert.equal(window.document.documentElement.scrollTop,377);assert.equal(window.location.hash,hash);
   assert.equal(window.document.activeElement,section.querySelector('h3'));
   assert.equal(window.document.querySelectorAll('[data-editor-section][aria-current=true]').length,1);
  }
  // Error focus uses the same owner and does not invoke browser ancestor scrolling.
  const input=$('product-name'),inputRect=input.getBoundingClientRect;
  input.getBoundingClientRect=()=>({top:150-pane.scrollTop,bottom:194-pane.scrollTop,left:220,right:600});
  h.formError($('item-form'),{message:'Ошибка',fields:{name:'Название обязательно'}});
  assert.equal(window.document.activeElement,input);assert.equal(pane.scrollTop,30);assert.equal(dialog.scrollTop,41);assert.equal(window.document.documentElement.scrollTop,377);
  input.getBoundingClientRect=inputRect;pane.getBoundingClientRect=originalPaneRect;sections.forEach((section,n)=>section.getBoundingClientRect=rects[n]);
  dialog.close();pane.scrollTop=0;dialog.scrollTop=0;
  await h.loadWMS();await h.openWMSDocument();await h.lookupWMS();assert.ok($('wd-to_warehouse_id').hasAttribute('aria-invalid'));assert.equal(h.wms.draft.lines.length,0);$('wms-document-dialog').close();await h.openWMSDocument({kind:'receipt',to_warehouse_id:1,partner_id:1});await h.lookupWMS();click('[data-lookup-result="0"]');
  $('wl-line_0_quantity').value='3';$('wl-line_0_to_cell_id').value='1';$('wl-line_0_lot_number').value='UI-LOT';submit('wms-document-form');await pause();
  assert.equal(sent.length,1);assert.equal(sent[0].lines[0].quantity,3);assert.equal(sent[0].lines[0].to_cell_id,1);assert.equal(sent[0].partner_id,1);assert.equal($('wms-document-view').open,true);assert.ok(!JSON.stringify(sent[0]).includes('_item'));
  h.openWMSAction('post');submit('wms-action-form');await pause();assert.equal(h.wms.document.status,'completed');$('wms-document-view').close();
  await h.openWMSDocument({kind:'inspection',from_warehouse_id:1,reason:'Проверка качества'});
  assert.equal($('wd-kind').value,'inspection');await h.lookupWMS();click('[data-lookup-result="0"]');
  await h.openCellPicker('destination',0);await pause();
  click('#wms-cell-content [data-plan-zone="2"]');await pause();click('#wms-cell-content [data-plan-cell="2"]');assert.equal(window.document.querySelector('[data-cell-pick="2"]').disabled,true);
  assert.match(window.document.querySelector('#wms-cell-content .seat-reason').textContent,/карантин/);
  click('#wms-cell-content [data-plan-zone="3"]');await pause();click('#wms-cell-content [data-plan-cell="3"]');assert.equal(window.document.querySelector('[data-cell-pick="3"]').disabled,false);
  assert.notEqual($('wl-line_0_to_cell_id').value,'3','a seat click must not commit the destination');
  click('[data-cell-pick="3"]');assert.equal($('wl-line_0_to_cell_id').value,'3');
  h.closeDialog('wms-document-dialog');assert.equal($('wms-document-dialog').open,true);assert.equal(window.document.querySelector('#wms-document-form .discard').hidden,false);click('#wms-document-form .discard-confirm');
  h.wms.view='stock';await h.renderWMS();assert.ok(window.document.querySelector('#wms-content [data-stock-history]'));
  h.wms.view='documents';await h.renderWMS();assert.ok($('wms-doc-filter'));
  await h.openConfig('zones');assert.ok($('wc-purpose'));assert.ok($('wc-temperature_min'));$('wms-config-dialog').close();
  const transfer={...saved,kind:'transfer',status:'shipped',from_warehouse_id:1,to_warehouse_id:2,partner_id:0,version:3,lines:[{...saved.lines[0],quantity:5,to_cell_id:4}]};h.renderWMSDocument(transfer);h.openWMSAction('receive');
  $('wa-qty-201').value='2';$('wa-condition-201').value='good';submit('wms-action-form');await pause();assert.equal(received.receipts[0].quantity,2);assert.equal(received.receipts[0].cell_id,4);assert.equal(received.version,3);assert.equal(h.wms.document.status,'partial');
  // Plan footprints and floor controls, zoom, and search across tiers.
  $('wms-document-view').close();
  structure.cells.push({...structure.cells[1],id:5,code:'UPPER',tier:2});
  h.wms.warehouse=1;h.wms.view='map';await h.loadWMS();await pause();
  assert.ok(window.document.querySelector('.seat-grid'));click('#wms-content [data-plan-zone="2"]');await pause();assert.equal(window.document.querySelector('#wms-content [data-plan-cell="5"]'),null);
  const before=window.document.querySelector('#wms-content [data-plan-scale]').textContent;click('#wms-content [data-plan-zoom="in"]');assert.notEqual(window.document.querySelector('#wms-content [data-plan-scale]').textContent,before);
  for(let n=0;n<12;n++)click('#wms-content [data-plan-zoom="out"]');
  assert.equal(window.document.querySelector('#wms-content [data-plan-scale]').textContent,'25%');
  assert.equal(window.document.querySelector('#wms-content .seat-grid').style.getPropertyValue('zoom'),'0.25');
  assert.equal(window.document.querySelector('#wms-content [data-plan-zoom="out"]').disabled,true);
  click('#wms-content [data-plan-zoom="reset"]');
  assert.equal(window.document.querySelector('#wms-content [data-plan-scale]').textContent,'100%');
  const viewportBefore=window.document.querySelector('#wms-content .seat-viewport');viewportBefore.scrollTop=180;viewportBefore.scrollLeft=240;
  click('#wms-content [data-plan-level="2"]');await pause();
  assert.equal(window.document.querySelector('#wms-content .seat-viewport').scrollTop,180);assert.equal(window.document.querySelector('#wms-content .seat-viewport').scrollLeft,240);
  assert.match(window.document.querySelector('#wms-content .seat-rack-heading').textContent,/Стеллаж 01.*Ярус 2/);assert.equal(window.document.querySelectorAll('#wms-content .seat-row-label').length,0);assert.ok(window.document.querySelector('#wms-content [data-plan-cell="5"]'));assert.equal(window.document.querySelector('#wms-content [data-plan-cell="2"]'),null);
  window.document.querySelector('#wms-content [data-plan-search]').value='CELL-2';click('#wms-content [data-plan-find]');await pause();
  assert.equal(window.document.querySelector('#wms-content [data-plan-level][aria-pressed=true]').dataset.planLevel,'1');assert.ok(window.document.querySelector('#wms-content [data-plan-cell="2"][aria-pressed=true]'));
  // Duplicate codes must offer disambiguation rather than silently pick a zone.
  structure.cells.push({...structure.cells[0],id:6,code:'CELL-2',position:2});
  await h.loadWMS();await pause();window.document.querySelector('#wms-content [data-plan-search]').value='CELL-2';click('#wms-content [data-plan-find]');
  assert.equal(window.document.querySelectorAll('#wms-content [data-plan-match]').length,2);
  click('#wms-content [data-plan-match="6"]');await pause();assert.equal(window.document.querySelector('#wms-content .warehouse-plan').dataset.zone,'1');
  assert.equal(window.document.querySelector('#wms-content [data-plan-cell="6"]').getAttribute('aria-pressed'),'true');
  const first=window.document.querySelector('#wms-content [data-plan-cell="1"]');first.focus();first.dispatchEvent(new window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));assert.equal(window.document.activeElement.dataset.planCell,'6');
  // Keep absent seats as placeholders on another tier; do not change rack alignment.
  click('#wms-content [data-plan-zone="2"]');await pause();click('#wms-content [data-plan-level="2"]');await pause();
  assert.equal(window.document.querySelectorAll('#wms-content .seat-grid .seat-cell').length,1);
  await h.mapMoveFromStock(100,1,1);await pause();assert.equal($('wms-cell-dialog').open,true);assert.equal(h.wms.draft.lines[0].stock_id,100);
  click('#wms-cell-content [data-plan-cell="1"]');assert.equal(window.document.querySelector('#wms-cell-content [data-cell-pick="1"]').disabled,true);
  click('#wms-cell-content [data-plan-zone="2"]');await pause();click('#wms-cell-content [data-plan-cell="2"]');
  click('#wms-cell-content [data-cell-pick="2"]');assert.equal($('wl-line_0_to_cell_id').value,'2');
  $('wl-line_0_quantity').value='2';submit('wms-document-form');await pause();assert.equal(sent.at(-1).kind,'move');assert.equal(sent.at(-1).lines[0].quantity,2);
  await h.openWMSAction('assign');$('wa-assigned_to').value='runner';submit('wms-action-form');await pause();
  assert.equal(assigned.assigned_to,'runner');assert.equal(h.wms.document.status,'assigned');
  assert.ok(window.document.querySelector('[data-wms-action="complete"]'));assert.ok(window.document.querySelector('[data-wms-action="reject"]'));
  const task=structuredClone(h.wms.document);h.state.user.role='manager';h.state.user.username='stranger';h.renderWMSDocument(task);assert.equal(window.document.querySelector('[data-wms-action="complete"]'),null);
  h.state.user.username='runner';h.renderWMSDocument(task);assert.ok(window.document.querySelector('[data-wms-action="complete"]'));await h.openWMSAction('reject');assert.ok($('wa-reason'));$('wms-action-dialog').close();
  h.state.user.username='admin';
  h.state.user.role='viewer';h.renderWMSDocument({...saved,status:'draft'});assert.equal(window.document.querySelector('#wms-view-actions [data-wms-action]'),null);assert.equal(window.document.querySelector('#wms-view-actions [data-edit-document]'),null);
  h.state.user.role='admin';$('wms-document-view').close();await h.openWMSDocument({kind:'receipt',to_warehouse_id:1,partner_id:1});
  h.formError($('wms-document-form'),{message:'Проверьте поля.',fields:{line_0_quantity:'Недостаточно товара.'}});assert.match(window.document.querySelector('#wms-document-form .form-error').textContent,/Недостаточно товара/);
  // Map layout must survive style-src 'self': no HTML style attributes.
  const markup=h.warehousePlan(1,false,null,{overview:true});assert.ok(!/style=/.test(markup));
  assert.match(markup,/floor-receiving/);assert.match(markup,/floor-shipping/);assert.match(markup,/floor-storage/);
  assert.equal(window.getComputedStyle(window.document.querySelector('.seat-rack-places')).display,'flex');
  const freezer={...structure.cells[0],id:700,climate:'frozen',temperature_min:-22,temperature_max:-18,quantity:0,used_weight_g:0,used_volume_mm3:0};
  h.wms.picker={mode:'destination',item:{...product,details:{...product.details,storage_zone:'frozen',temperature_min:-25,temperature_max:-18}},condition:'good',quantity:2};
  assert.equal(h.cellChoiceReason(freezer),'');assert.match(h.cellChoiceReason({...freezer,climate:''}),/условия/);
  assert.match(h.cellChoiceReason({...freezer,temperature_max:-10}),/Температура/);
  // Return from related pages to the exact product and catalog context.
  for(const modal of window.document.querySelectorAll('dialog[open]'))modal.close();
  h.state.user={id:1,username:'admin',name:'Администратор',role:'admin'};
  await h.showPage('inventory');
  $('catalog-query').value='Тест';h.catalog.page=2;
  await h.showProduct(10);$('product-detail-content').scrollTop=160;
  click('#product-stock');await pause();await pause();
  assert.equal(h.state.page,'wms');assert.equal(h.wms.stockItem,10);
  assert.match($('navigation-back').textContent,/Тестовый товар/);
  click('#navigation-back');await pause();await pause();
  assert.equal(h.state.page,'inventory');assert.equal($('product-detail').open,true);
  assert.equal(h.catalog.page,2);assert.equal($('catalog-query').value,'Тест');
  assert.equal($('product-detail-content').scrollTop,160);
  click('#product-history');await pause();
  assert.equal(h.state.page,'logs');assert.equal($('log-item-id').value,'10');
  click('#navigation-back');await pause();await pause();
  assert.equal(h.state.page,'inventory');assert.equal($('product-detail').open,true);
  assert.equal(h.catalog.detail.id,10);assert.equal(h.catalog.page,2);
  // A child editor returns to the product without losing its scroll position.
  $('product-detail-content').scrollTop=120;
  click('#product-edit');await pause();
  assert.equal($('item-dialog').open,true);assert.equal($('product-detail').open,true);
  click('#item-dialog .dialog-back');await pause();
  assert.equal($('item-dialog').open,false);assert.equal($('product-detail').open,true);
  assert.equal($('product-detail-content').scrollTop,120);
  // Page detours restore the parent dialog as well as the product on top.
  $('product-detail').close();$('wms-history-dialog').showModal();await h.showProduct(10);
  click('#product-history');await pause();
  assert.equal($('wms-history-dialog').open,false);
  click('#navigation-back');await pause();await pause();
  assert.equal($('wms-history-dialog').open,true);assert.equal($('product-detail').open,true);
  for(const modal of window.document.querySelectorAll('dialog[open]'))modal.close();
  h.wms.view='map';h.wms.warehouse=1;h.wms.picker=null;await h.loadWMS();await pause();
  click('#wms-content [data-plan-cell]');await pause();
  const cellPopup=window.document.querySelector('#wms-content [data-plan-popup]');
  assert.equal(cellPopup.open,true);assert.match(cellPopup.textContent,/Тестовый товар/);
  assert.ok(cellPopup.querySelector('[data-config="cells"]'));assert.ok(cellPopup.querySelector('[data-receipt-cell]'));
  assert.ok(cellPopup.querySelector('[data-product]'));assert.ok(cellPopup.querySelector('[data-stock-history]'));assert.ok(cellPopup.querySelector('[data-stock-move]'));
  assert.equal(cellPopup.querySelector('[data-cell-open]'),null);
  assert.ok(window.document.querySelector('#wms-content .seat-map-frame > .seat-levels'));

  click('#wms-content [data-plan-close]');assert.equal(cellPopup.open,false);
  const result={passed:true,scenarios:['nested editor and page return','product return from stock and history','required route','receipt','posting','operation selection','map compatibility','dirty forms','filters','configuration','partial receipt','permissions','errors','2D map','tiers','zoom','cell search','map movement','task assignment','task permissions','explicit seat confirmation','unavailable reason','ambiguous search','keyboard navigation','confined section scrolling','confined validation focus','CSP-compatible horizontal racks','shared dock cell conditions']};
  console.log('WMS DOM checks passed:',result.scenarios.join(', '));
  return result;
 }finally{await window.happyDOM.close();}
}
module.exports=run;
if(require.main===module)run(require('happy-dom').Window).catch(error=>{console.error(error);process.exitCode=1;});
