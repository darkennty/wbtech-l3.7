"use strict";
const WMS_PAGE_SIZE = 20;
const wms = {
  view: "map",
  structure: null,
  summary: {},
  warehouse: 0,
  seq: 0,
  stockPage: 1,
  docPage: 1,
  stockItem: 0,
  stockQuery: "",
  stockOwner: 0,
  stockCondition: "",
  docQuery: "",
  docKind: "",
  docStatus: "",
  taskStatus: "assigned",
  taskScope: "all",
  taskPage: 1,
  stockChoices: new Map(),
  draft: null,
  document: null,
  lookup: [],
  lookupCell: 0,
  picker: null,
  config: null,
  action: null,
  products: new Map(),
};
const operationNames = {
  receipt: "Приёмка от поставщика",
  return: "Возврат из ПВЗ",
  move: "Перемещение внутри склада",
  transfer: "Отправка на другой склад",
  shipment: "Отгрузка в ПВЗ",
  supplier_return: "Возврат поставщику",
  writeoff: "Списание",
  count: "Инвентаризация",
  inspection: "Контроль качества",
};
const docStates = {
  draft: "Черновик",
  reserved: "Зарезервирован",
  shipped: "В пути",
  partial: "Принят частично",
  completed: "Завершён",
  cancelled: "Отменён",
  assigned: "Назначена задача",
  rejected: "Задача отклонена",
};
const stockStates = {
  good: "Годный",
  quarantine: "На проверке",
  damaged: "Повреждён / брак",
};
const zonePurposes = {
  storage: "Хранение",
  receiving: "Приёмка",
  shipping: "Отгрузка",
  quarantine: "Карантин и брак",
};
const actionNames = {
  created: "Создан",
  edited: "Изменён черновик",
  reserve: "Зарезервировать",
  unreserve: "Снять резерв",
  ship: "Отгрузить",
  post: "Провести",
  receive: "Принять на склад",
  deliver: "Подтвердить получение",
  cancel: "Отменить операцию",
  assign: "Назначить задачу",
  complete: "Завершить перемещение",
  reject: "Отклонить задачу",
};
const kindHelp = {
  receipt:
    "Приёмка от поставщика увеличит остаток в выбранных ячейках. Для прослеживаемых товаров укажите партию, даты и серийные номера.",
  return:
    "Возврат связан с исходной отгрузкой в ПВЗ. Товар сначала поступает в карантин; возвратить больше отправленного нельзя.",
  move: "Перемещается только свободный остаток. Состояние товара сохраняется, обе ячейки должны относиться к одному складу.",
  transfer:
    "Сначала резерв, затем отгрузка. У получателя товар будет в пути до фактической приёмки. Допускаются частичные поступления.",
  shipment:
    "В ПВЗ отправляется годный непросроченный товар. После отгрузки подтвердите получение.",
  supplier_return:
    "Поставщику можно вернуть годный, повреждённый и просроченный товар. Поставщик должен совпадать с поставщиком партии.",
  writeoff:
    "Укажите причину утраты, брака или порчи. Черновик может подготовить кладовщик; проводит списание администратор.",
  count:
    "Введите фактическое количество, включая ноль. Если остаток изменится после сохранения черновика, проведение будет остановлено. Корректировку проводит администратор.",
  inspection:
    "По результатам проверки переведите товар в годное состояние, карантин или брак. Выберите ячейку, подходящую для нового состояния.",
};
const canWork = () => state.user && state.user.role !== "viewer";
const isAdmin = () => state.user?.role === "admin";
const W = (id) => wms.structure?.warehouses.find((x) => x.id === Number(id));
const Z = (id) => wms.structure?.zones.find((x) => x.id === Number(id));
const C = (id) => wms.structure?.cells.find((x) => x.id === Number(id));
const P = (id) => wms.structure?.partners.find((x) => x.id === Number(id));
const D = (key) => $("wd-" + key);
const unitLabel = (i) => productUnits[i?.details?.unit] || "шт.";
const stateBadge = (value, labels) =>
  `<span class="wms-status wms-status-${esc(value)}">${esc(labels[value] || value)}</span>`;
const opt = (values, current, empty = "Выберите") =>
  `<option value="">${esc(empty)}</option>` +
  values
    .map(
      ([v, label, disabled]) =>
        `<option value="${esc(v)}" ${String(v) === String(current) ? "selected" : ""} ${disabled ? "disabled" : ""}>${esc(label)}</option>`,
    )
    .join("");
function field(
  prefix,
  key,
  label,
  value = "",
  type = "text",
  options = [],
  hint = "",
) {
  const id = prefix + key,
    common = `id="${id}" name="${key}" aria-describedby="${id}-hint ${id}-error"`;
  const numeric = key.startsWith("temperature_")
    ? 'step="any" min="-100" max="100"'
    : 'step="1" min="0"';
  let input =
    type === "select"
      ? `<select ${common}>${opt(options, value)}</select>`
      : type === "textarea"
        ? `<textarea ${common} maxlength="1000">${esc(value)}</textarea>`
        : type === "checkbox"
          ? `<input ${common} type="checkbox" ${value ? "checked" : ""}>`
          : `<input ${common} type="${type}" value="${esc(value ?? "")}" ${type === "number" ? numeric : 'maxlength="500"'}>`;
  return `<div class="field ${type === "checkbox" ? "wms-check" : ""}"><label for="${id}">${esc(label)}</label>${input}<small class="muted" id="${id}-hint">${esc(hint)}</small><small class="field-error" id="${id}-error"></small></div>`;
}
function setSelectValues(root) {
  root.querySelectorAll("select").forEach((el) => {
    const chosen = el.querySelector("option[selected]");
    el.value = chosen?.value || "";
  });
}
function destinationField(prefix, key, label, value, options, action) {
  return field(prefix, key, label, value, "select", options.filter(([, , disabled]) => !disabled)).replace(
    /(<select\b[^>]*>[\s\S]*?<\/select>)/,
    `<div class="destination-control">$1<button type="button" class="secondary wms-map-choose" ${action}>На карте</button></div>`,
  );
}
function wmsBusy(form, on, label) {
  busy(form, on, label);
}
async function loadWMS() {
  const seq = ++wms.seq;
  if (!state.user) return;
  $("wms-error").hidden = true;
  $("wms-content").setAttribute("aria-busy", "true");
  $("wms-create-document").hidden = !canWork();
  try {
    const [structure, summary] = await Promise.all([
      api("/wms/structure"),
      api("/wms/summary"),
    ]);
    if (seq !== wms.seq || !state.user) return;
    wms.structure = structure;
    wms.summary = summary;
    $("wms-warehouse-filter").innerHTML = opt(
      structure.warehouses.map((x) => [
        x.id,
        x.name + (x.active ? "" : " · отключён"),
      ]),
      wms.warehouse,
      "Все склады",
    );
    $("wms-summary").innerHTML = [
      ["На складах", summary.on_hand],
      ["Доступно годного", summary.available],
      ["В резерве", summary.reserved],
      ["Между складами", summary.in_transit],
      ["Карантин и брак", summary.quarantine],
      ["Годность ≤ 30 дней", summary.expiring],
    ]
      .map(
        ([l, v]) =>
          `<article><strong>${Number(v).toLocaleString("ru-RU")}</strong><span>${l}</span></article>`,
      )
      .join("");
    await renderWMS(seq);
  } catch (e) {
    loadError("wms-error", e, loadWMS);
  } finally {
    if (seq === wms.seq) $("wms-content").removeAttribute("aria-busy");
  }
}
async function renderWMS(seq = ++wms.seq) {
  if (!wms.structure) return loadWMS();
  document.querySelectorAll("[data-wms-tab]").forEach((b) => {
    if (b.dataset.wmsTab === wms.view) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  $("wms-error").hidden = true;
  $("wms-create-document").textContent =
    wms.view === "tasks" ? "Создать перемещение" : "Создать операцию";
  $("wms-warehouse-filter").disabled = wms.view === "partners";
  if (wms.view === "map") {
    renderWarehouseMap();
    return;
  }
  if (wms.view === "partners") {
    renderPartners();
    return;
  }
  if (!$("wms-content").children.length)
    $("wms-content").innerHTML = '<p class="empty">Загружаем…</p>';
  $("wms-content").setAttribute("aria-busy", "true");
  try {
    if (wms.view === "tasks") {
      await renderMoveTasks(seq);
      return;
    }
    if (wms.view === "stock") {
      const q = new URLSearchParams({
        warehouse_id: wms.warehouse,
        q: wms.stockQuery,
        condition: wms.stockCondition,
        item_id: wms.stockItem,
        owner_id: wms.stockOwner,
        page: wms.stockPage,
        limit: WMS_PAGE_SIZE,
      });
      const data = await api("/wms/stock?" + q);
      if (seq !== wms.seq) return;
      $("wms-content").innerHTML =
        `<section class="panel"><form id="wms-stock-filter" class="wms-filter"><label>Поиск<input name="q" type="search" value="${esc(wms.stockQuery)}" placeholder="Товар, артикул, штрихкод, партия или ячейка"></label><label>Продавец / владелец<select name="owner_id">${opt(wms.structure.partners.filter(p => p.kind === "seller").map(p => [p.id,p.name]), wms.stockOwner, "Все владельцы")}</select></label><label>Состояние<select name="condition">${opt(Object.entries(stockStates), wms.stockCondition, "Все состояния")}</select></label><button class="primary" type="submit">Найти</button><button class="secondary" type="reset">Сбросить</button></form><p class="wms-table-caption">${data.total} позиций ${wms.stockItem ? "· выбран товар из каталога" : ""}. Партии отсортированы по сроку годности: сначала ближайший (FEFO).</p>${stockTable(data.stock)}${pagination("stock", data.total, wms.stockPage)}</section>`;
    } else {
      const q = new URLSearchParams({
        warehouse_id: wms.warehouse,
        q: wms.docQuery,
        kind: wms.docKind,
        status: wms.docStatus,
        page: wms.docPage,
        limit: WMS_PAGE_SIZE,
      });
      const data = await api("/wms/documents?" + q);
      if (seq !== wms.seq) return;
      $("wms-content").innerHTML =
        `<section class="panel"><form id="wms-doc-filter" class="wms-filter"><label>Номер или основание<input name="q" type="search" value="${esc(wms.docQuery)}"></label><label>Операция<select name="kind">${opt(Object.entries(operationNames), wms.docKind, "Все операции")}</select></label><label>Состояние<select name="status">${opt(Object.entries(docStates), wms.docStatus, "Все состояния")}</select></label><button type="submit" class="primary">Найти</button><button type="reset" class="secondary">Сбросить</button></form><div class="table-scroll"><table><thead><tr><th>Операция</th><th>Маршрут</th><th>Состояние</th><th>Автор / дата</th><th>Основание</th></tr></thead><tbody>${data.documents.map((d) => `<tr class="operation-row" data-operation-row="${d.id}"><td><button class="wms-text-button" data-document="${d.id}">${esc(d.number)}</button><small>${esc(operationNames[d.kind])}</small></td><td>${operationRoute(d).map(esc).join(" → ")}</td><td>${stateBadge(d.status, docStates)}${d.assigned_to ? `<small>Исполнитель: ${esc(d.assigned_to)}</small>` : ""}</td><td>${esc(d.created_by)}<small>${new Date(d.created_at).toLocaleString("ru-RU")}</small></td><td>${esc(d.reference || "—")}</td></tr>`).join("") || '<tr><td colspan="5" class="empty">Операций по выбранным условиям нет.</td></tr>'}</tbody></table></div>${pagination("docs", data.total, wms.docPage)}</section>`;
    }
  } catch (e) {
    if (seq === wms.seq) loadError("wms-error", e, loadWMS);
  } finally {
    if (seq === wms.seq) $("wms-content").removeAttribute("aria-busy");
  }
}
function pagination(kind, total, page) {
  return `<div class="catalog-pagination"><button class="secondary" data-wms-page="${kind}" data-step="-1" ${page <= 1 ? "disabled" : ""}>Назад</button><span>${total} позиций · страница ${page} из ${Math.max(1, Math.ceil(total / WMS_PAGE_SIZE))}</span><button class="secondary" data-wms-page="${kind}" data-step="1" ${page * WMS_PAGE_SIZE >= total ? "disabled" : ""}>Далее</button></div>`;
}
function stockTable(rows, compact = false) {
  return `<div class="table-scroll"><table><thead><tr><th>Товар / партия</th><th>Адрес</th><th>Состояние</th><th>Остаток</th><th>Резерв / свободно</th><th>Годность / контрагенты</th><th>Действия</th></tr></thead><tbody>${rows.map((s) => `<tr><td><button class="wms-text-button" data-product="${s.item_id}">${esc(s.name)}</button><small>${esc(s.sku)} · ${esc(s.lot_number || "Без партии")}${s.serial ? " · SN " + esc(s.serial) : ""}</small></td><td>${esc(s.warehouse)}<small>${esc(s.zone)} / ${esc(s.cell)}</small></td><td>${stateBadge(s.condition, stockStates)}</td><td><strong>${s.quantity}</strong> ${unitLabel(s)}</td><td>${s.reserved} / <strong>${s.available}</strong></td><td>${s.expires_on ? `<span class="${s.expires_on <= new Date().toISOString().slice(0, 10) ? "wms-expired" : ""}">${esc(s.expires_on)}</span>` : "Не ограничен"}<small>${esc(s.supplier || "Не указан")}</small><small>Владелец: ${esc(s.owner || "Не указан (старый остаток)")}</small></td><td><button type="button" class="secondary" data-stock-map="${s.cell_id}" data-map-warehouse="${s.warehouse_id}" data-map-item="${s.item_id}">Показать на карте</button><button class="secondary" data-stock-history="${s.id}">Движения</button>${canWork() && !compact ? `<button class="secondary" data-stock-move="${s.id}" data-stock-warehouse="${s.warehouse_id}" data-stock-cell="${s.cell_id}">Переместить</button>` : ""}</td></tr>`).join("") || '<tr><td colspan="7" class="empty">Остатков нет. Оформите приёмку или измените фильтры.</td></tr>'}</tbody></table></div>`;
}
function cellMap(warehouse, picker = false) {
  return warehousePlan(warehouse, picker);
}
function renderWarehouseMap() {
  const wh = W(wms.warehouse);
  if (!wh) {
    $("wms-content").innerHTML =
      `<div class="wms-section-heading"><h2>Склады</h2>${isAdmin() ? '<button class="primary" data-config="warehouses">+ Добавить склад</button>' : ""}</div><div class="wms-warehouse-grid">${
        wms.structure.warehouses
          .map((w) => {
            const zones = wms.structure.zones.filter(
                (z) => z.warehouse_id === w.id,
              ),
              cells = wms.structure.cells.filter((c) =>
                zones.some((z) => z.id === c.zone_id),
              );
            return `<article class="panel wms-warehouse-card"><span class="eyebrow">${esc(w.code)} · ${w.active ? "Работает" : "Отключён"}</span><h2>${esc(w.name)}</h2><p class="muted">${esc(w.address || "Адрес не указан")}</p><p>${zones.length} зон · ${cells.length} ячеек · ${cells.reduce((n, c) => n + c.quantity, 0)} ед.</p><button class="primary" data-open-warehouse="${w.id}">Открыть карту</button>${isAdmin() ? `<button class="secondary" data-config="warehouses" data-id="${w.id}">Настроить</button><button type="button" class="danger" data-delete-warehouse="${w.id}">Удалить склад</button>` : ""}</article>`;
          })
          .join("") ||
        '<div class="panel empty"><h2>Начните со структуры склада</h2><p>Администратор создаёт склад, зоны с условиями хранения и ячейки. Затем можно оформлять приёмку.</p></div>'
      }</div>`;
    return;
  }
  $("wms-content").innerHTML =
    `<section class="panel wms-map-panel"><div class="wms-section-heading"><div><h2>${esc(wh.name)}</h2><p class="muted small">${esc(wh.address)} · Нажмите ячейку, чтобы увидеть товары и доступные действия.</p></div>${isAdmin() ? `<div class="warehouse-structure-actions"><button type="button" class="primary" data-config="zones">+ Добавить зону</button><button type="button" class="primary" data-config="cells" ${wms.structure.zones.some(z => z.warehouse_id === wh.id && z.active) ? "" : "disabled"}>+ Добавить ячейку</button><button type="button" class="secondary" data-config="warehouses" data-id="${wh.id}">Параметры склада</button><button type="button" class="danger" data-delete-warehouse="${wh.id}">Удалить склад</button></div>` : ""}</div>${cellMap(wh.id)}</section>`;
}
function renderPartners() {
  $("wms-content").innerHTML =
    `<section class="panel"><div class="toolbar"><div><h2>Поставщики и пункты выдачи</h2><p class="muted small">Получатели и отправители для складских документов.</p></div>${isAdmin() ? '<button class="primary" data-config="partners">+ Добавить контрагента</button>' : ""}</div><div class="table-scroll"><table><thead><tr><th>Название / код</th><th>Тип</th><th>Адрес</th><th>Контакт</th><th>Состояние</th><th></th></tr></thead><tbody>${wms.structure.partners.map((p) => `<tr><td><strong>${esc(p.name)}</strong><small>${esc(p.code)}</small></td><td>${p.kind === "supplier" ? "Поставщик" : p.kind === "seller" ? "Продавец / владелец" : "ПВЗ"}</td><td>${esc(p.city || "Город не указан")}<small>${esc(p.address)}</small></td><td>${esc(p.contact)}</td><td>${p.active ? "Действует" : "Отключён"}</td><td>${isAdmin() ? `<button class="secondary" data-config="partners" data-id="${p.id}">Изменить</button>` : ""}</td></tr>`).join("") || '<tr><td colspan="6" class="empty">Добавьте поставщика для приёмки или ПВЗ для отправки товара.</td></tr>'}</tbody></table></div></section>`;
}
async function openConfig(entity, id = 0, zone = 0) {
  if (!isAdmin()) return;
  const source = wms.structure[entity].find((v) => v.id === Number(id));
  const v = {
    active: true,
    kind: "supplier",
    warehouse_id: wms.warehouse,
    zone_id: Number(zone),
    purpose: "storage",
    climate: "dry",
    rack: 1,
    tier: 1,
    position: 1,
    length_mm: 1000,
    width_mm: 600,
    height_mm: 500,
    max_weight_g: 30000,
    max_units: 20,
    ...source,
  };
  wms.config = { entity, id: Number(id) };
  const wh = wms.structure.warehouses
      .filter((x) => x.active)
      .map((x) => [x.id, x.name]),
    zs = wms.structure.zones
      .filter(
        (x) => x.active && (!wms.warehouse || x.warehouse_id === wms.warehouse),
      )
      .map((x) => [x.id, W(x.warehouse_id)?.name + " / " + x.name]);
  let html = "";
  const add = (k, l, t = "text", o = [], hint = "") => {
    html += field("wc-", k, l, v[k], t, o, hint);
  };
  if (entity === "warehouses" || entity === "partners") {
    if (entity === "partners")
      add("kind", "Тип", "select", [
        ["supplier", "Поставщик"],
        ["pickup", "ПВЗ"],
        ["seller", "Продавец / владелец"],
      ]);
    add("code", "Код *");
    add("name", "Название *");
    add("city", entity === "warehouses" ? "Город *" : "Город (обязателен для ПВЗ)");
    add("address", "Адрес");
    if (entity === "partners") add("contact", "Контакт");
    add("active", "Действует", "checkbox");
  }
  if (entity === "zones") {
    add("warehouse_id", "Склад *", "select", wh);
    add("code", "Код зоны *");
    add("name", "Название зоны *");
    add("purpose", "Назначение *", "select", Object.entries(zonePurposes));
    add(
      "climate",
      "Условия зоны по умолчанию *",
      "select",
      Object.entries(zones),
      "Используются ячейками без собственного режима. В общей приёмке и отгрузке задайте условия отдельным местам.",
    );
    add("temperature_min", "Температура от, °C", "number");
    add("temperature_max", "Температура до, °C", "number");
    html += `<fieldset class="wms-categories"><legend>Допустимые категории</legend><p class="muted small">Не выбирайте ничего, если ограничение по категории не требуется. Условия хранения проверяются отдельно.</p>${catalog.categories.map((c) => `<label><input type="checkbox" name="categories" value="${esc(c.id)}" ${(v.categories || []).includes(c.id) ? "checked" : ""}> ${esc(c.name)}</label>`).join("")}</fieldset>`;
    add("active", "Зона действует", "checkbox");
  }
  if (entity === "cells") {
    add("zone_id", "Зона *", "select", zs);
    add("code", "Код ячейки *", "text", [], "Например: A-01-02-03");
    for (const [k, l] of Object.entries({
      rack: "Стеллаж",
      tier: "Ярус",
      position: "Позиция",
      length_mm: "Длина, мм",
      width_mm: "Ширина, мм",
      height_mm: "Высота, мм",
      max_weight_g: "Грузоподъёмность, г",
      max_units: "Лимит единиц",
    }))
      add(k, l + " *", "number");
    add(
      "climate",
      "Условия ячейки",
      "select",
      Object.entries(zones),
      "Не выбрано — используются условия зоны. Для приёмки и отгрузки можно задать отдельный режим места.",
    );
    add("temperature_min", "Температура ячейки от, °C", "number");
    add("temperature_max", "Температура ячейки до, °C", "number");
    add("blocked", "Ячейка заблокирована", "checkbox");
  }
  $("wms-config-fields").innerHTML = html;
  setSelectValues($("wms-config-fields"));
  $("wms-config-title").textContent =
    (id ? "Изменить: " : "Добавить: ") +
    {
      warehouses: "склад",
      zones: "зону",
      cells: "ячейку",
      partners: "контрагента",
    }[entity];
  $("wms-config-hint").textContent =
    "Изменение условий занятой зоны или размеров занятой ячейки потребует предварительного перемещения товара. Коды должны быть уникальными.";
  if (id)
    for (const key of [
      "warehouse_id",
      "zone_id",
      ...(entity === "partners" ? ["kind"] : []),
    ]) {
      const input = $("wc-" + key);
      if (input) input.disabled = true;
    }
  openDialog("wms-config-dialog");
}
$("wms-config-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  if (form.dataset.busy === "true") return;
  const data = {};
  for (const input of form.querySelectorAll("input,select,textarea")) {
    if (input.name === "categories") continue;
    data[input.name] =
      input.type === "checkbox"
        ? input.checked
        : input.type === "number" || input.name.endsWith("_id")
          ? input.value === ""
            ? null
            : Number(input.value)
          : input.value.trim();
  }
  if (wms.config.entity === "zones")
    data.categories = [
      ...form.querySelectorAll("[name=categories]:checked"),
    ].map((x) => x.value);
  if (invalid(form, validateConfiguration(wms.config.entity, data))) return;
  wmsBusy(form, true, "Сохраняем…");
  try {
    await api(
      "/wms/configuration/" +
        wms.config.entity +
        (wms.config.id ? "/" + wms.config.id : ""),
      { method: wms.config.id ? "PUT" : "POST", body: JSON.stringify(data) },
    );
    $("wms-config-dialog").close();
    flash("Настройки сохранены.");
    await loadWMS();
  } catch (err) {
    formError(form, err);
  } finally {
    wmsBusy(form, false);
  }
});
$("wms-create-document").addEventListener("click", () =>
  openWMSDocument(wms.view === "tasks" ? { kind: "move" } : {}),
);
$("wms-refresh").addEventListener("click", async () => {
  const button = $("wms-refresh");
  $("notice").hidden = true;
  button.disabled = true;
  button.textContent = "Обновляем…";
  try {
    await loadWMS();

  } finally {
    button.disabled = false;
    button.textContent = "Обновить данные";
  }
});
$("wms-warehouse-filter").addEventListener("change", () => {
  wms.warehouse = Number($("wms-warehouse-filter").value);
  wms.stockPage = wms.docPage = wms.taskPage = 1;
  renderWMS();
});
document.querySelectorAll("[data-wms-tab]").forEach((b) =>
  b.addEventListener("click", () => {
    if (wms.view !== b.dataset.wmsTab) {
      navigationTrail.push(captureNavigation());
      updateBackNavigation();
    }
    wms.view = b.dataset.wmsTab;
    renderWMS();
  }),
);
$("wms-content").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  if (f.id === "wms-stock-filter") {
    wms.stockOwner = Number(f.elements.owner_id.value);
    wms.stockQuery = f.elements.q.value;
    wms.stockCondition = f.elements.condition.value;
    wms.stockPage = 1;
  }
  if (f.id === "wms-task-filter") {
    wms.taskScope = f.elements.scope.value;
    wms.taskStatus = f.elements.status.value;
    wms.taskPage = 1;
  }
  if (f.id === "wms-doc-filter") {
    wms.docQuery = f.elements.q.value;
    wms.docKind = f.elements.kind.value;
    wms.docStatus = f.elements.status.value;
    wms.docPage = 1;
  }
  renderWMS();
});
$("wms-content").addEventListener("reset", (e) => {
  if (e.target.id === "wms-stock-filter") {
    wms.stockQuery = wms.stockCondition = "";
    wms.stockOwner = 0;
    wms.stockItem = 0;
    wms.stockPage = 1;
  } else if (e.target.id === "wms-task-filter") {
    wms.taskScope = "all";
    wms.taskStatus = "assigned";
    wms.taskPage = 1;
  } else {
    wms.docQuery = wms.docKind = wms.docStatus = "";
    wms.docPage = 1;
  }
  setTimeout(renderWMS, 0);
});
async function wmsClick(e) {
  const b = e.target.closest("button") || (
    !e.target.closest("a,input,select,textarea") &&
    e.target.closest("[data-operation-row]")?.querySelector("[data-document]")
  );
  if (!b) return;
  try {
    if (b.dataset.deleteWarehouse) {
      b.disabled = true;
      try {
        await api("/wms/warehouses/" + Number(b.dataset.deleteWarehouse), {method:"DELETE"});
        if (wms.warehouse === Number(b.dataset.deleteWarehouse)) wms.warehouse = 0;
        planPreferences.delete(Number(b.dataset.deleteWarehouse));
        await loadWMS();
        flash("Склад удалён.");
      } finally { if (b.isConnected) b.disabled = false; }
      return;
    }
    if (b.dataset.stockMap) {
      const cell = C(b.dataset.stockMap);
      if (!cell) throw new Error("Ячейка не найдена. Обновите данные.");
      const warehouse = Number(b.dataset.mapWarehouse);
      const item = Number(b.dataset.mapItem);
      const highlighted = new Set([cell.id]);
      b.disabled = true;
      try {
        for (let page = 1; ; page++) {
          const data = await api(
            "/wms/stock?" +
              new URLSearchParams({
                warehouse_id: warehouse,
                item_id: item,
                page,
                limit: 200,
              }),
          );
          for (const row of data.stock) {
            if (
              row.quantity > 0 &&
              row.item_id === item &&
              row.warehouse_id === warehouse
            )
              highlighted.add(row.cell_id);
          }
          if (!data.stock.length || page * 200 >= data.total) break;
        }
      } finally {
        b.disabled = false;
      }
      navigationTrail.push(captureNavigation());
      updateBackNavigation();
      wms.warehouse = warehouse;
      wms.view = "map";
      wms.picker = null;
      planPreferences.set(wms.warehouse, {
        zone: cell.zone_id,
        tier: cell.tier,
        overview:
          new Set([...highlighted].map((id) => C(id)?.zone_id)).size > 1,
        selected: cell.id,
        highlighted: [...highlighted],
        scale: 1,
      });
      $("wms-warehouse-filter").value = String(wms.warehouse);
      await renderWMS();
      queueMicrotask(() => {
        $("wms-content")
          .querySelector(`[data-plan-cell="${cell.id}"]`)
          ?.focus({ preventScroll: true });
      });
    }
    if (b.hasAttribute("data-plan-tasks")) {
      navigationTrail.push(captureNavigation());
      updateBackNavigation();
      wms.view = "tasks";
      wms.taskStatus = "assigned";
      wms.taskPage = 1;
      await renderWMS();
    }
    if (b.dataset.config) {
      await ensureCategories();
      openConfig(b.dataset.config, b.dataset.id, b.dataset.zone);
    }
    if (b.dataset.openWarehouse) {
      navigationTrail.push(captureNavigation());
      updateBackNavigation();
      wms.warehouse = Number(b.dataset.openWarehouse);
      $("wms-warehouse-filter").value = String(wms.warehouse);
      wms.view = "map";
      renderWMS();
    }
    if (b.dataset.receiptCell) {
      const c = C(b.dataset.receiptCell);
      await openWMSDocument({
        kind: "receipt",
        to_warehouse_id: Z(c.zone_id).warehouse_id,
        _destinationCell: c.id,
      });
    }
    if (b.dataset.cellOpen) await inspectCell(Number(b.dataset.cellOpen));
    if (b.dataset.document) await showWMSDocument(Number(b.dataset.document));
    if (b.dataset.product) await showProduct(Number(b.dataset.product));
    if (b.dataset.stockHistory)
      await stockHistory(Number(b.dataset.stockHistory));
    if (b.dataset.stockMove) {
      const quantity = selectedStockQuantity(b);
      if (quantity !== null)
        await mapMoveFromStock(
          Number(b.dataset.stockMove),
          Number(b.dataset.stockWarehouse),
          Number(b.dataset.stockCell),
          quantity,
        );
    }
    if (b.dataset.wmsPage) {
      if (b.dataset.wmsPage === "stock")
        wms.stockPage += Number(b.dataset.step);
      else if (b.dataset.wmsPage === "tasks")
        wms.taskPage += Number(b.dataset.step);
      else wms.docPage += Number(b.dataset.step);
      renderWMS();
    }
  } catch (err) {
    if (b.dataset.quantityInput) {
      const input = $(b.dataset.quantityInput);
      $(input.id + "-error").textContent = err.message;
      focusWithin(input);
    } else flash(err.message);
  }
}
$("wms-content").addEventListener("click", wmsClick);
$("wms-cell-content").addEventListener("click", wmsClick);
$("product-stock").addEventListener("click", () => {
  rememberProductReturn();
  $("product-detail").close();
  wms.stockItem = catalog.detail.id;
  wms.stockQuery = wms.stockCondition = "";
    wms.stockOwner = 0;
  wms.warehouse = 0;
  wms.stockPage = 1;
  wms.view = "stock";
  showPage("wms");
});
function incomingKind(kind) {
  return kind === "receipt" || kind === "return";
}
function outboundKind(kind) {
  return ["transfer", "shipment", "supplier_return"].includes(kind);
}
function documentValues() {
  const d = wms.draft;
  for (const key of [
    "kind",
    "from_warehouse_id",
    "to_warehouse_id",
    "partner_id",
    "owner_id",
    "source_document_id",
    "reference",
    "reason",
  ]) {
    const el = D(key);
    if (el) d[key] = key.endsWith("_id") ? Number(el.value) : el.value.trim();
  }
  if (["move", "inspection", "count", "writeoff"].includes(d.kind))
    d.to_warehouse_id = d.from_warehouse_id;
  return d;
}
function documentHeader() {
  if (
    wms.draft.kind === "transfer" &&
    wms.draft.from_warehouse_id === wms.draft.to_warehouse_id
  )
    wms.draft.to_warehouse_id = 0;
  const d = wms.draft,
    wh = wms.structure.warehouses
      .filter((x) => x.active)
      .map((x) => [x.id, x.name]);
  let html = field(
    "wd-",
    "kind",
    "Тип операции *",
    d.kind,
    "select",
    Object.entries(operationNames),
  );
  if (!incomingKind(d.kind))
    html += field(
      "wd-",
      "from_warehouse_id",
      "Склад-отправитель *",
      d.from_warehouse_id,
      "select",
      wh,
    );
  if (incomingKind(d.kind) || d.kind === "transfer")
    html += field(
      "wd-",
      "to_warehouse_id",
      "Склад-получатель *",
      d.to_warehouse_id,
      "select",
      d.kind === "transfer"
        ? wh.filter(([id]) => id !== d.from_warehouse_id)
        : wh,
    );
  if (d.kind === "receipt") html += field("wd-", "owner_id", "Продавец / владелец *", d.owner_id, "select", wms.structure.partners.filter(p => p.active && p.kind === "seller").map(p => [p.id,p.name]));
  if (["receipt", "return", "shipment", "supplier_return"].includes(d.kind)) {
    const k = ["receipt", "supplier_return"].includes(d.kind)
      ? "supplier"
      : "pickup";
    html += field(
      "wd-",
      "partner_id",
      k === "supplier" ? "Поставщик *" : "ПВЗ *",
      d.partner_id,
      "select",
      wms.structure.partners
        .filter((p) => p.active && p.kind === k && (k !== "pickup" || samePickupCity(p, W(d.kind === "return" ? d.to_warehouse_id : d.from_warehouse_id))))
        .map((p) => [p.id, p.name]),
    );
  }
  if (d.kind === "return")
    html += field(
      "wd-",
      "source_document_id",
      "Исходная отгрузка *",
      d.source_document_id,
      "select",
      d.source_document_id
        ? [[d.source_document_id, d.reference || "Выбранная отгрузка"]]
        : [],
      "Выберите исходную отгрузку.",
    );
  const requiredReason = [
    "writeoff",
    "count",
    "inspection",
    "return",
    "supplier_return",
  ].includes(d.kind);
  if (requiredReason)
    html += field("wd-", "reason", "Причина *", d.reason, "textarea");
  html += `<details class="operation-extra" ${d.reference || (!requiredReason && d.reason) ? "open" : ""}><summary>Основание${requiredReason ? "" : " и комментарий"}</summary><div class="field-grid">${field("wd-", "reference", "Основание / внешний номер", d.reference)}${requiredReason ? "" : field("wd-", "reason", "Комментарий", d.reason, "textarea")}</div></details>`;
  $("wms-document-fields").innerHTML = html;
  setSelectValues($("wms-document-fields"));
  $("wms-kind-help").textContent = kindHelp[d.kind];
  $("wms-source-map").hidden = incomingKind(d.kind);
  $("wms-lookup").placeholder =
    d.kind === "return"
      ? "Номер исходной отгрузки в ПВЗ"
      : "Название, артикул, штрихкод или партия";
  $("wms-lookup-results").innerHTML = "";
  $("wms-lookup-hint").textContent =
    d.kind === "return"
      ? "Выберите исходную отправленную отгрузку. У каждой возвращаемой позиции выберите ячейку карантина на складе-получателе. Товар поступает на проверку; после контроля качества его можно переместить на хранение."
      : incomingKind(d.kind)
        ? (d.kind === "return" ? "" : "Добавьте активный товар, затем выберите ячейку назначения у каждой строки. Годный товар — в подходящую ячейку приёмки или хранения; товар на проверке — в карантин. Остатки появятся после проведения операции.")
        : "Выберите склад и найдите товар. Партии с ближайшим сроком годности показаны первыми.";
  if (D("partner_id")) {
    const hint = $("wd-partner_id-hint");
    hint.textContent = ["receipt", "supplier_return"].includes(d.kind) ? "Поставщик — компания или ИП, от которых поступает товар. Может отличаться от продавца — владельца товара." : "ПВЗ должен находиться в городе склада. Показаны только подходящие пункты; межскладские перемещения доступны между любыми городами.";
  }
  lockDocumentHeader();
  if (d.kind === "return") loadReturnShipments();
}
function lockDocumentHeader() {
  for (const key of [
    "kind",
    "from_warehouse_id",
    "to_warehouse_id",
    "partner_id",
    "source_document_id",
  ]) {
    const el = D(key);
    if (el)
      el.disabled =
        !!wms.draft.lines.length || (key === "kind" && !!wms.draft.id);
  }
}
async function openWMSDocument(seed = {}, cell = 0) {
  if (!canWork()) return;
  try {
    wms.structure = await api("/wms/structure");
    await ensureCategories();
    wms.draft = {
      kind: "receipt",
      from_warehouse_id: wms.warehouse || 0,
      to_warehouse_id: wms.warehouse || 0,
      partner_id: 0,
      owner_id: 0,
      source_document_id: 0,
      reference: "",
      reason: "",
      lines: [],
      ...structuredClone(seed),
    };
    wms.lookup = [];
    wms.lookupCell = cell;
    if (["move", "inspection", "count", "writeoff"].includes(wms.draft.kind))
      wms.draft.to_warehouse_id = wms.draft.from_warehouse_id;
    if (wms.draft.id) {
      for (const l of wms.draft.lines) {
        l._name = l.name;
        l._sku = l.sku;
      }
    }
    $("wms-document-title").textContent = wms.draft.id
      ? "Черновик " + wms.draft.number
      : "Новая операция";
    $("wms-lookup").value = "";
    await hydrateDraftLines();
    documentHeader();
    renderDocumentLines();
    openDialog("wms-document-dialog");
    $("wms-document-dialog").scrollTop = 0;
    document.querySelector("#wms-document-form .wms-document-body").scrollTop =
      0;
    if (cell) await lookupWMS();
  } catch (e) {
    flash(e.message);
  }
}
$("wms-document-fields").addEventListener("change", (e) => {
  documentValues();
  if (e.target.name === "kind") {
    wms.lookupCell = 0;
    wms.draft.partner_id = 0;
    wms.draft.source_document_id = 0;
    documentHeader();
    renderDocumentLines();
  } else if (e.target.name === "source_document_id") {
    if (e.target.value) selectReturnShipment(Number(e.target.value));
  } else if (e.target.name.endsWith("warehouse_id")) {
    if (["shipment","return"].includes(wms.draft.kind)) {
      const warehouse = W(wms.draft.kind === "return" ? wms.draft.to_warehouse_id : wms.draft.from_warehouse_id);
      if (!samePickupCity(P(wms.draft.partner_id),warehouse)) wms.draft.partner_id=0;
      documentHeader();
    }
    if (wms.draft.kind === "transfer") documentHeader();
    wms.lookupCell = 0;
    $("wms-lookup-results").innerHTML = "";
  }
});
function destinationOptions(warehouse, line = null) {
  const picker = line
    ? {
        mode: "destination",
        item: line._item || wms.products.get(line.item_id),
        quantity: line.quantity,
        condition: line.condition,
        sourceCell: line._stock?.cell_id,
        index: wms.draft.lines.indexOf(line),
      }
    : null;
  return wms.structure.cells
    .filter((c) => Z(c.zone_id)?.warehouse_id === Number(warehouse))
    .map((c) => {
      const reason = picker
        ? cellChoiceReason(c, picker)
        : c.blocked || !Z(c.zone_id)?.active || !W(warehouse)?.active || c.quantity >= c.max_units || c.used_weight_g >= c.max_weight_g
          ? "Недоступна"
          : "";
      return [
        c.id,
        Z(c.zone_id).name + " / " + c.code + (reason ? " · " + reason : ""),
        !!reason,
      ];
    }).filter(([, , unavailable]) => !unavailable);
}
function syncDocumentLines() {
  for (let n = 0; n < wms.draft.lines.length; n++) {
    const l = wms.draft.lines[n];
    for (const key of [
      "quantity",
      "to_cell_id",
      "lot_number",
      "serial",
      "manufactured_on",
      "expires_on",
      "condition",
    ]) {
      const el = $("wl-line_" + n + "_" + key);
      if (el)
        l[key] = ["quantity", "to_cell_id"].includes(key)
          ? Number(el.value)
          : el.value.trim();
    }
  }
}
function renderDocumentLines() {
  const d = wms.draft,
    needCell = ["receipt", "return", "move", "inspection", "transfer"].includes(
      d.kind,
    );
  $("wms-document-lines").innerHTML =
    d.lines
      .map((l, n) => {
        const pre = "line_" + n + "_";
        let fields = field(
          "wl-",
          pre + "quantity",
          d.kind === "count" ? "Фактическое количество *" : "Количество *",
          l.quantity,
          "number",
        );
        if (needCell)
          fields += destinationField(
            "wl-",
            pre + "to_cell_id",
            d.kind === "transfer"
              ? "Плановая ячейка получателя"
              : "Ячейка назначения *",
            l.to_cell_id,
            destinationOptions(d.to_warehouse_id, l),
            `data-destination-map="${n}"`,
          );
        if (incomingKind(d.kind)) {
          fields += field(
            "wl-",
            pre + "condition",
            "Состояние",
            l.condition,
            "select",
            Object.entries(stockStates).filter(
              ([key]) => d.kind !== "return" || key !== "good",
            ),
          );
          if (d.kind === "receipt") {
            const details = l._item?.details || {},
              tracking = [];
            tracking.push(
              field(
                "wl-",
                pre + "lot_number",
                details.batch_tracking ? "Партия *" : "Партия",
                l.lot_number || "",
                "text",
                [],
                details.batch_tracking
                  ? "Номер LOT / Batch с упаковки или документов поставщика. Если номера нет, присвойте внутренний номер партии поступления (например, IN-20261122-01). Разные производственные партии и сроки годности не объединяйте."
                  : details.serial_tracking
                    ? "Необязательно. Номер LOT / Batch с упаковки; если его нет, оставьте пустым — товар учитывается по серийному номеру."
                    : "Необязательно. Номер LOT / Batch с упаковки; если его нет, оставьте пустым — при проведении партия получит номер операции приёмки.",
              ).replace('type="text"', 'type="text" placeholder="Например: LOT-2026-042"'),
            );
            if (details.serial_tracking)
              tracking.push(
                field(
                  "wl-",
                  pre + "serial",
                  "Серийный номер *",
                  l.serial || "",
                ),
              );
            for (const [key, label] of [
              ["manufactured_on", "Дата производства"],
              ["expires_on", "Годен до (не включительно)"],
            ])
              tracking.push(
                field(
                  "wl-",
                  pre + key,
                  label + (details.shelf_life_days ? " *" : ""),
                  l[key] || "",
                  "date",
                ),
              );
            const required =
              details.batch_tracking ||
              details.serial_tracking ||
              details.shelf_life_days;
            fields += required
              ? tracking.join("")
              : `<details class="operation-extra" ${l.lot_number || l.manufactured_on || l.expires_on ? "open" : ""}><summary>Партия и даты</summary><div class="field-grid">${tracking.join("")}</div></details>`;
          }
        }
        if (d.kind === "inspection")
          fields += field(
            "wl-",
            pre + "condition",
            "Результат контроля *",
            l.condition,
            "select",
            Object.entries(stockStates),
          );
        return `<article class="wms-line"><div class="wms-line-heading"><div><h3>${n + 1}. ${esc(l._name || l.name)}</h3><p class="muted small">${esc(l._sku || l.sku)}${l.from_cell ? " · Из " + esc(l.from_cell) : ""}${l.lot_number ? " · Партия " + esc(l.lot_number) : ""}${l.serial ? " · SN " + esc(l.serial) : ""}${!incomingKind(d.kind) ? " · Остаток: " + (l.expected_quantity ?? l._stock?.quantity ?? "—") : ""}</p></div><button type="button" class="secondary" data-remove-line="${n}" aria-label="Убрать строку ${n + 1}">Убрать</button></div><input type="hidden" name="${pre}item_id" value="${l.item_id}"><input type="hidden" name="${pre}stock_id" value="${l.stock_id || 0}"><div class="field-grid">${fields}</div></article>`;
      })
      .join("") ||
    '<div class="empty">Добавьте товары через поиск выше. Для перемещения и отгрузки выбирайте конкретные партии в ячейках.</div>';
  setSelectValues($("wms-document-lines"));
  updateQuantityLimits();
  $("wms-line-count").textContent = `Строк: ${d.lines.length} / 100`;
  $("wms-lines").value = JSON.stringify(
    d.lines.map((l) => ({
      item_id: l.item_id,
      stock_id: l.stock_id,
      source_line_id: l.source_line_id,
    })),
  );
  lockDocumentHeader();
  if (d.kind === "return") loadReturnShipments();
}
let lookupSequence = 0;
async function loadReturnShipments() {
  const select = D("source_document_id");
  if (!select || wms.draft.kind !== "return") return;
  try {
    select.disabled = true;
    $("wd-source_document_id-hint").textContent = "Загружаем отправленные отгрузки…";
    const eligible = [];
    for (const status of ["shipped", "completed"]) {
      for (let page = 1; ; page++) {
        const data = await api("/wms/documents?" + new URLSearchParams({kind:"shipment",status,page,limit:200}));
        if (wms.draft.kind !== "return" || !select.isConnected) return;
        eligible.push(...data.documents.filter(d => ["shipped","completed"].includes(d.status) && (!wms.draft.to_warehouse_id || samePickupCity(P(d.partner_id),W(wms.draft.to_warehouse_id)))));
        if (!data.documents.length || page * 200 >= data.total) break;
      }
    }
    const unique = [...new Map(eligible.map(d => [d.id,d])).values()];
    select.innerHTML =
      '<option value="">Выберите отгрузку</option>' +
      unique
        .map(
          (d) =>
            `<option value="${d.id}">${esc(d.number)} · ${esc(P(d.partner_id)?.name || "ПВЗ")} · ${new Date(d.created_at).toLocaleDateString("ru-RU")}</option>`,
        )
        .join("");
    if (wms.draft.source_document_id)
      select.value = String(wms.draft.source_document_id);
    select.disabled = !unique.length || !!wms.draft.lines.length;
    select.options[0].textContent = unique.length ? "Выберите отгрузку" : "Нет отправленных отгрузок";
    $("wd-source_document_id-hint").textContent = unique.length
      ? "Выберите отправленную отгрузку. Уже возвращённые позиции повторно не принимаются."
      : "Отправленных отгрузок в ПВЗ нет. Сначала оформите и отправьте отгрузку; черновики здесь не показываются.";
    scheduleFormReadiness();
  } catch (e) {
    if (!select.isConnected) return;
    $("wd-source_document_id-hint").textContent = "Не удалось загрузить отгрузки: " + e.message;
  }
}
async function selectReturnShipment(id) {
  try {
    const { document: source } = await api("/wms/documents/" + id);
    if (wms.draft.kind !== "return") return;
    const lines = returnLines(source);
    if (!lines.length) {
      flash("Вся эта отгрузка уже возвращена.");
      return;
    }
    wms.draft.source_document_id = source.id;
    wms.draft.partner_id = source.partner_id;
    wms.draft.to_warehouse_id = source.from_warehouse_id;
    wms.draft.reference = source.number;
    wms.draft.lines = lines;
    documentHeader();
    renderDocumentLines();
  } catch (e) {
    formError($("wms-document-form"), e);
  }
}
async function lookupWMS() {
  const seq = ++lookupSequence,
    d = documentValues();
  const q = $("wms-lookup").value.trim();
  const fields = {};
  if (d.kind !== "return") {
    if (!incomingKind(d.kind) && !d.from_warehouse_id)
      fields.from_warehouse_id = "Выберите склад-отправитель.";
    if ((incomingKind(d.kind) || d.kind === "transfer") && !d.to_warehouse_id)
      fields.to_warehouse_id = "Выберите склад-получатель.";
    if (
      ["receipt", "shipment", "supplier_return"].includes(d.kind) &&
      !d.partner_id
    )
      fields.partner_id = "Выберите поставщика или ПВЗ.";
    if (
      d.kind === "transfer" &&
      d.from_warehouse_id &&
      d.from_warehouse_id === d.to_warehouse_id
    )
      fields.to_warehouse_id =
        "Для одного склада используйте внутреннее перемещение.";
  }
  if (Object.keys(fields).length) {
    formError($("wms-document-form"), {
      message: "Перед подбором товара заполните маршрут операции.",
      fields,
    });
    $("wms-lookup-results").textContent =
      "Сначала заполните отмеченные поля выше.";
    return;
  }
  clearErrors($("wms-document-form"));
  $("wms-lookup-results").textContent = "Ищем…";
  try {
    let rows;
    if (d.kind === "return") {
      const data = await api(
        "/wms/documents?" +
          new URLSearchParams({ kind: "shipment", q, limit: 200 }),
      );
      rows = data.documents.filter((x) =>
        ["shipped", "completed"].includes(x.status),
      );
    } else if (d.kind === "receipt") {
      const data = await api(
        "/items?" + new URLSearchParams({ q, status: "active", limit: 30 }),
      );
      rows = data.items;
    } else {
      if (!d.from_warehouse_id) {
        $("wms-lookup-results").textContent = "Выберите склад-отправитель.";
        return;
      }
      const data = await api(
        "/wms/stock?" +
          new URLSearchParams({
            warehouse_id: d.from_warehouse_id,
            q,
            cell_id: wms.lookupCell,
            available: d.kind === "count" ? "false" : "true",
            limit: 50,
          }),
      );
      rows = data.stock;
    }
    if (seq !== lookupSequence || !$("wms-document-dialog").open) return;
    wms.lookup = rows;
    $("wms-lookup-hint").textContent =
      (wms.lookupCell
        ? "Ячейка " + (C(wms.lookupCell)?.code || "") + ". "
        : "") +
      (d.kind === "return"
        ? "Выберите исходную отгрузку."
        : "Показаны первые " +
          rows.length +
          " совпадений. Уточните запрос, если нужной позиции нет.");
    $("wms-lookup-results").innerHTML =
      rows
        .map(
          (r, n) =>
            `<button type="button" class="wms-result" data-lookup-result="${n}"><span><strong>${esc(r.name || r.number)}</strong><small>${esc(d.kind === "return" ? P(r.partner_id)?.name || "ПВЗ" : r.sku)}${r.owner ? " · Владелец: " + esc(r.owner) : ""}${r.cell ? " · " + esc(r.cell) : ""}${r.lot_number ? " · " + esc(r.lot_number) : ""}${r.serial ? " · SN " + esc(r.serial) : ""}${r.expires_on ? " · годен до " + r.expires_on : ""}</small></span><span>${r.available != null ? `${r.available} свободно · ${esc(stockStates[r.condition])}` : d.kind === "return" ? esc(docStates[r.status]) : "Добавить"}</span></button>`,
        )
        .join("") ||
      '<p class="muted">Ничего не найдено. Проверьте запрос, склад и статус карточки товара.</p>';
  } catch (e) {
    $("wms-lookup-results").textContent = e.message;
  }
}
$("wms-lookup-button").addEventListener("click", lookupWMS);
$("wms-lookup").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    lookupWMS();
  }
});
$("wms-lookup-results").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-lookup-result]");
  if (!b) return;
  const r = wms.lookup[Number(b.dataset.lookupResult)];
  if (!r) return;
  syncDocumentLines();
  const d = documentValues();
  if (d.lines.length >= 100) {
    formError($("wms-document-form"), {
      message: "Не более 100 строк в документе.",
    });
    return;
  }
  try {
    if (d.kind === "return") {
      if (d.lines.length) {
        formError($("wms-document-form"), {
          message:
            "Сначала уберите строки текущей отгрузки, чтобы выбрать другую.",
        });
        return;
      }
      const { document: source } = await api("/wms/documents/" + r.id);
      d.source_document_id = source.id;
      d.partner_id = source.partner_id;
      d.to_warehouse_id = d.to_warehouse_id || source.from_warehouse_id;
      d.reference = source.number;
      d.lines = returnLines(source);
      documentHeader();
      if (!d.lines.length)
        formError($("wms-document-form"), {
          message: "Вся эта отгрузка уже возвращена.",
        });
    } else if (d.kind === "receipt") {
      if (!d.owner_id && r.details?.seller_id) {
        d.owner_id = r.details.seller_id;
        if (D("owner_id")) D("owner_id").value = String(d.owner_id);
      }
      wms.products.set(r.id, r);
      d.lines.push({
        item_id: r.id,
        quantity: 1,
        stock_id: 0,
        to_cell_id: d._destinationCell || 0,
        condition:
          Z(C(d._destinationCell)?.zone_id)?.purpose === "quarantine"
            ? "quarantine"
            : "good",
        lot_number: "",
        serial: "",
        manufactured_on: "",
        expires_on: "",
        _name: r.name,
        _sku: r.sku,
        _item: r,
      });
    } else {
      addStockLine(r, d.kind === "count" ? r.quantity : 1);
    }
    renderDocumentLines();
    const added = $("wms-document-lines").lastElementChild;
    if (added) {
      added.tabIndex = -1;
      focusWithin(added);
      revealWithin(
        added,
        document.querySelector("#wms-document-form .wms-document-body"),
        "start",
      );
    }
    flash("Товар добавлен: " + (d.lines.at(-1)?._name || "строка документа"));
  } catch (err) {
    formError($("wms-document-form"), err);
  }
});
function refreshDraftDestinations() {
  syncDocumentLines();
  updateQuantityLimits();
  for (const [index, line] of wms.draft.lines.entries()) {
    const select = $("wl-line_" + index + "_to_cell_id");
    if (select)
      select.innerHTML = opt(destinationOptions(wms.draft.to_warehouse_id, line), line.to_cell_id);
    if (select) select.value = String(line.to_cell_id || "");
    if (select && ![...select.options].some(o => Number(o.value) === line.to_cell_id && !o.disabled)) {
      line.to_cell_id = 0;
      select.value = "";
    }
  }
}
$("wms-document-lines").addEventListener("input", refreshDraftDestinations);
$("wms-document-lines").addEventListener("change", refreshDraftDestinations);
$("wms-document-lines").addEventListener("click", async (e) => {
  const remove = e.target.closest("[data-remove-line]"),
    choose = e.target.closest("[data-destination-map]");
  syncDocumentLines();
  if (remove) {
    wms.draft.lines.splice(Number(remove.dataset.removeLine), 1);
    renderDocumentLines();
  }
  if (choose)
    await openCellPicker("destination", Number(choose.dataset.destinationMap));
});
$("wms-source-map").addEventListener("click", () => openCellPicker("source"));
$("wms-document-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  if (form.dataset.busy === "true") return;
  clearErrors(form);
  syncDocumentLines();
  const d = documentValues();
  if (!d.lines.length) {
    formError(form, {
      message: "Добавьте хотя бы одну строку.",
      fields: { lines: "Найдите и добавьте товар." },
    });
    return;
  }
  if (invalid(form, validateDraft(d))) return;
  const clean = {
    ...Object.fromEntries(
      [
        "kind",
        "from_warehouse_id",
        "to_warehouse_id",
        "partner_id",
    "owner_id",
        "source_document_id",
        "reference",
        "reason",
        "version",
      ].map((k) => [k, d[k]]),
    ),
    lines: d.lines.map((l) =>
      Object.fromEntries(
        [
          "item_id",
          "stock_id",
          "source_line_id",
          "to_cell_id",
          "quantity",
          "lot_number",
          "serial",
          "manufactured_on",
          "expires_on",
          "condition",
        ].map((k) => [
          k,
          l[k] ??
            (["lot_number", "serial", "manufactured_on", "expires_on"].includes(
              k,
            )
              ? ""
              : 0),
        ]),
      ),
    ),
  };
  wmsBusy(form, true, "Сохраняем черновик…");
  try {
    const data = await api("/wms/documents" + (d.id ? "/" + d.id : ""), {
      method: d.id ? "PUT" : "POST",
      body: JSON.stringify(clean),
    });
    $("wms-document-dialog").close();
    flash("Черновик сохранён. Проверьте товары и выполните следующий шаг.");
    await loadWMS();
    renderWMSDocument(data.document);
  } catch (err) {
    formError(form, err);
    revealWithin(form.querySelector("[aria-invalid=true]"));
  } finally {
    wmsBusy(form, false);
  }
});
function cellChoiceReason(c, p = wms.picker) {
  const z = Z(c.zone_id);
  if (c.blocked || !z?.active || !W(z.warehouse_id)?.active)
    return "Недоступна";
  if (p?.mode === "source")
    return c.quantity -
      c.reserved -
      (wms.draft?.lines || [])
        .filter((l) => l._stock?.cell_id === c.id)
        .reduce((sum, l) => sum + l.quantity, 0) >
      0
      ? ""
      : "Весь свободный товар уже выбран или зарезервирован";
  if (
    p?.mode === "destination" &&
    wms.draft?.kind === "move" &&
    p.sourceCell === c.id
  )
    return "Это исходная ячейка";
  if (!p?.item) return "";
  const d = p.item.details || {},
    condition = p.condition || "good",
    environment = cellConditions(c);
  if (condition === "good" && z.purpose === "quarantine")
    return "Зона карантина";
  if (condition !== "good" && z.purpose !== "quarantine")
    return "Нужен карантин";
  if (d.storage_zone !== environment.climate) return "Другие условия хранения";
  if (z.categories?.length && !z.categories.includes(p.item.category))
    return "Другая категория";
  if (
    d.temperature_min != null &&
    (environment.temperature_min == null ||
      environment.temperature_max == null ||
      environment.temperature_min < d.temperature_min ||
      environment.temperature_max > d.temperature_max)
  )
    return "Температура не подходит";
  if (
    !d.package_length_mm ||
    !d.package_width_mm ||
    !d.package_height_mm ||
    !d.gross_weight_g
  )
    return "Заполните упаковку товара";
  if (
    d.package_height_mm > c.height_mm ||
    !(
      (d.package_length_mm <= c.length_mm &&
        d.package_width_mm <= c.width_mm) ||
      (d.package_length_mm <= c.width_mm && d.package_width_mm <= c.length_mm)
    )
  )
    return "Не помещается";
  const qty = p.sourceCell === c.id ? 0 : p.quantity || 1;
  const others =
    p.mode === "destination"
      ? (wms.draft?.lines || []).filter(
          (l, index) =>
            index !== p.index &&
            l.to_cell_id === c.id &&
            l._stock?.cell_id !== c.id,
        )
      : p.mode === "receive"
        ? (wms.document?.lines || []).filter((l,index) => index !== p.index && Number($("wa-cell-" + l.id)?.value) === c.id).map(l => ({quantity:Number($("wa-qty-" + l.id)?.value || 0),_item:wms.products.get(l.item_id)}))
        : [];
  const planned = others.reduce(
    (sum, l) => sum + Math.max(0, l.quantity || 0),
    0,
  );
  const plannedWeight = others.reduce(
    (sum, l) =>
      sum +
      Math.max(0, l.quantity || 0) * (l._item?.details?.gross_weight_g || 0),
    0,
  );
  const volume = (i) =>
    (i?.package_length_mm || 0) *
    (i?.package_width_mm || 0) *
    (i?.package_height_mm || 0);
  const plannedVolume = others.reduce(
    (sum, l) => sum + Math.max(0, l.quantity || 0) * volume(l._item?.details),
    0,
  );
  if (c.quantity + qty + planned > c.max_units) return "Лимит количества";
  if (c.used_weight_g + plannedWeight + qty * d.gross_weight_g > c.max_weight_g)
    return "Лимит веса";
  if (
    c.used_volume_mm3 +
      plannedVolume +
      qty * d.package_length_mm * d.package_width_mm * d.package_height_mm >
    c.length_mm * c.width_mm * c.height_mm
  )
    return "Нет объёма";
  if (
    !d.stackable &&
    qty >
      Math.max(
        Math.floor(c.length_mm / d.package_length_mm) *
          Math.floor(c.width_mm / d.package_width_mm),
        Math.floor(c.length_mm / d.package_width_mm) *
          Math.floor(c.width_mm / d.package_length_mm),
      )
  )
    return "Не помещается в один слой";
  return "";
}
async function openCellPicker(mode, index = 0) {
  try {
    wms.structure = await api("/wms/structure");
    let warehouse, item, quantity, condition, sourceCell;
    if (mode === "source") {
      documentValues();
      warehouse = wms.draft.from_warehouse_id;
    } else if (mode === "destination") {
      syncDocumentLines();
      documentValues();
      const l = wms.draft.lines[index];
      warehouse = wms.draft.to_warehouse_id;
      quantity = l.quantity;
      condition = l.condition;
      sourceCell = l._stock?.cell_id;
      item = wms.products.get(l.item_id);
      if (!item) {
        item = (await api("/items/" + l.item_id)).item;
        wms.products.set(l.item_id, item);
      }
    } else {
      const l = wms.document.lines[index];
      warehouse = wms.document.to_warehouse_id;
      quantity = Number($("wa-qty-" + l.id).value);
      condition = $("wa-condition-" + l.id).value;
      item = (await api("/items/" + l.item_id)).item;
    }
    if (!warehouse) {
      formError($("wms-document-form"), { message: "Сначала выберите склад." });
      return;
    }
    if (mode === "destination") {
      const line = wms.draft.lines[index],
        issue = quantityIssue(quantity, 1, lineQuantityLimit(wms.draft, line));
      if (issue) {
        formError($("wms-document-form"), {
          message: issue,
          fields: { ["line_" + index + "_quantity"]: issue },
        });
        return;
      }
    }
    if (mode !== "source" && (!Number.isInteger(quantity) || quantity < 1)) {
      formError(
        $(mode === "receive" ? "wms-action-form" : "wms-document-form"),
        {
          message: "Перед выбором ячейки укажите целое количество больше нуля.",
        },
      );
      return;
    }
    wms.picker = {
      mode,
      index,
      warehouse,
      item,
      quantity,
      condition,
      sourceCell,
    };
    $("wms-cell-title").textContent =
      (mode === "source" ? "Откуда взять товар" : "Куда разместить товар") +
      " · " +
      W(warehouse).name;
    $("wms-cell-hint").textContent =
      "Выберите отдел, ярус и ячейку. Проверьте адрес в панели и подтвердите выбор. Сервер повторно проверит условия хранения и вместимость.";
    $("wms-cell-content").innerHTML = cellMap(warehouse, true);
    $("wms-cell-dialog").showModal();
    $("wms-cell-content").scrollTop = 0;
  } catch (e) {
    flash(e.message);
  }
}
$("wms-cell-content").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-cell-pick]");
  if (!b || b.disabled) return;
  const id = Number(b.dataset.cellPick),
    p = wms.picker;
  if (!p || planCellReason(C(id), true)) return;
  $("wms-cell-dialog").close();
  if (p.mode === "source") {
    wms.lookupCell = id;
    await lookupWMS();
    $("wms-lookup-hint").textContent =
      "Выбрана ячейка " +
      C(id).code +
      ". Выберите ниже товар и партию для добавления в документ.";
    focusWithin($("wms-lookup-results").querySelector("button"));
    revealWithin(
      $("wms-lookup-results"),
      document.querySelector("#wms-document-form .wms-document-body"),
      "start",
    );
  } else if (p.mode === "destination") {
    wms.draft.lines[p.index].to_cell_id = id;
    $("wl-line_" + p.index + "_to_cell_id").value = String(id);
    $("wl-line_" + p.index + "_to_cell_id").dispatchEvent(new Event("change",{bubbles:true}));
  } else {
    $("wa-cell-" + wms.document.lines[p.index].id).value = String(id);
    $("wa-cell-" + wms.document.lines[p.index].id).dispatchEvent(new Event("change",{bubbles:true}));
  }
});
function cellActions(c) {
  return `<div class="wms-cell-actions">${stateBadge(c.blocked ? "damaged" : "good", { damaged: "Заблокирована", good: "Доступна" })}${isAdmin() ? `<button type="button" class="secondary" data-config="cells" data-id="${c.id}">Настроить ячейку</button>` : ""}${canWork() && !c.blocked ? `<button type="button" class="primary" data-receipt-cell="${c.id}">Приёмка сюда</button>` : ""}</div>`;
}
async function inspectCell(id) {
  const c = C(id),
    z = Z(c.zone_id);
  wms.picker = null;
  $("wms-cell-title").textContent = "Ячейка " + c.code;
  $("wms-cell-hint").textContent =
    `${W(z.warehouse_id).name} / ${z.name} · Стеллаж ${c.rack}, ярус ${c.tier}, позиция ${c.position} · ${c.length_mm} × ${c.width_mm} × ${c.height_mm} мм · До ${c.max_weight_g / 1000} кг`;
  $("wms-cell-content").textContent = "Загружаем остатки…";
  $("wms-cell-dialog").showModal();
  $("wms-cell-content").scrollTop = 0;
  try {
    const data = await api(
      "/wms/stock?" + new URLSearchParams({ cell_id: id, limit: 200 }),
    );
    $("wms-cell-content").innerHTML =
      `<div class="wms-cell-actions">${stateBadge(c.blocked ? "damaged" : "good", { damaged: "Заблокирована", good: "Доступна" })}${isAdmin() ? `<button class="secondary" data-config="cells" data-id="${id}">Настроить ячейку</button>` : ""}${canWork() && !c.blocked ? `<button class="primary" id="wms-receipt-here">Приёмка сюда</button>` : ""}</div><p class="muted small">${data.total} позиций · ${c.quantity} единиц · ${c.reserved} в резерве</p>${stockTable(data.stock)}`;
    $("wms-receipt-here")?.addEventListener("click", () => {
      openWMSDocument({
        kind: "receipt",
        to_warehouse_id: z.warehouse_id,
        _destinationCell: id,
      });
    });
  } catch (e) {
    $("wms-cell-content").textContent = e.message;
  }
}
async function stockHistory(id) {
  $("wms-history-content").textContent = "Загружаем…";
  $("wms-history-dialog").showModal();
  try {
    const data = await api("/wms/stock/" + id + "/history");
    $("wms-history-content").innerHTML =
      `<div class="table-scroll"><table><thead><tr><th>Операция</th><th>Изменение</th><th>После</th><th>Сотрудник / дата</th></tr></thead><tbody>${data.movements.map((m) => `<tr><td>${m.document_id ? `<button class="wms-text-button" data-document="${m.document_id}">${esc(m.number)}</button>` : esc(m.number)}</td><td>${m.delta > 0 ? "+" : ""}${m.delta}</td><td>${m.balance}</td><td>${esc(m.actor)}<small>${new Date(m.created_at).toLocaleString("ru-RU")}</small></td></tr>`).join("") || '<tr><td colspan="4">Движений нет.</td></tr>'}</tbody></table></div>`;
  } catch (e) {
    $("wms-history-content").textContent = e.message;
  }
}
$("wms-history-content").addEventListener("click", (e) => {
  if (e.target.closest("[data-document]")) {
    wmsClick(e);
  }
});
async function showWMSDocument(id) {
  try {
    if (!wms.structure) wms.structure = await api("/wms/structure");
    const data = await api("/wms/documents/" + id);
    renderWMSDocument(data.document);
  } catch (e) {
    flash(e.message);
  }
}
function renderWMSDocument(d) {
  wms.document = d;
  $("wms-view-title").textContent = d.number + " · " + operationNames[d.kind];
  $("wms-view-error").textContent = "";
  const route = operationRoute(d);
  $("wms-view-content").innerHTML =
    `<div class="wms-doc-summary">${stateBadge(d.status, docStates)}<strong>${esc(route[0])} → ${esc(route[1])}</strong><span>${esc(d.created_by)} · ${new Date(d.created_at).toLocaleString("ru-RU")}</span></div>${d.assigned_to ? `<p class="plan-task-note">Исполнитель: <strong>${esc(d.assigned_to)}</strong>${d.status === "assigned" ? " · Товар зарезервирован в исходной ячейке. Завершите задачу после фактического перемещения." : ""}</p>` : ""}<p>${d.kind === "receipt" ? "Продавец / владелец: " + esc(P(d.owner_id)?.name || "Не указан") + " · " : ""}${esc(d.reference || "Основание не указано")}</p>${d.reason ? `<p class="wms-reason">${esc(d.reason)}</p>` : ""}<details class="operation-help"><summary>Порядок выполнения</summary><p>${esc(kindHelp[d.kind])}</p></details><div class="table-scroll"><table><thead><tr><th>Товар / партия</th><th>Откуда → куда</th><th>Количество</th><th>Состояние</th><th>Учёт исполнения</th></tr></thead><tbody>${d.lines.map((l) => `<tr><td><strong>${esc(l.name)}</strong><small>${esc(l.sku)} · ${esc(l.lot_number || "Без партии")}${l.serial ? " · SN " + esc(l.serial) : ""}${l.expires_on ? " · до " + esc(l.expires_on) : ""}</small></td><td>${esc(l.from_cell || "Внешний источник")} → ${esc(l.to_cell || (["count", "writeoff"].includes(d.kind) ? "—" : P(d.partner_id)?.name || "Уточняется при приёмке"))}</td><td><strong>${l.quantity}</strong>${d.kind === "count" ? `<small>По учёту: ${l.expected_quantity}<br>Разница: ${l.quantity - l.expected_quantity > 0 ? "+" : ""}${l.quantity - l.expected_quantity}</small>` : ""}</td><td>${stateBadge(l.condition, stockStates)}</td><td>${d.kind === "transfer" ? `Принято: ${l.received_quantity}<br>Недостача: ${l.lost_quantity}<br>Осталось: ${["shipped", "partial"].includes(d.status) ? l.quantity - l.received_quantity - l.lost_quantity : 0}` : d.kind === "shipment" ? `Возвращено: ${l.returned_quantity}` : "—"}</td></tr>`).join("")}</tbody></table></div><details class="wms-timeline"><summary>История операции</summary>${d.events.map((e) => `<article><span>${new Date(e.created_at).toLocaleString("ru-RU")}</span><strong>${esc({ created: "Создан черновик", edited: "Изменён черновик", reserve: "Товар зарезервирован", unreserve: "Резерв снят", ship: "Товар отправлен", post: "Операция выполнена", receive: "Выполнена приёмка", deliver: "Получение подтверждено", cancel: "Операция отменена", assign: "Задача назначена, товар зарезервирован", complete: "Перемещение выполнено", reject: "Задача отклонена, резерв снят" }[e.action] || e.action)}</strong><p>${esc(e.actor)}${e.detail?.assigned_to ? " → " + esc(e.detail.assigned_to) : ""}${e.detail?.reason ? " · " + esc(e.detail.reason) : ""}${e.detail?.receipts?.length ? "<br>" + e.detail.receipts.map((r) => `Строка ${d.lines.findIndex((l) => l.id === r.line_id) + 1}: принято ${r.quantity}, недостача ${r.missing || 0}${r.cell_id ? " → " + esc(C(r.cell_id)?.code || "ячейка") : ""}`).join("; ") : ""}</p></article>`).join("")}</details>`;
  let buttons = [];
  if (canWork()) {
    if (
      d.status === "assigned" &&
      (isAdmin() || d.assigned_to === state.user.username)
    )
      buttons.push(actionButton("complete"), actionButton("reject", true));
    if (d.status === "draft" && d.kind === "move")
      buttons.push(actionButton("assign"));
    if (d.status === "draft") {
      buttons.push(
        '<button class="secondary" data-edit-document>Редактировать</button>',
      );
      if (outboundKind(d.kind)) buttons.push(actionButton("reserve"));
      else if (!["count", "writeoff"].includes(d.kind) || isAdmin())
        buttons.push(actionButton("post", d.kind === "move"));
      buttons.push(actionButton("cancel", true));
    }
    if (d.status === "reserved")
      buttons.push(
        actionButton("ship"),
        actionButton("unreserve", true),
        actionButton("cancel", true),
      );
    if (["shipped", "partial"].includes(d.status) && d.kind === "transfer")
      buttons.push(actionButton("receive"));
    if (
      d.status === "shipped" &&
      ["shipment", "supplier_return"].includes(d.kind)
    )
      buttons.push(actionButton("deliver"));
    if (
      ["shipped", "completed"].includes(d.status) &&
      d.kind === "shipment" &&
      d.lines.some((l) => l.returned_quantity < l.quantity)
    )
      buttons.push(
        '<button class="secondary" data-return-document>Оформить возврат</button>',
      );
  }
  if (
    ["count", "writeoff"].includes(d.kind) &&
    d.status === "draft" &&
    !isAdmin()
  )
    buttons.push(
      '<span class="muted small">Проведение доступно администратору</span>',
    );
  $("wms-view-actions").innerHTML =
    buttons.join("") +
    '<button class="secondary" data-view-refresh>Обновить</button><button class="secondary" data-view-close>Закрыть</button>';
  if (!$("wms-document-view").open) {
    $("wms-document-view").showModal();
    $("wms-view-content").scrollTop = 0;
  }
}
function actionButton(action, secondary = false) {
  return `<button class="${secondary ? "secondary" : "primary"}" data-wms-action="${action}">${action === "post" && wms.document?.kind === "move" ? "Переместить сейчас" : actionNames[action]}</button>`;
}
$("wms-view-actions").addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.hasAttribute("data-view-refresh"))
    await showWMSDocument(wms.document.id);
  if (b.hasAttribute("data-view-close")) $("wms-document-view").close();
  if (b.hasAttribute("data-edit-document")) {
    openWMSDocument(wms.document);
  }
  if (b.hasAttribute("data-return-document")) {
    const d = wms.document;
    await openWMSDocument({
      kind: "return",
      to_warehouse_id: d.from_warehouse_id,
      partner_id: d.partner_id,
      source_document_id: d.id,
      reference: d.number,
      lines: returnLines(d),
    });
  }
  if (b.dataset.wmsAction) openWMSAction(b.dataset.wmsAction);
});
async function openWMSAction(action) {
  const d = wms.document;
  if (action === "receive") {
    wms.structure = await api("/wms/structure");
    await Promise.all([...new Set(d.lines.map(l => l.item_id))].map(async id => {
      wms.products.set(id, (await api("/items/" + id)).item);
    }));
  }
  wms.action = { name: action, key: crypto.randomUUID() };
  const actionLabel =
    action === "post" && d.kind === "move"
      ? "Переместить сейчас"
      : actionNames[action];
  $("wms-action-title").textContent = actionLabel + " · " + d.number;
  $("wms-action-confirm").textContent = actionLabel;
  const texts = {
    reserve:
      "Количество будет закреплено за этим документом и станет недоступно другим отгрузкам.",
    unreserve: "Резерв будет снят, документ вернётся в черновик.",
    ship:
      d.kind === "transfer"
        ? "Товар покинет ячейки отправителя и перейдёт в межскладской транзит. Получатель должен отдельно оформить фактическую приёмку."
        : "Товар будет отгружен и исключён из остатка складов. После доставки подтвердите получение.",
    post:
      d.kind === "count"
        ? "Остатки будут скорректированы по фактическому пересчёту. Изменения попадут в журнал движений."
        : d.kind === "writeoff"
          ? "Указанное количество будет списано. Проведённый документ останется в истории."
          : "Остатки будут изменены согласно выбранным товарам. Все проверки выполняются перед проведением.",
    deliver: "Подтвердите, что получатель фактически принял всю отправку.",
    cancel:
      "Документ будет отменён. Резерв, если есть, освободится; история сохранится.",
  };
  if (action === "assign") {
    $("wms-action-content").innerHTML =
      '<p>Товар будет зарезервирован до выполнения задачи. Остатки изменятся после подтверждения исполнителем. Вместимость назначения повторно проверяется при завершении.</p><p role="status">Загружаем сотрудников…</p>';
    const actionKey = wms.action.key;
    $("wms-action-confirm").disabled = true;
    openDialog("wms-action-dialog");
    try {
      const result = await api("/wms/workers");
      if (wms.action.key !== actionKey || !$("wms-action-dialog").open) return;
      $("wms-action-content").innerHTML =
        "<p>Выберите исполнителя. Товар останется в исходной ячейке в резерве до завершения задачи. Вместимость назначения повторно проверяется при завершении.</p>" +
        field(
          "wa-",
          "assigned_to",
          "Исполнитель *",
          state.user.username,
          "select",
          result.workers.map((u) => [u.username, u.name + " · " + u.username]),
        );
      setSelectValues($("wms-action-content"));
      openDialog("wms-action-dialog");
    } catch (e) {
      formError($("wms-action-form"), e);
    } finally {
      $("wms-action-confirm").disabled = false;
    }
    return;
  } else if (action === "reject") {
    $("wms-action-content").innerHTML =
      "<p>Резерв будет снят. Товар останется в исходной ячейке, причина сохранится в истории.</p>" +
      field("wa-", "reason", "Причина отклонения *", "", "textarea");
  } else if (action === "complete") {
    $("wms-action-content").innerHTML =
      "<p>Подтвердите фактическое перемещение товара по указанному маршруту. Остаток будет перенесён из исходной ячейки в назначенную.</p>" +
      d.lines
        .map(
          (l) =>
            `<p><strong>${esc(l.name)}</strong> · ${l.quantity} ед.<br>${esc(l.from_cell)} → ${esc(l.to_cell)}</p>`,
        )
        .join("");
  } else if (action === "receive") {
    $("wms-action-content").innerHTML =
      '<p class="muted">Укажите фактически полученное количество. Ноль оставляет строку в пути. Повреждённый товар направьте в карантин.</p>' +
      d.lines
        .filter((l) => l.quantity > l.received_quantity + l.lost_quantity)
        .map(
          (l) =>
            `<article class="wms-line"><h3>${esc(l.name)} · осталось ${l.quantity - l.received_quantity - l.lost_quantity}</h3><div class="field-grid">${field("wa-", "qty-" + l.id, "Принято", 0, "number")}${destinationField("wa-", "cell-" + l.id, "Ячейка назначения", l.to_cell_id, receiveDestinationOptions(l), `data-receive-map="${d.lines.findIndex((x) => x.id === l.id)}"`)}${field("wa-", "condition-" + l.id, "Состояние", l.condition, "select", Object.entries(stockStates))}${isAdmin() ? field("wa-", "missing-" + l.id, "Недостача в пути", 0, "number", [], "Закрывает недостачу и уменьшает общий остаток; обязательна причина ниже.") : ""}</div></article>`,
        )
        .join("") +
      field(
        "wa-",
        "reason",
        "Комментарий к приёмке / причина недостачи",
        "",
        "textarea",
      );
  } else {
    $("wms-action-content").innerHTML =
      `<p>${esc(texts[action])}</p><p><strong>${d.lines.length} строк · ${d.lines.reduce((n, l) => n + l.quantity, 0)} ед.</strong></p>${d.reason ? `<p class="wms-reason">${esc(d.reason)}</p>` : ""}`;
  }
  setSelectValues($("wms-action-content"));
  if (action === "receive")
    for (const line of d.lines) {
      for (const name of ["qty", "missing"]) {
        const input = $("wa-" + name + "-" + line.id);
        if (input) {
          input.min = "0";
          input.max = String(
            line.quantity - line.received_quantity - line.lost_quantity,
          );
          input.step = "1";
        }
      }
    }
  openDialog("wms-action-dialog");
  $("wms-action-dialog").scrollTop = 0;
}
function receiveDestinationOptions(line) {
 const item = wms.products.get(line.item_id);
 const quantity = Number($("wa-qty-" + line.id)?.value || 1);
 const condition = $("wa-condition-" + line.id)?.value || line.condition;
 return wms.structure.cells.filter(c => Z(c.zone_id)?.warehouse_id === wms.document.to_warehouse_id && !cellChoiceReason(c, {mode:"receive", item, quantity, condition, index:wms.document.lines.indexOf(line)})).map(c => [c.id,Z(c.zone_id).name + " / " + c.code]);
}
function refreshReceiveDestinations() {
 if (wms.action?.name !== "receive") return;
 for (const line of wms.document.lines) {
  const select = $("wa-cell-" + line.id);
  if (!select) continue;
  const value = select.value;
  select.innerHTML = opt(receiveDestinationOptions(line), value);
  select.value = [...select.options].some(o => o.value === value) ? value : "";
 }
}
$("wms-action-content").addEventListener("input",refreshReceiveDestinations);
$("wms-action-content").addEventListener("change",refreshReceiveDestinations);
$("wms-action-content").addEventListener("click", (e) => {
  const b = e.target.closest("[data-receive-map]");
  if (b) openCellPicker("receive", Number(b.dataset.receiveMap));
});
$("wms-action-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  if (form.dataset.busy === "true") return;
  const a = { version: wms.document.version, request_key: wms.action.key };
  if (wms.action.name === "assign")
    a.assigned_to = $("wa-assigned_to")?.value || "";
  if (wms.action.name === "reject") a.reason = $("wa-reason").value.trim();
  if (wms.action.name === "receive") {
    a.reason = $("wa-reason").value.trim();
    a.receipts = wms.document.lines
      .filter((l) => $("wa-qty-" + l.id))
      .map((l) => ({
        line_id: l.id,
        cell_id: Number($("wa-cell-" + l.id).value),
        quantity: Number($("wa-qty-" + l.id).value),
        missing: Number($("wa-missing-" + l.id)?.value || 0),
        condition: $("wa-condition-" + l.id).value,
      }))
      .filter((r) => r.quantity !== 0 || r.missing !== 0);
  }
  if (invalid(form, validateWMSAction(wms.action.name, wms.document, a)))
    return;
  wmsBusy(form, true, "Выполняем…");
  try {
    const data = await api(
      "/wms/documents/" + wms.document.id + "/" + wms.action.name,
      { method: "POST", body: JSON.stringify(a) },
    );
    $("wms-action-dialog").close();
    flash("Складская операция выполнена.");
    await loadWMS();
    renderWMSDocument(data.document);
  } catch (err) {
    formError(form, err);
  } finally {
    wmsBusy(form, false);
  }
});

$("wms-cell-content").addEventListener("click", async (e) => {
  const button = e.target.closest("[data-pick-stock]");
  if (!button || button.disabled) return;
  const quantity = selectedStockQuantity(button);
  if (quantity === null) return;
  const source = wms.stockChoices.get(Number(button.dataset.pickStock));
  if (!source) return;
  const draft = wms.draft;
  button.disabled = true;
  try {
    const result = await api(
      "/wms/stock?" + new URLSearchParams({ stock_id: source.id, limit: 1 }),
    );
    if (wms.draft !== draft || !$("wms-cell-dialog").open) return;
    const fresh = result.stock.find((s) => s.id === source.id);
    if (!fresh) throw new Error("Остаток изменился. Обновите ячейку.");
    syncDocumentLines();
    addStockLine(fresh, quantity);
    renderDocumentLines();
    button.closest("dialog")?.close();
    $("wms-cell-dialog").close();
    focusWithin(
      $("wms-document-lines").lastElementChild?.querySelector(
        "input[type=number]",
      ),
    );
  } catch (error) {
    const input = $(button.dataset.quantityInput);
    $(input.id + "-error").textContent = error.message;
    focusWithin(input);
  } finally {
    button.disabled = false;
  }
});
function samePickupCity(partner,warehouse) {
 const city = value => (value || "").trim().toLocaleLowerCase("ru");
 return !!city(partner?.city) && city(partner?.city) === city(warehouse?.city);
}
