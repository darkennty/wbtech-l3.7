'use strict';
const $ = (id) => document.getElementById(id);
const roles = {admin:'Администратор', manager:'Кладовщик', viewer:'Наблюдатель'};
const descriptions = {admin:'Все операции с товарами, журнал изменений и управление доступом сотрудников.',manager:'Просмотр, добавление и редактирование товаров. Без удаления и управления доступом.',viewer:'Только просмотр товаров. Изменение данных недоступно.'};
const state = {user:null, users:[], items:[], editingUser:null, editingItem:null, deletingItem:null, page:null};
const esc = value => String(value ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date = value => new Date(value).toLocaleDateString('ru-RU');

async function api(path, options={}) {
 let response;
 try { response = await fetch(path, {...options, credentials:'same-origin', headers:{'Content-Type':'application/json',...options.headers}}); }
 catch { throw new Error('Нет связи с сервером. Проверьте подключение и попробуйте ещё раз. Введённые данные сохранены в форме.'); }
 let data; try {data=await response.json();} catch {throw new Error('Сервер вернул неожиданный ответ. Попробуйте ещё раз.');}
 if (!response.ok) {
  const error = new Error(data.error || 'Не удалось выполнить действие. Попробуйте ещё раз.');
  error.fields=data.fields; error.status=response.status;
  if(response.status===401 && path!=='/login' && state.user) showLogin('Сеанс завершён или доступ изменён. Войдите снова.');
  if(data.code==='password_change_required' && state.user) {state.user.must_change_password=true;showPage('password');}
  throw error;
 }
 return data.result;
}
function busy(form, active, text='Сохраняем…') {
 form.dataset.busy=String(active);form.setAttribute('aria-busy',String(active));
 form.querySelectorAll('button').forEach(b=>{b.disabled=active;});
 const b=form.querySelector('[type=submit]');if(!b)return;
 if(active){b.dataset.label=b.textContent;b.textContent=text;}else{b.textContent=b.dataset.label || b.textContent;}
}
function clearErrors(form) {form.querySelector('.form-error')?.classList.remove('success');form.querySelectorAll('.field-error,.form-error').forEach(e=>e.textContent='');form.querySelectorAll('[aria-invalid]').forEach(e=>e.removeAttribute('aria-invalid'));}
function formError(form,error) {
 clearErrors(form);form.querySelector('.form-error').textContent=error.message;
 let first;
 for(const [name,message] of Object.entries(error.fields || {})) {
  const input=form.elements.namedItem(name);if(!input)continue;
  input.setAttribute('aria-invalid','true');const target=$(input.id+'-error');if(target)target.textContent=message;first ||= input;
 }
 if(first)first.focus();
}
function invalid(form, fields) {if(!Object.keys(fields).length)return false;formError(form,{message:'Проверьте отмеченные поля.',fields});return true;}
function passwordIssue(value){if([...value].length<12)return 'Введите не менее 12 символов.';if(new TextEncoder().encode(value).length>72)return 'Пароль слишком длинный: максимум 72 байта (36 букв кириллицы).';if(!value.trim())return 'Пароль не должен состоять только из пробелов.';return '';}
function flash(text) {$('notice').textContent=text;$('notice').hidden=false;}
function showLogin(message='', success=false) {
 state.user=null;state.page=null;state.users=[];state.items=[];
 document.querySelectorAll('dialog[open]').forEach(d=>{d.close();d.querySelector('form')?.reset();});
 $('app').hidden=true;$('loading').hidden=true;$('login-screen').hidden=false;
 $('password-form').reset();
 $('login-password').value='';clearErrors($('login-form'));
 $('login-form').querySelector('.form-error').textContent=message;
 $('login-form').querySelector('.form-error').classList.toggle('success',success);
 $('login-username').focus();
}
function enter(user) {
 state.user=user;$('login-form').reset();$('login-screen').hidden=true;$('loading').hidden=true;$('app').hidden=false;$('notice').hidden=true;
 const roleLabel = roles[user.role];
 const displayName = user.name.trim().toLocaleLowerCase('ru-RU') === roleLabel.toLocaleLowerCase('ru-RU')
  ? user.username : user.name;
 $('account-name').textContent = displayName;
 $('account-role').textContent = 'Роль: ' + roleLabel;
 $('access-nav').hidden=user.role!=='admin';
 document.querySelector('[data-page=inventory]').hidden=user.must_change_password;
 $('access-nav').hidden ||= user.must_change_password;
 showPage(user.must_change_password?'password':user.role==='admin'?'access':'inventory');
}
function showPage(page) {
 if(!state.user)return;
 if(state.user.must_change_password)page='password';
 if(page==='access'&&state.user.role!=='admin')return;
 state.page=page;
 for(const name of ['access','inventory','password']) $(name+'-page').hidden=name!==page;
 document.querySelectorAll('[data-page]').forEach(b=>{if(b.dataset.page===page)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
 if(page==='access') loadUsers();
 if(page==='inventory') loadItems();
 if(page==='password'){
  $('password-title').textContent=state.user.must_change_password?'Замените временный пароль':'Смена пароля';
  $('password-description').textContent=state.user.must_change_password?'Создайте личный пароль, чтобы начать работу. После сохранения войдите с новым паролем.':'После смены пароля потребуется войти снова на всех устройствах.';
 }
}
$('login-form').addEventListener('submit',async e=>{
 e.preventDefault();const form=e.currentTarget;clearErrors(form);
 const username=$('login-username').value.trim(),password=$('login-password').value,fields={};
 if(!username)fields.username='Введите логин, выданный администратором.';if(!password)fields.password='Введите пароль.';if(invalid(form,fields))return;
 busy(form,true,'Входим…');
 try{const data=await api('/login',{method:'POST',body:JSON.stringify({username,password})});enter(data.user);}catch(error){formError(form,error);}finally{busy(form,false);}
});
$('logout').addEventListener('click',async()=>{
 const button=$('logout');button.disabled=true;
 try{await api('/auth/logout',{method:'POST',body:'{}'});$('password-form').reset();showLogin();}catch(error){flash(error.message);}finally{button.disabled=false;}
});
document.querySelectorAll('[data-page]').forEach(button=>button.addEventListener('click',()=>showPage(button.dataset.page)));
document.querySelectorAll('[data-reveal]').forEach(button=>button.addEventListener('click',()=>{
 const input=$(button.dataset.reveal),show=input.type==='password';input.type=show?'text':'password';button.textContent=show?'Скрыть':'Показать';button.setAttribute('aria-label',show?'Скрыть пароль':'Показать пароль');button.setAttribute('aria-pressed',String(show));
}));
$('password-form').addEventListener('submit',async e=>{
 e.preventDefault();const form=e.currentTarget;clearErrors(form);const fields={};
 const current=$('current-password').value,next=$('new-password').value;
 if(!current)fields.current_password='Введите текущий пароль.';
 const issue=passwordIssue(next);if(issue)fields.new_password=issue;
 if(current===next)fields.new_password='Новый пароль должен отличаться от текущего.';
 if(next!==$('confirm-password').value)fields.confirm_password='Пароли не совпадают.';
 if(invalid(form,fields))return;busy(form,true);
 try{await api('/auth/password',{method:'POST',body:JSON.stringify({current_password:current,new_password:next})});form.reset();showLogin('Пароль изменён. Войдите с новым паролем.',true);}catch(error){formError(form,error);}finally{busy(form,false);}
});
async function loadUsers() {
 $('users-error').hidden=true;$('users-body').innerHTML='<tr><td colspan="5" class="empty" role="status">Загружаем сотрудников…</td></tr>';
 try{const data=await api('/users');if(!state.user)return;state.users=data.users;renderUsers();}
 catch(error){$('users-body').innerHTML='';loadError('users-error',error,loadUsers);}
}
function loadError(id,error,retry){const el=$(id);el.hidden=false;el.textContent=error.message+' ';const b=document.createElement('button');b.className='secondary';b.textContent='Повторить';b.addEventListener('click',retry);el.append(b);}
function renderUsers(){
 const query=$('user-search').value.trim().toLowerCase(),filter=$('user-status').value;
 const users=state.users.filter(u=>(u.name+' '+u.username).toLowerCase().includes(query)&&(filter==='all'||u.active===(filter==='active')));
 $('user-count').textContent=users.length+' / '+state.users.length;
 $('users-body').innerHTML=users.length?users.map(u=>`<tr><td><strong>${esc(u.name)}</strong>${u.id===state.user.id?'<span class="you">Это вы</span>':''}<small>${esc(u.username)}</small></td><td>${esc(roles[u.role])}</td><td><span class="badge ${!u.active?'blocked':u.must_change_password?'pending':''}">${!u.active?'Заблокирован':u.must_change_password?'Первый вход':'Активен'}</span>${u.active&&u.must_change_password?'<small>Нужна смена пароля</small>':''}</td><td class="small">${date(u.created_at)}</td><td>${u.id===state.user.id?'<span class="muted small">Ваша учётная запись</span>':`<button class="secondary" data-edit-user="${u.id}" aria-label="Изменить доступ: ${esc(u.name)}">Изменить доступ</button>`}</td></tr>`).join(''):'<tr><td colspan="5" class="empty"><strong>Сотрудники не найдены</strong>Измените запрос или выберите другой фильтр.</td></tr>';
}
$('user-search').addEventListener('input',renderUsers);$('user-status').addEventListener('change',renderUsers);
$('users-body').addEventListener('click',e=>{const b=e.target.closest('[data-edit-user]');if(b)openUser(Number(b.dataset.editUser));});
$('add-user').addEventListener('click',()=>openUser());
$('user-role').addEventListener('change',()=>{$('role-description').textContent=descriptions[$('user-role').value];});
const snapshots=new Map();
function snapshot(form){return JSON.stringify([...new FormData(form).entries()]);}
function openDialog(id){const dialog=$(id),form=dialog.querySelector('form');if(form){snapshots.set(id,snapshot(form));clearErrors(form);form.querySelector('.discard')?.setAttribute('hidden','');}dialog.showModal();}
function closeDialog(id){const dialog=$(id),form=dialog.querySelector('form');if(form?.dataset.busy==='true')return;
 if(form&&snapshots.get(id)!==snapshot(form)){form.querySelector('.discard').hidden=false;form.querySelector('.discard-cancel').focus();return;}dialog.close();form?.reset();}
for(const dialog of document.querySelectorAll('dialog')){
 dialog.addEventListener('cancel',e=>{e.preventDefault();closeDialog(dialog.id);});
 dialog.querySelector('.discard-confirm')?.addEventListener('click',()=>{dialog.close();dialog.querySelector('form').reset();});
 dialog.querySelector('.discard-cancel')?.addEventListener('click',()=>{dialog.querySelector('.discard').hidden=true;dialog.querySelector('input').focus();});
}
document.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',()=>closeDialog(b.dataset.close)));
function openUser(id){
 const user=id?state.users.find(u=>u.id===id):null;state.editingUser=user;
 $('user-form').reset();$('user-dialog-title').textContent=user?'Доступ сотрудника':'Новый сотрудник';
 $('user-dialog-description').textContent=user?'Изменение роли, блокировка или сброс пароля завершат сеансы сотрудника.':'Создайте учётную запись и передайте сотруднику логин и временный пароль лично.';
 $('user-name').value=user?.name||'';$('user-username').value=user?.username||'';$('user-username').disabled=!!user;
 $('user-role').value=user?.role||'viewer';$('role-description').textContent=descriptions[$('user-role').value];
 $('user-active-field').hidden=!user;$('user-active').value=String(user?.active??true);
 $('user-password-label').textContent=user?'Новый временный пароль (необязательно)':'Временный пароль';
 $('user-password-hint').textContent=user?'Оставьте пустым, чтобы сохранить пароль. При сбросе: от 12 символов; сотрудник заменит его при входе.':'От 12 символов. При первом входе сотрудник создаст личный пароль.';
 $('user-password').type='password';const reveal=$('user-form').querySelector('[data-reveal]');reveal.textContent='Показать';reveal.setAttribute('aria-pressed','false');
 $('user-submit').textContent=user?'Сохранить доступ':'Создать учётную запись';openDialog('user-dialog');
}
$('user-form').addEventListener('submit',async e=>{
 e.preventDefault();const form=e.currentTarget,edit=state.editingUser;clearErrors(form);
 const payload={name:$('user-name').value.trim(),username:$('user-username').value.trim().toLowerCase(),role:$('user-role').value,password:$('user-password').value,active:$('user-active').value==='true'},fields={};
 if(!payload.name)fields.name='Введите имя сотрудника.';
 if(!edit&&!/^[a-z0-9][a-z0-9._-]{2,49}$/.test(payload.username))fields.username='От 3 до 50 символов: латинские буквы, цифры, точка, дефис или подчёркивание.';
 if(!edit||payload.password){const issue=passwordIssue(payload.password);if(issue)fields.password=issue;}
 if(invalid(form,fields))return;busy(form,true);
 try{await api(edit?'/users/'+edit.id:'/users',{method:edit?'PATCH':'POST',body:JSON.stringify(payload)});
 $('user-dialog').close();form.reset();
 if(!edit){$('user-search').value='';$('user-status').value='all';}
 flash(edit?`Доступ сотрудника «${payload.name}» сохранён.`:`Учётная запись «${payload.username}» создана. Передайте сотруднику логин и заданный временный пароль лично.`);await loadUsers();
 }catch(error){formError(form,error);}finally{busy(form,false);}
});
async function loadItems(){
 $('add-item').hidden=state.user.role==='viewer';$('logs-section').hidden=state.user.role!=='admin';$('items-error').hidden=true;
 $('inventory-description').textContent=state.user.role==='viewer'?'Вам доступен просмотр. Для изменения товаров обратитесь к администратору.':'Текущие остатки и стоимость товаров.';
 $('items-body').innerHTML='<tr><td colspan="4" class="empty">Загружаем товары…</td></tr>';
 try{const data=await api('/items');if(!state.user)return;state.items=data.items||[];
 $('items-body').innerHTML=state.items.length?state.items.map(i=>`<tr><td><strong>${esc(i.name)}</strong><small>№ ${i.id}</small></td><td>${i.quantity} шт.</td><td>${Number(i.price).toLocaleString('ru-RU',{minimumFractionDigits:2})}</td><td>${state.user.role!=='viewer'?`<button class="secondary" data-edit-item="${i.id}">Изменить</button>`:'Только просмотр'} ${state.user.role==='admin'?`<button class="secondary" data-delete-item="${i.id}">Удалить</button>`:''}</td></tr>`).join(''):'<tr><td colspan="4" class="empty"><strong>Товаров пока нет</strong>Добавленные товары появятся здесь.</td></tr>';
 if(state.user.role==='admin')loadLogs();
 }catch(error){$('items-body').innerHTML='';loadError('items-error',error,loadItems);}
}
function openItem(id){const item=state.items.find(i=>i.id===id);state.editingItem=item;$('item-form').reset();$('item-title').textContent=item?'Изменить товар':'Новый товар';$('item-name').value=item?.name||'';$('item-quantity').value=item?.quantity??0;$('item-price').value=item?.price||'';openDialog('item-dialog');}
$('add-item').addEventListener('click',()=>openItem());
$('items-body').addEventListener('click',e=>{const edit=e.target.closest('[data-edit-item]'),del=e.target.closest('[data-delete-item]');if(edit)openItem(Number(edit.dataset.editItem));if(del){state.deletingItem=state.items.find(i=>i.id===Number(del.dataset.deleteItem));$('delete-description').textContent=`«${state.deletingItem.name}» будет удалён из списка. Восстановить товар автоматически нельзя. Запись останется в журнале.`;$('delete-dialog').querySelector('.form-error').textContent='';$('delete-dialog').showModal();}});
$('item-form').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;if(!form.reportValidity())return;const payload={name:$('item-name').value.trim(),quantity:Number($('item-quantity').value),price:Number($('item-price').value)};if(!payload.name)return formError(form,new Error('Введите название товара.'));busy(form,true);try{await api(state.editingItem?'/items/'+state.editingItem.id:'/items',{method:state.editingItem?'PUT':'POST',body:JSON.stringify(payload)});$('item-dialog').close();form.reset();flash('Товар сохранён.');await loadItems();}catch(error){formError(form,error);}finally{busy(form,false);}});
$('confirm-delete').addEventListener('click',async()=>{const b=$('confirm-delete');b.disabled=true;try{await api('/items/'+state.deletingItem.id,{method:'DELETE'});$('delete-dialog').close();flash('Товар удалён.');await loadItems();}catch(error){$('delete-dialog').querySelector('.form-error').textContent=error.message;}finally{b.disabled=false;}});
async function loadLogs(){const target=$('logs-content');target.textContent='Загружаем журнал…';try{const query=new URLSearchParams({from:$('log-from').value,to:$('log-to').value,user:$('log-user').value.trim(),item_id:$('log-item-id').value});const data=await api('/items/logs?'+query);const logs=data.logs||[];target.innerHTML=logs.length?`<table><thead><tr><th>Товар</th><th>Действие</th><th>Сотрудник</th><th>Дата</th><th>Изменения</th></tr></thead><tbody>${logs.map(l=>`<tr><td>${esc(l.new_data?.name||l.old_data?.name||l.item_id)}</td><td>${esc({INSERT:'Добавление',UPDATE:'Изменение',DELETE:'Удаление'}[l.action]||l.action)}</td><td>${esc(l.changed_by)}</td><td>${date(l.changed_at)}</td><td class="log-details">${esc(logDetails(l))}</td></tr>`).join('')}</tbody></table>`:'<p class="empty">Изменений пока нет.</p>';}catch(error){target.textContent=error.message;}}
function logDetails(log){const fields={name:'Название',quantity:'Количество',price:'Цена'};return Object.entries(fields).filter(([k])=>log.old_data?.[k]!==log.new_data?.[k]).map(([k,label])=>`${label}: ${log.old_data?.[k]??'—'} → ${log.new_data?.[k]??'—'}`).join('\n');}
$('reload-logs').addEventListener('click',loadLogs);
$('log-filters').addEventListener('submit',e=>{e.preventDefault();if($('log-from').value&&$('log-to').value&&$('log-from').value>$('log-to').value){$('logs-content').textContent='Дата начала должна быть не позже даты окончания.';return;}loadLogs();});
$('log-filters').addEventListener('reset',()=>{setTimeout(loadLogs,0);});
// Remove obsolete demo credentials; permissions are never read from local storage.
for(const key of ['wh_token','wh_role','wh_username']){try{localStorage.removeItem(key);}catch{}}
(async()=>{try{const data=await api('/auth/me');enter(data.user);}catch(error){showLogin(error.status===401?'':error.message);}})();
