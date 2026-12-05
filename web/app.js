"use strict";
const $ = (id) => document.getElementById(id);
const roles = {
  admin: "Администратор",
  manager: "Кладовщик",
  viewer: "Наблюдатель",
};
const descriptions = {
  admin:
    "Товары, настройка складов, все операции, списание, инвентаризация и доступ сотрудников.",
  manager:
    "Товары, приёмка, перемещение, отгрузка и контроль качества. Списание и корректировку инвентаризации подтверждает администратор.",
  viewer:
    "Просмотр товаров, складов, остатков и документов. Изменение данных недоступно.",
};
const state = {
  user: null,
  users: [],
  items: [],
  editingUser: null,
  editingItem: null,
  page: null,
};
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const date = (value) => new Date(value).toLocaleDateString("ru-RU");

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      ...options,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...options.headers },
    });
  } catch {
    throw new Error(
      "Нет связи с сервером. Проверьте подключение и попробуйте ещё раз. Введённые данные сохранены в форме.",
    );
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("Сервер вернул неожиданный ответ. Попробуйте ещё раз.");
  }
  if (!response.ok) {
    const error = new Error(
      data.error || "Не удалось выполнить действие. Попробуйте ещё раз.",
    );
    error.fields = data.fields;
    error.status = response.status;
    if (response.status === 401 && path !== "/login" && state.user)
      showLogin("Сеанс завершён или доступ изменён. Войдите снова.");
    if (data.code === "password_change_required" && state.user) {
      state.user.must_change_password = true;
      showPage("password");
    }
    throw error;
  }
  return data.result;
}
function busy(form, active, text = "Сохраняем…") {
  if (active === (form.dataset.busy === "true")) return;
  form.dataset.busy = String(active);
  form.setAttribute("aria-busy", String(active));
  for (const control of form.querySelectorAll("button,input,select,textarea")) {
    if (active) {
      control.dataset.busyDisabled = String(control.disabled);
      control.disabled = true;
    } else {
      control.disabled = control.dataset.busyDisabled === "true";
      delete control.dataset.busyDisabled;
    }
  }
  const button = form.querySelector("[type=submit]");
  if (!button) return;
  if (active) {
    button.dataset.label = button.textContent;
    button.textContent = text;
  } else {
    button.textContent = button.dataset.label || button.textContent;
    delete button.dataset.label;
  }
}
function clearErrors(form) {
  form.querySelector(".form-error")?.classList.remove("success");
  form
    .querySelectorAll(".field-error,.form-error")
    .forEach((e) => (e.textContent = ""));
  form
    .querySelectorAll("[aria-invalid]")
    .forEach((e) => e.removeAttribute("aria-invalid"));
}
// Scroll exactly one owning surface. scrollIntoView would scroll every ancestor.
function revealWithin(target, container, align = "nearest") {
  if (!target) return;
  container ||= target.closest(
    ".seat-viewport,.editor-sections,.wms-document-body,#product-detail-content,.editor-footer,dialog",
  );
  if (!container) return;
  const box = container.getBoundingClientRect(),
    rect = target.getBoundingClientRect();
  const top = box.top + container.clientTop,
    left = box.left + container.clientLeft;
  const bottom = top + container.clientHeight,
    right = left + container.clientWidth;
  const dy =
    align === "start"
      ? rect.top - top
      : rect.top < top
        ? rect.top - top
        : rect.bottom > bottom
          ? Math.min(rect.top - top, rect.bottom - bottom)
          : 0;
  const dx =
    rect.left < left
      ? rect.left - left
      : rect.right > right
        ? Math.min(rect.left - left, rect.right - right)
        : 0;
  container.scrollTop += dy;
  container.scrollLeft += dx;
}
function focusWithin(target) {
  if (!target) return;
  target.focus({ preventScroll: true });
  revealWithin(target);
}
function formError(form, error) {
  clearErrors(form);
  form.querySelector(".form-error").textContent = error.message;
  const unmatched = [];
  for (const [name, message] of Object.entries(error.fields || {})) {
    const control =
      name === "images"
        ? $("product-files")
        : name === "lines"
          ? $("wms-lookup")
          : form.elements.namedItem(name);
    let input = control?.setAttribute ? control : control?.[0];
    if (input?.tagName === "SELECT" && input.hidden) input = $(input.id + "-search") || input;
    if (!input || input.type === "hidden") unmatched.push(message);
    if (!input) continue;
    for (
      let group = input.closest("details");
      group;
      group = group.parentElement?.closest("details")
    )
      group.open = true;
    input.setAttribute("aria-invalid", "true");
    const target = $(
      name === "images"
        ? "product-images-error"
        : name === "lines"
          ? "wms-lines-error"
          : input.id + "-error",
    );
    if (target) target.textContent = message;
  }
  if (unmatched.length)
    form.querySelector(".form-error").textContent +=
      " " + [...new Set(unmatched)].join(" ");
  focusWithin(form.querySelector("[aria-invalid=true]:not([type=hidden])"));
}
function invalid(form, fields) {
  if (!Object.keys(fields).length) return false;
  formError(form, { message: "Проверьте отмеченные поля.", fields });
  return true;
}
function passwordIssue(value) {
  if ([...value].length < 12) return "Введите не менее 12 символов.";
  if (new TextEncoder().encode(value).length > 72)
    return "Пароль слишком длинный: максимум 72 байта (36 букв кириллицы).";
  if (!value.trim()) return "Пароль не должен состоять только из пробелов.";
  return "";
}
function generateTemporaryPassword() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  let password = "";
  if (!window.crypto?.getRandomValues)
    throw new Error("Браузер не поддерживает безопасную генерацию пароля.");
  while (password.length < 24) {
    const bytes = new Uint8Array(32);
    window.crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte >= 216) continue;
      password += alphabet[byte % 54];
      if (password.length === 24) break;
    }
  }
  return password;
}
function flash(text) {
  $("notice").textContent = text;
  $("notice").hidden = false;
}
function showLogin(message = "", success = false) {
  navigationTrail.length = 0;
  productReturnContext = null;
  preparedReturn = null;
  state.page = null;
  updateBackNavigation();
  state.user = null;
  state.page = null;
  state.users = [];
  state.items = [];
  ++wms.seq;
  ++catalog.request;
  ++catalog.openRequest;
  wms.structure = null;
  wms.draft = null;
  wms.document = null;
  wms.picker = null;
  wms.action = null;
  wms.lookup = [];
  wms.products.clear();
  wms.stockChoices.clear();
  catalog.detail = null;
  catalog.images = [];
  document.querySelectorAll("dialog[open]").forEach((d) => {
    d.close();
    d.querySelector("form")?.reset();
  });
  $("app").hidden = true;
  $("loading").hidden = true;
  $("login-screen").hidden = false;
  $("password-form").reset();
  $("login-password").value = "";
  clearErrors($("login-form"));
  $("login-form").querySelector(".form-error").textContent = message;
  $("login-form")
    .querySelector(".form-error")
    .classList.toggle("success", success);
  $("login-username").focus();
}
function enter(user) {
  state.user = user;
  $("login-form").reset();
  $("login-screen").hidden = true;
  $("loading").hidden = true;
  $("app").hidden = false;
  $("notice").hidden = true;
  const roleLabel = roles[user.role];
  const displayName =
    user.name.trim().toLocaleLowerCase("ru-RU") ===
    roleLabel.toLocaleLowerCase("ru-RU")
      ? user.username
      : user.name;
  $("account-name").textContent = displayName;
  $("account-role").textContent = "Роль: " + roleLabel;
  $("access-nav").hidden = user.role !== "admin";
  document.querySelector("[data-page=inventory]").hidden =
    user.must_change_password;
  $("access-nav").hidden ||= user.must_change_password;
  $("wms-nav").hidden = user.must_change_password;
  $("logs-nav").hidden = user.must_change_password || user.role !== "admin";
  $("home-nav").hidden = user.must_change_password;
  $("home-access").hidden = user.role !== "admin";
  $("home-logs").hidden = user.role !== "admin";
  showPage(user.must_change_password ? "password" : "home");
}
const navigationTrail = [];
let productReturnContext = null;
let preparedReturn = null;
function captureNavigation() {
  return {
    dialogs: [...document.querySelectorAll("dialog[open]")]
      .filter((d) => d.id)
      .map((d) => d.id),
    page: state.page,
    scroll: window.scrollY,
    product: productReturnContext,
    catalogPage: catalog.page,
    filters: Object.fromEntries(
      [
        "catalog-query",
        "catalog-category",
        "catalog-status",
        "catalog-sort",
        "log-from",
        "log-to",
        "log-user",
        "log-item-id",
      ].map((id) => [id, $(id).value]),
    ),
    warehouse: Object.fromEntries(
      [
        "view",
        "warehouse",
        "stockPage",
        "docPage",
        "stockItem",
        "stockQuery",
        "stockCondition",
        "docQuery",
        "docKind",
        "docStatus",
        "taskStatus",
        "taskScope",
        "taskPage",
      ].map((k) => [k, wms[k]]),
    ),
  };
}
function rememberProductReturn() {
  productReturnContext = {
    id: catalog.detail.id,
    name: catalog.detail.name,
    scroll: $("product-detail-content").scrollTop,
  };
  preparedReturn = captureNavigation();
}
function updateBackNavigation() {
  const previous = navigationTrail.at(-1),
    button = $("navigation-back"),
    heading = state.page
      ? $(state.page + "-page")?.querySelector(".page-heading")
      : null;
  document
    .querySelectorAll(".page-heading.has-navigation-back")
    .forEach((el) => el.classList.remove("has-navigation-back"));
  if (heading) {
    heading.prepend(button);
    if (previous) heading.classList.add("has-navigation-back");
  } else $("main").prepend(button);
  button.hidden = !previous;
  button.textContent = previous?.product
    ? "К товару «" + previous.product.name + "»"
    : "Назад";
}
$("home-brand").addEventListener("click", () => {
  navigationTrail.length = 0;
  productReturnContext = null;
  preparedReturn = null;
  updateBackNavigation();
  showPage("home", false);
  window.scrollTo({ top: 0, behavior: "instant" });
});
$("navigation-back").addEventListener("click", async () => {
  const previous = navigationTrail.pop();
  if (!previous) return;
  Object.assign(wms, previous.warehouse);
  catalog.page = previous.catalogPage;
  for (const [id, value] of Object.entries(previous.filters))
    $(id).value = value;
  await showPage(previous.page, false);
  for (const id of previous.dialogs || []) {
    if (id !== "product-detail" && !$(id).open) $(id).showModal();
  }
  window.scrollTo({ top: previous.scroll, behavior: "instant" });
  if (previous.product) {
    await showProduct(previous.product.id);
    $("product-detail-content").scrollTop = previous.product.scroll;
  }
});
async function showPage(page, remember = true) {
  if (!state.user) return;
  if (state.user.must_change_password) page = "password";
  if (["access", "logs"].includes(page) && state.user.role !== "admin") return;
  if (remember && state.page && (state.page !== page || productReturnContext))
    navigationTrail.push(preparedReturn || captureNavigation());
  productReturnContext = null;
  preparedReturn = null;
  document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  $("notice").hidden = true;
  $("notice").textContent = "";
  state.page = page;
  updateBackNavigation();
  for (const name of ["home", "access", "inventory", "password", "wms", "logs"])
    $(name + "-page").hidden = name !== page && !(name === "inventory" && page === "logs");
  $("inventory-catalog").hidden = page === "logs";
  if (page === "logs") $("add-item").hidden = true;
  document.querySelectorAll("[data-page]").forEach((b) => {
    if (b.dataset.page === page || (page === "logs" && b.dataset.page === "inventory" && b.closest(".sidebar"))) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  if (page === "access") await loadUsers();
  if (page === "inventory") await loadItems();
  if (page === "logs") await loadLogs();
  if (page === "wms") await loadWMS();
  if (page === "password") {
    $("password-title").textContent = state.user.must_change_password
      ? "Замените временный пароль"
      : "Смена пароля";
    $("password-description").textContent = state.user.must_change_password
      ? "Создайте личный пароль, чтобы начать работу. После сохранения войдите с новым паролем."
      : "После смены пароля потребуется войти снова на всех устройствах.";
  }
}
$("login-form").addEventListener("input", () => {
  const error = $("login-form").querySelector(".form-error");
  if (error.textContent) error.textContent = "";
});
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  clearErrors(form);
  const username = $("login-username").value.trim(),
    password = $("login-password").value,
    fields = {};
  if (!username) fields.username = "Введите логин, выданный администратором.";
  if (!password) fields.password = "Введите пароль.";
  if (invalid(form, fields)) return;
  busy(form, true, "Входим…");
  try {
    const data = await api("/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    enter(data.user);
  } catch (error) {
    formError(form, error);
  } finally {
    busy(form, false);
  }
});
$("logout").addEventListener("click", async () => {
  const button = $("logout");
  button.disabled = true;
  try {
    await api("/auth/logout", { method: "POST", body: "{}" });
    $("password-form").reset();
    showLogin();
  } catch (error) {
    flash(error.message);
  } finally {
    button.disabled = false;
  }
});
document.querySelectorAll("[data-page]").forEach((button) =>
  button.addEventListener("click", () => {
    if (button.dataset.page === "wms") {
      wms.warehouse = 0;
      wms.view = "map";
      wms.picker = null;
    }
    showPage(button.dataset.page);
  }),
);
document.querySelectorAll("[data-reveal]").forEach((button) =>
  button.addEventListener("click", () => {
    const input = $(button.dataset.reveal),
      show = input.type === "password";
    input.type = show ? "text" : "password";
    button.textContent = show ? "Скрыть" : "Показать";
    button.setAttribute(
      "aria-label",
      show ? "Скрыть пароль" : "Показать пароль",
    );
    button.setAttribute("aria-pressed", String(show));
  }),
);
$("password-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  clearErrors(form);
  const fields = {};
  const current = $("current-password").value,
    next = $("new-password").value;
  if (!current) fields.current_password = "Введите текущий пароль.";
  const issue = passwordIssue(next);
  if (issue) fields.new_password = issue;
  if (current === next)
    fields.new_password = "Новый пароль должен отличаться от текущего.";
  if (next !== $("confirm-password").value)
    fields.confirm_password = "Пароли не совпадают.";
  if (invalid(form, fields)) return;
  busy(form, true);
  try {
    await api("/auth/password", {
      method: "POST",
      body: JSON.stringify({ current_password: current, new_password: next }),
    });
    form.reset();
    showLogin("Пароль изменён. Войдите с новым паролем.", true);
  } catch (error) {
    formError(form, error);
  } finally {
    busy(form, false);
  }
});
async function loadUsers() {
  $("users-error").hidden = true;
  if (!$("users-body").children.length)
    $("users-body").innerHTML =
      '<tr><td colspan="5" class="empty" role="status">Загружаем сотрудников…</td></tr>';
  try {
    const data = await api("/users");
    if (!state.user) return;
    state.users = data.users;
    renderUsers();
  } catch (error) {
    $("users-body").innerHTML = "";
    loadError("users-error", error, loadUsers);
  }
}
function loadError(id, error, retry) {
  const el = $(id);
  el.hidden = false;
  el.textContent = error.message + " ";
  const b = document.createElement("button");
  b.className = "secondary";
  b.textContent = "Повторить";
  b.addEventListener("click", retry);
  el.append(b);
}
function renderUsers() {
  const query = $("user-search").value.trim().toLowerCase(),
    filter = $("user-status").value;
  const users = state.users.filter(
    (u) =>
      (u.name + " " + u.username).toLowerCase().includes(query) &&
      (filter === "all" || u.active === (filter === "active")),
  );
  $("user-count").textContent = users.length + " / " + state.users.length;
  $("users-body").innerHTML = users.length
    ? users
        .map(
          (u) =>
            `<tr><td><strong>${esc(u.name)}</strong>${u.id === state.user.id ? '<span class="you">Это вы</span>' : ""}<small>${esc(u.username)}</small></td><td>${esc(roles[u.role])}</td><td><span class="badge ${!u.active ? "blocked" : u.must_change_password ? "pending" : ""}">${!u.active ? "Заблокирован" : u.must_change_password ? "Первый вход" : "Активен"}</span>${u.active && u.must_change_password ? "<small>Нужна смена пароля</small>" : ""}</td><td class="small">${date(u.created_at)}</td><td>${u.id === state.user.id ? '<span class="muted small">Ваша учётная запись</span>' : `<button class="secondary" data-edit-user="${u.id}" aria-label="Изменить доступ: ${esc(u.name)}">Изменить доступ</button>`}</td></tr>`,
        )
        .join("")
    : '<tr><td colspan="5" class="empty"><strong>Сотрудники не найдены</strong>Измените запрос или выберите другой фильтр.</td></tr>';
}
$("user-search").addEventListener("input", renderUsers);
$("user-status").addEventListener("change", renderUsers);
$("users-body").addEventListener("click", (e) => {
  const b = e.target.closest("[data-edit-user]");
  if (b) openUser(Number(b.dataset.editUser));
});
$("add-user").addEventListener("click", () => openUser());
$("user-role").addEventListener("change", () => {
  $("role-description").textContent = descriptions[$("user-role").value];
});
function openDialog(id) {
  const dialog = $(id),
    form = dialog.querySelector("form");
  if (form) {
    form.querySelectorAll("input,select,textarea").forEach(input => { delete input.dataset.validationTouched; delete input.dataset.validationChanged; });
    clearErrors(form);
  }
  if (!dialog.open) dialog.showModal();
}
function closeDialog(id) {
  const dialog = $(id),
    form = dialog.querySelector("form");
  if (form?.dataset.busy === "true") return;
  dialog.close();
  form?.reset();
}
for (const dialog of document.querySelectorAll("dialog")) {
  const heading = dialog.querySelector(".dialog-heading,.editor-header");
  if (heading) {
    heading.querySelector("[data-close]")?.remove();
    const back = document.createElement("button");
    back.type = "button";
    back.className = "secondary dialog-back";
    back.textContent = "Назад";
    back.addEventListener("click", () => closeDialog(dialog.id));
    heading.prepend(back);
  }

  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeDialog(dialog.id);
  });
}
document
  .querySelectorAll("[data-close]")
  .forEach((b) =>
    b.addEventListener("click", () => closeDialog(b.dataset.close)),
  );
function openUser(id) {
  const user = id ? state.users.find((u) => u.id === id) : null;
  state.editingUser = user;
  let generatedPassword = "";
  if (!user) {
    try {
      generatedPassword = generateTemporaryPassword();
    } catch (error) {
      flash(error.message);
      return;
    }
  }
  $("user-form").reset();
  $("user-dialog-title").textContent = user
    ? "Доступ сотрудника"
    : "Новый сотрудник";
  $("user-dialog-description").textContent = user
    ? "Изменение роли, блокировка или сброс пароля завершат сеансы сотрудника."
    : "Пароль будет создан автоматически и показан после сохранения.";
  $("user-name").value = user?.name || "";
  $("user-username").value = user?.username || "";
  $("user-username").disabled = !!user;
  $("user-role").value = user?.role || "viewer";
  $("role-description").textContent = descriptions[$("user-role").value];
  $("user-active-field").hidden = !user;
  $("user-active").value = String(user?.active ?? true);
  $("user-password-field").hidden = !user;
  $("user-password-label").textContent =
    "Новый временный пароль (необязательно)";
  $("user-password-hint").textContent =
    "Оставьте пустым, чтобы сохранить пароль. При сбросе сотрудник заменит его при входе.";
  $("user-password").value = generatedPassword;
  $("user-password").type = "password";
  const reveal = $("user-form").querySelector("[data-reveal]");
  reveal.textContent = "Показать";
  reveal.setAttribute("aria-pressed", "false");
  $("user-submit").textContent = user
    ? "Сохранить доступ"
    : "Создать учётную запись";
  openDialog("user-dialog");
}
$("user-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget,
    edit = state.editingUser;
  clearErrors(form);
  const payload = {
      name: $("user-name").value.trim(),
      username: $("user-username").value.trim().toLowerCase(),
      role: $("user-role").value,
      password: $("user-password").value,
      active: $("user-active").value === "true",
    },
    fields = {};
  if (!payload.name) fields.name = "Введите имя сотрудника.";
  if (!edit && !/^[a-z0-9][a-z0-9._-]{2,49}$/.test(payload.username))
    fields.username =
      "От 3 до 50 символов: латинские буквы, цифры, точка, дефис или подчёркивание.";
  if (!edit || payload.password) {
    const issue = passwordIssue(payload.password);
    if (issue) fields.password = issue;
  }
  if (invalid(form, fields)) return;
  busy(form, true);
  try {
    await api(edit ? "/users/" + edit.id : "/users", {
      method: edit ? "PATCH" : "POST",
      body: JSON.stringify(payload),
    });
    $("user-dialog").close();
    form.reset();
    if (!edit) {
      $("user-search").value = "";
      $("user-status").value = "all";
    }
    if (edit && payload.password)
      showUserCredentials(
        payload.name,
        payload.username,
        payload.password,
        true,
      );
    else if (edit) flash(`Доступ сотрудника «${payload.name}» сохранён.`);
    else showUserCredentials(payload.name, payload.username, payload.password);
    await loadUsers();
  } catch (error) {
    formError(form, error);
  } finally {
    busy(form, false);
  }
});
let createdUserCredentials = null;
function showUserCredentials(name, username, password, reset = false) {
  createdUserCredentials = { username, password };
  $("user-credentials-title").textContent = reset
    ? "Временный пароль обновлён"
    : "Учётная запись создана";
  $("created-user-name").textContent = name;
  $("created-user-username").textContent = username;
  $("created-user-password").textContent = password;
  $("user-credentials-status").textContent = "";
  $("user-credentials-dialog").showModal();
}
async function copyUserCredential(kind) {
  if (!createdUserCredentials) return;
  const text =
      kind === "username"
        ? createdUserCredentials.username
        : createdUserCredentials.password,
    label = kind === "username" ? "Логин" : "Пароль",
    status = $("user-credentials-status");
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch {}
  if (!copied && document.execCommand) {
    const buffer = document.createElement("textarea");
    buffer.className = "sr-only";
    buffer.value = text;
    document.body.append(buffer);
    buffer.select();
    try {
      copied = document.execCommand("copy");
    } catch {}
    buffer.remove();
  }
  status.textContent = copied
    ? label + " скопирован."
    : "Не удалось скопировать автоматически. Выделите значение и скопируйте вручную.";
}
$("copy-user-username").addEventListener("click", () =>
  copyUserCredential("username"),
);
$("copy-user-password").addEventListener("click", () =>
  copyUserCredential("password"),
);
$("user-credentials-dialog").addEventListener("close", () => {
  createdUserCredentials = null;
  $("created-user-name").textContent = "";
  $("created-user-username").textContent = "";
  $("created-user-password").textContent = "";
  $("user-credentials-status").textContent = "";
});
async function loadLogs() {
  const target = $("logs-content");
  if (!target.children.length) target.textContent = "Загружаем журнал…";
  try {
    const query = new URLSearchParams({
      from: $("log-from").value,
      to: $("log-to").value,
      user: $("log-user").value.trim(),
      item_id: $("log-item-id").value,
    });
    const data = await api("/items/logs?" + query);
    const logs = data.logs || [];
    target.innerHTML = logs.length
      ? `<table><thead><tr><th>Товар</th><th>Действие</th><th>Сотрудник</th><th>Дата</th><th>Изменения</th></tr></thead><tbody>${logs.map((l) => `<tr><td>${esc(l.item_name || l.new_data?.name || l.old_data?.name || "Товар удалён")}</td><td>${esc({ INSERT: "Добавление", UPDATE: "Изменение", DELETE: "Удаление" }[l.action] || l.action)}</td><td>${esc(l.changed_by)}</td><td>${new Date(l.changed_at).toLocaleString("ru-RU")}</td><td class="log-details">${esc(logDetails(l))}</td></tr>`).join("")}</tbody></table>`
      : '<p class="empty">Изменений пока нет.</p>';
  } catch (error) {
    target.textContent = error.message;
  }
}
function logDetails(log) {
  if (log.action === "INSERT")
    return (
      "Карточка создана" + (log.new_data?.sku ? " · " + log.new_data.sku : "")
    );
  const before = log.old_data || {},
    after = log.new_data || {},
    changes = [];
  const labels = {
    name: "Название",
    description: "Описание",
    category: "Категория",
    quantity: "Количество",
    price: "Цена",
    status: "Статус",
    barcode: "Штрихкод",
    length_mm: "Длина, мм",
    width_mm: "Ширина, мм",
    height_mm: "Высота, мм",
    weight_g: "Вес, г",
  };
  const value = (key, v) =>
    key === "seller_id" ? (catalog.sellers.find(p => p.id === Number(v))?.name || (Number(v) ? "Продавец №" + v : "—")) :
    v == null || v === ""
      ? "—"
      : typeof v === "boolean"
        ? v
          ? "Да"
          : "Нет"
        : key === "category"
          ? categoryName(v)
          : key === "status"
            ? productStatus[v] || v
            : key === "storage_zone"
              ? zones[v] || v
              : key === "unit"
                ? productUnits[v] || v
                : String(v);
  const compare = (key, label, a, b) => {
    const normalized = (v) => {
      if (numericKeys.has(key)) return Number(v || 0);
      if (booleanKeys.has(key)) return !!v;
      return v ?? "";
    };
    if (JSON.stringify(normalized(a)) !== JSON.stringify(normalized(b)))
      changes.push(`${label}: ${value(key, a)} → ${value(key, b)}`);
  };
  for (const [key, label] of Object.entries(labels))
    compare(key, label, before[key], after[key]);
  for (const key of detailKeys) {
    const label =
      (key === "seller_id" ? "Продавец" : document.querySelector(`label[for="product-${key}"]`)?.textContent) || key;
    compare(key, label, before.details?.[key], after.details?.[key]);
  }
  const attrs =
    catalog.categories.find((c) => c.id === (after.category || before.category))
      ?.attributes || catalog.categories.flatMap((c) => c.attributes);
  for (const key of new Set([
    ...Object.keys(before.characteristics || {}),
    ...Object.keys(after.characteristics || {}),
  ]))
    compare(
      key,
      attrs.find((a) => a.key === key)?.label || key,
      before.characteristics?.[key],
      after.characteristics?.[key],
    );
  if ((before.images || after.images) && JSON.stringify(before.images || []) !== JSON.stringify(after.images || []))
    changes.push(
      `Фотографии: ${before.images?.length || 0} → ${after.images?.length || 0}. Изменён состав или порядок.`,
    );
  return changes.join("\n") || "Карточка сохранена без изменения полей.";
}
$("reload-logs").addEventListener("click", loadLogs);
$("log-filters").addEventListener("submit", (e) => {
  e.preventDefault();
  if (
    $("log-from").value &&
    $("log-to").value &&
    $("log-from").value > $("log-to").value
  ) {
    $("logs-content").textContent =
      "Дата начала должна быть не позже даты окончания.";
    return;
  }
  loadLogs();
});
$("log-filters").addEventListener("reset", () => {
  setTimeout(loadLogs, 0);
});
// Remove obsolete demo credentials; permissions are never read from local storage.
for (const key of ["wh_token", "wh_role", "wh_username"]) {
  try {
    localStorage.removeItem(key);
  } catch {}
}
document.addEventListener("DOMContentLoaded", async () => {
  try {
    const data = await api("/auth/me");
    enter(data.user);
  } catch (error) {
    showLogin(error.status === 401 ? "" : error.message);
  }
});

// Accelerators operate only in the active editor, never in a confirmation dialog.
document.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  const top = [...document.querySelectorAll("dialog[open]")].at(-1);
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    const form = top?.querySelector("#item-form,#wms-document-form");
    if (form && form.dataset.busy !== "true") {
      event.preventDefault();
      form.requestSubmit();
    }
  }
  if (
    event.key === "/" &&
    !top &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.target.closest("input,textarea,select,[contenteditable=true]")
  ) {
    const search = $(state.page + "-page")?.querySelector("input[type=search]");
    if (search) {
      event.preventDefault();
      search.focus();
    }
  }
});
