"use strict";

// Shared by search, the map and the operation editor. The server rechecks stock
// inside its transaction; these rules prevent avoidable errors before submission.
function quantityIssue(value, min = 1, max = 1000000) {
  if (!Number.isSafeInteger(value) || value < min)
    return `Введите целое количество от ${min}.`;
  if (value > max)
    return max < min
      ? "Свободного остатка нет. Обновите данные или выберите другую партию."
      : `Можно указать не больше ${max} ед.`;
  return "";
}

function lineQuantityLimit(draft, line) {
  let max = 1000000;
  if (line._item?.details?.serial_tracking || line.serial) max = 1;
  if (draft.kind === "return" && line._returnLimit != null)
    max = Math.min(max, line._returnLimit);
  if (!incomingKind(draft.kind) && draft.kind !== "count" && line._stock) {
    const other = draft.lines
      .filter((l) => l !== line && l.stock_id === line.stock_id)
      .reduce(
        (sum, l) =>
          sum +
          (Number.isSafeInteger(l.quantity) && l.quantity > 0 ? l.quantity : 0),
        0,
      );
    max = Math.min(max, Math.max(0, line._stock.available - other));
  }
  return max;
}

function stockOperationIssue(stock, kind, partner = 0) {
  const cell = C(stock.cell_id),
    zone = cell && Z(cell.zone_id);
  if (
    cell?.blocked ||
    zone?.active === false ||
    W(stock.warehouse_id)?.active === false
  )
    return "Ячейка, зона или склад недоступны.";
  if (kind === "count" && stock.reserved > 0)
    return "Сначала завершите задачу или отгрузку, чтобы снять резерв.";
  if (kind !== "count" && stock.available < 1)
    return "Весь товар зарезервирован. Выберите другую партию.";
  if (kind === "shipment" && stock.condition !== "good")
    return "В ПВЗ можно отправить только годный товар.";
  if (
    kind === "supplier_return" &&
    stock.supplier_id &&
    stock.supplier_id !== partner
  )
    return "Партия поступила от другого поставщика.";
  if (
    ["shipment", "transfer", "move"].includes(kind) &&
    stock.condition === "good" &&
    stock.expires_on &&
    stock.expires_on <= new Date().toISOString().slice(0, 10)
  )
    return "Срок годности истёк. Оформите контроль качества, возврат поставщику или списание.";
  return "";
}

function validateDraft(draft) {
  const errors = {};
  if (draft.kind === "receipt" && !draft.owner_id) errors.owner_id = "Выберите продавца — владельца товара.";
  if (!draft.kind) errors.kind = "Выберите операцию.";
  if (!incomingKind(draft.kind) && !draft.from_warehouse_id)
    errors.from_warehouse_id = "Выберите склад.";
  if (
    (incomingKind(draft.kind) || draft.kind === "transfer") &&
    !draft.to_warehouse_id
  )
    errors.to_warehouse_id = "Выберите склад-получатель.";
  if (
    draft.kind === "transfer" &&
    draft.from_warehouse_id === draft.to_warehouse_id
  )
    errors.to_warehouse_id = "Выберите другой склад.";
  if (
    ["receipt", "return", "shipment", "supplier_return"].includes(draft.kind) &&
    !draft.partner_id
  )
    errors.partner_id = "Выберите поставщика или ПВЗ.";
  if (["shipment","return"].includes(draft.kind) && draft.partner_id && !samePickupCity(P(draft.partner_id),W(draft.kind === "return" ? draft.to_warehouse_id : draft.from_warehouse_id))) errors.partner_id = "Выберите ПВЗ в городе склада.";
  if (draft.kind === "return" && !draft.source_document_id)
    errors.source_document_id = "Выберите исходную отгрузку.";
  if (
    ["writeoff", "count", "inspection", "return", "supplier_return"].includes(
      draft.kind,
    ) &&
    draft.reason.length < 3
  )
    errors.reason = "Укажите причину: не менее трёх символов.";
  if (draft.reference.length > 200)
    errors.reference = "Основание: не более 200 символов.";
  if (!draft.lines.length || draft.lines.length > 100)
    errors.lines = "Добавьте от 1 до 100 товарных позиций.";
  for (const [index, line] of draft.lines.entries()) {
    const key = (name) => `line_${index}_${name}`;
    const issue = quantityIssue(
      line.quantity,
      draft.kind === "count" ? 0 : 1,
      lineQuantityLimit(draft, line),
    );
    if (issue) errors[key("quantity")] = issue;
    if (line._stock) {
      const reason = stockOperationIssue(
        line._stock,
        draft.kind,
        draft.partner_id,
      );
      if (reason) errors[key("quantity")] = reason;
    }
    if (
      ["receipt", "return", "move", "inspection"].includes(draft.kind) &&
      !line.to_cell_id
    )
      errors[key("to_cell_id")] = "Выберите ячейку назначения.";
    if (draft.kind === "move" && line.to_cell_id === line._stock?.cell_id)
      errors[key("to_cell_id")] = "Выберите другую ячейку.";
    if (line.to_cell_id && line._item && !errors[key("quantity")]) {
      const cell = C(line.to_cell_id);
      const reason = cell
        ? cellChoiceReason(cell, {
            mode: "destination",
            index,
            item: line._item,
            quantity: line.quantity,
            condition: line.condition,
            sourceCell: line._stock?.cell_id,
          })
        : "Ячейка больше не существует.";
      if (reason)
        errors[key("to_cell_id")] = reason + " Выберите подходящую ячейку.";
    }
    if (draft.kind === "inspection") {
      if (line.condition === line._stock?.condition)
        errors[key("condition")] = "Выберите новое состояние.";
      if (line._stock?.condition === "damaged" && line.condition === "good")
        errors[key("condition")] =
          "Сначала направьте брак на повторную проверку.";
    }
    if (draft.kind === "receipt") {
      const details = line._item?.details || {},
        today = new Date().toISOString().slice(0, 10);
      if (details.batch_tracking && !line.lot_number)
        errors[key("lot_number")] = "Укажите номер партии.";
      if (details.serial_tracking && !line.serial)
        errors[key("serial")] = "Укажите серийный номер.";
      if (details.shelf_life_days) {
        if (!line.manufactured_on)
          errors[key("manufactured_on")] = "Укажите дату производства.";
        if (!line.expires_on)
          errors[key("expires_on")] = "Укажите дату окончания годности.";
        if (line.manufactured_on && line.expires_on) {
          const end = new Date(line.manufactured_on + "T00:00:00Z");
          end.setUTCDate(end.getUTCDate() + details.shelf_life_days);
          if (line.expires_on > end.toISOString().slice(0, 10))
            errors[key("expires_on")] =
              "Срок превышает срок годности из карточки товара.";
        }
      }
      if (line.manufactured_on > today)
        errors[key("manufactured_on")] =
          "Дата производства не может быть в будущем.";
      if (
        line.condition === "good" &&
        line.expires_on &&
        line.expires_on <= today
      )
        errors[key("condition")] =
          "Просроченный товар принимается на проверку или как брак.";
    }
    if (
      line.manufactured_on &&
      line.expires_on &&
      line.expires_on <= line.manufactured_on
    )
      errors[key("expires_on")] =
        "Дата годности должна быть позже производства.";
  }
  return errors;
}

function stockLine(stock, quantity = 1, kind = wms.draft.kind) {
  const item = {
    id: stock.item_id,
    name: stock.name,
    sku: stock.sku,
    category: stock.category,
    details: stock.details,
  };
  wms.products.set(item.id, item);
  return {
    item_id: stock.item_id,
    stock_id: stock.id,
    quantity,
    to_cell_id: 0,
    condition:
      kind === "inspection"
        ? stock.condition === "quarantine"
          ? "good"
          : "quarantine"
        : stock.condition,
    lot_number: stock.lot_number,
    serial: stock.serial,
    manufactured_on: stock.manufactured_on,
    expires_on: stock.expires_on,
    expected_quantity: stock.quantity,
    from_cell: stock.cell,
    _stock: stock,
    _item: item,
    _name: stock.name,
    _sku: stock.sku,
  };
}

function addStockLine(stock, quantity) {
  const draft = wms.draft,
    reason = stockOperationIssue(stock, draft.kind, draft.partner_id);
  if (reason) throw new Error(reason);
  if (draft.lines.length >= 100)
    throw new Error("В одной операции может быть не больше 100 строк.");
  if (
    draft.lines.some((l) => l.stock_id === stock.id) &&
    draft.kind === "count"
  )
    throw new Error("Эта партия уже добавлена в пересчёт.");
  const line = stockLine(stock, quantity),
    issue = quantityIssue(
      quantity,
      draft.kind === "count" ? 0 : 1,
      lineQuantityLimit(draft, line),
    );
  if (issue) throw new Error(issue);
  draft.lines.push(line);
  return line;
}

function updateQuantityLimits() {
  const draft = wms.draft;
  if (!draft) return;
  for (const [index, line] of draft.lines.entries()) {
    const input = $(`wl-line_${index}_quantity`);
    if (!input) continue;
    const max = lineQuantityLimit(draft, line);
    input.min = draft.kind === "count" ? "0" : "1";
    input.max = String(max);
    input.step = "1";
    input.inputMode = "numeric";
    const hint = $(input.id + "-hint");
    hint.textContent =
      draft.kind === "count"
        ? `По учёту: ${line.expected_quantity ?? 0} ед. Ноль допустим.`
        : line._stock
          ? `Свободно: ${line._stock.available} ед. Для этой строки: до ${max}.`
          : draft.kind === "return"
            ? `Можно вернуть: до ${max} ед.`
            : max === 1
              ? "Серийный товар: одна единица."
              : "";
  }
}

function returnLines(source) {
  return source.lines
    .filter((l) => l.quantity > l.returned_quantity)
    .map((l) => ({
      ...l,
      id: 0,
      stock_id: 0,
      to_cell_id: 0,
      source_line_id: l.id,
      quantity: l.quantity - l.returned_quantity,
      _returnLimit: l.quantity - l.returned_quantity,
      condition: "quarantine",
      _name: l.name,
      _sku: l.sku,
    }));
}

function operationRoute(d) {
  const partner = P(d.partner_id)?.name || "—";
  if (incomingKind(d.kind)) return [partner, W(d.to_warehouse_id)?.name || "—"];
  if (["shipment", "supplier_return"].includes(d.kind))
    return [W(d.from_warehouse_id)?.name || "—", partner];
  return [
    W(d.from_warehouse_id)?.name || "—",
    W(d.to_warehouse_id)?.name || "—",
  ];
}

async function hydrateDraftLines() {
  const draft = wms.draft;
  let source;
  if (draft.kind === "return" && draft.source_document_id)
    source = (await api("/wms/documents/" + draft.source_document_id)).document;
  await Promise.all(
    draft.lines.map(async (line) => {
      if (line.stock_id && !line._stock) {
        const result = await api(
          "/wms/stock?" +
            new URLSearchParams({ stock_id: line.stock_id, limit: 1 }),
        );
        line._stock = result.stock.find((s) => s.id === line.stock_id);
        if (!line._stock)
          throw new Error(
            "Исходный остаток не найден. Выберите партию заново.",
          );
        line._item = {
          id: line.item_id,
          name: line.name,
          category: line._stock.category,
          details: line._stock.details,
        };
      }
      if (!line._item) line._item = (await api("/items/" + line.item_id)).item;
      wms.products.set(line.item_id, line._item);
      if (source) {
        const original = source.lines.find((l) => l.id === line.source_line_id);
        line._returnLimit = original
          ? original.quantity - original.returned_quantity
          : 0;
      }
    }),
  );
}

async function renderMoveTasks(seq) {
  const query = new URLSearchParams({
    kind: "move",
    tasks: "true",
    status: wms.taskStatus,
    warehouse_id: wms.warehouse,
    assigned_to: wms.taskScope === "mine" ? state.user.username : "",
    page: wms.taskPage,
    limit: WMS_PAGE_SIZE,
  });
  const data = await api("/wms/documents?" + query);
  if (seq !== wms.seq || !state.user) return;
  $("wms-content").innerHTML =
    `<section class="panel"><form id="wms-task-filter" class="wms-filter">
  <label>Исполнитель<select name="scope"><option value="all" ${wms.taskScope === "all" ? "selected" : ""}>Все сотрудники</option><option value="mine" ${wms.taskScope === "mine" ? "selected" : ""}>Назначенные мне</option></select></label>
  <label>Состояние<select name="status">${opt(
    [
      ["assigned", "В работе"],
      ["completed", "Выполнены"],
      ["rejected", "Отклонены"],
    ],
    wms.taskStatus,
    "Все состояния",
  )}</select></label>
  <button type="submit" class="primary">Показать</button><button type="reset" class="secondary">Сбросить</button></form>
  <p class="wms-table-caption">Задач: ${data.total}. Назначение резервирует товар. Завершение подтверждает фактическое перемещение.</p>
  <div class="table-scroll"><table><thead><tr><th>Задача</th><th>Склад</th><th>Исполнитель</th><th>Состояние</th><th>Создана</th></tr></thead><tbody>
  ${data.documents.map((d) => `<tr><td><button class="wms-text-button" data-document="${d.id}">${esc(d.number)}</button>${d.reason ? `<small>${esc(d.reason)}</small>` : ""}</td><td>${esc(W(d.from_warehouse_id)?.name || "—")}</td><td>${esc(d.assigned_to)}</td><td>${stateBadge(d.status, docStates)}</td><td>${date(d.created_at)}</td></tr>`).join("") || '<tr><td colspan="5" class="empty"><strong>Задач по этим условиям нет</strong>Выберите другого исполнителя или создайте перемещение и назначьте сотрудника.</td></tr>'}
  </tbody></table></div>${pagination("tasks", data.total, wms.taskPage)}</section>`;
}

function cellStockTable(rows, picker = false) {
  const source = picker && wms.picker?.mode === "source";
  const selectable = canWork() && (!picker || source);
  for (const stock of rows) wms.stockChoices.set(stock.id, stock);
  return `<div class="table-scroll"><table class="cell-stock-table"><thead><tr><th>Товар / партия</th><th>Состояние</th><th>Свободно / всего</th>${selectable ? "<th>Количество и действие</th>" : ""}</tr></thead><tbody>${rows
    .map((s) => {
      const issue = stockOperationIssue(
        s,
        source ? wms.draft.kind : "move",
        wms.draft?.partner_id,
      );
      const already = source
        ? wms.draft.lines
            .filter((l) => l.stock_id === s.id)
            .reduce((sum, l) => sum + l.quantity, 0)
        : 0;
      const max =
        source && wms.draft.kind === "count"
          ? 1000000
          : Math.max(0, s.available - already);
      const inputId = `cell-stock-${source ? "pick" : "move"}-${s.id}`;
      return `<tr><td><button type="button" class="wms-text-button" data-product="${s.item_id}">${esc(s.name)}</button><small>${esc(s.sku)} · ${esc(s.lot_number || "Без партии")}${s.serial ? " · SN " + esc(s.serial) : ""}</small><small>Владелец: ${esc(s.owner || "Не указан (старый остаток)")}</small>${s.expires_on ? `<small>Годен до ${date(s.expires_on)}</small>` : ""}<button type="button" class="wms-text-button small" data-stock-history="${s.id}">Движения</button></td><td>${stateBadge(s.condition, stockStates)}</td><td><strong>${s.available}</strong> / ${s.quantity} ${unitLabel(s)}${s.reserved ? `<small>Резерв: ${s.reserved}</small>` : ""}</td>${selectable ? `<td><div class="cell-stock-action"><label for="${inputId}" class="sr-only">Количество: ${esc(s.name)}, партия ${esc(s.lot_number || "без номера")}</label><input id="${inputId}" type="number" inputmode="numeric" min="${source && wms.draft.kind === "count" ? 0 : 1}" max="${max}" step="1" value="${source && wms.draft.kind === "count" ? s.quantity : 1}" aria-describedby="${inputId}-error" ${issue || max < 1 ? "disabled" : ""}><button type="button" class="secondary" ${source ? `data-pick-stock="${s.id}"` : `data-stock-move="${s.id}" data-stock-warehouse="${s.warehouse_id}" data-stock-cell="${s.cell_id}"`} data-quantity-input="${inputId}" ${issue || max < 1 ? "disabled" : ""}>${source ? "Добавить" : "Переместить"}</button></div><small id="${inputId}-error" class="field-error" role="status">${esc(issue || (max < 1 ? "Весь свободный остаток уже добавлен." : ""))}</small></td>` : ""}</tr>`;
    })
    .join("")}</tbody></table></div>`;
}

function selectedStockQuantity(button) {
  const input = $(button.dataset.quantityInput);
  if (!input) return 1;
  const quantity = Number(input.value),
    issue = quantityIssue(quantity, Number(input.min), Number(input.max));
  $(input.id + "-error").textContent = issue;
  if (issue) {
    input.setAttribute("aria-invalid", "true");
    focusWithin(input);
    return null;
  }
  input.removeAttribute("aria-invalid");
  return quantity;
}

function validateWMSAction(action, document, payload) {
  const errors = {};
  if (action === "assign" && !payload.assigned_to)
    errors.assigned_to = "Выберите исполнителя.";
  if (action === "reject" && payload.reason.length < 3)
    errors.reason = "Укажите причину: не менее трёх символов.";
  if (action === "receive") {
    if (!payload.receipts.length)
      errors[
        "qty-" +
          document.lines.find(
            (l) => l.quantity > l.received_quantity + l.lost_quantity,
          )?.id
      ] = "Укажите принятое количество хотя бы в одной строке.";
    for (const receipt of payload.receipts) {
      const line = document.lines.find((l) => l.id === receipt.line_id),
        remaining = line.quantity - line.received_quantity - line.lost_quantity;
      const qtyIssue = quantityIssue(receipt.quantity, 0, remaining),
        missingIssue = quantityIssue(receipt.missing, 0, remaining);
      if (qtyIssue) errors["qty-" + line.id] = qtyIssue;
      if (missingIssue) errors["missing-" + line.id] = missingIssue;
      if (
        !qtyIssue &&
        !missingIssue &&
        receipt.quantity + receipt.missing > remaining
      )
        errors["qty-" + line.id] =
          `Принятое количество и недостача вместе не должны превышать ${remaining} ед.`;
      if (receipt.quantity > 0 && !receipt.cell_id)
        errors["cell-" + line.id] = "Выберите ячейку для принятого товара.";
      if (
        receipt.quantity > 0 &&
        line.condition !== "good" &&
        receipt.condition === "good"
      )
        errors["condition-" + line.id] =
          "Для годного состояния сначала нужен отдельный контроль качества.";
      if (receipt.missing > 0 && payload.reason.length < 3)
        errors.reason = "Укажите причину недостачи: не менее трёх символов.";
    }
  }
  return errors;
}

function validateConfiguration(entity, data) {
  const errors = {};
  if ((entity === "warehouses" || entity === "partners" && data.kind === "pickup") && !data.city?.trim()) errors.city = "Укажите город.";
  if (entity === "partners" && !["supplier", "pickup", "seller"].includes(data.kind))
    errors.kind = "Выберите тип контрагента.";
  if (entity === "zones") {
    if (
      !["storage", "receiving", "shipping", "quarantine"].includes(data.purpose)
    )
      errors.purpose = "Выберите назначение зоны.";
    if (!["dry", "chilled", "frozen", "chemicals"].includes(data.climate))
      errors.climate = "Выберите условия хранения.";
  }
  if (!data.code || [...data.code].length > 32)
    errors.code = "Укажите код: от 1 до 32 символов.";
  if (
    entity !== "cells" &&
    (!data.name || [...data.name].length < 2 || [...data.name].length > 120)
  )
    errors.name = "Укажите название: от 2 до 120 символов.";
  if (entity === "cells") {
    if (!data.zone_id) errors.zone_id = "Выберите зону.";
    for (const key of [
      "rack",
      "tier",
      "position",
      "length_mm",
      "width_mm",
      "height_mm",
      "max_units",
      "max_weight_g",
    ]) {
      const issue = quantityIssue(
        data[key],
        1,
        key === "max_weight_g" ? 100000000000 : 100000,
      );
      if (issue)
        errors[key] =
          `Укажите целое число от 1 до ${key === "max_weight_g" ? "100 000 000 000" : "100 000"}.`;
    }
    if (
      !data.climate &&
      (data.temperature_min !== null || data.temperature_max !== null)
    )
      errors.climate =
        "Выберите условия ячейки для собственного диапазона температуры.";
  }
  if (entity === "zones" && !data.warehouse_id)
    errors.warehouse_id = "Выберите склад.";
  if (["zones", "cells"].includes(entity)) {
    if ((data.temperature_min === null) !== (data.temperature_max === null))
      errors.temperature_min = "Укажите обе границы температуры.";
    for (const key of ["temperature_min", "temperature_max"])
      if (
        data[key] !== null &&
        (!Number.isFinite(data[key]) || data[key] < -100 || data[key] > 100)
      )
        errors[key] = "Температура от −100 до +100 °C.";
    if (
      data.temperature_min !== null &&
      data.temperature_max !== null &&
      data.temperature_min > data.temperature_max
    )
      errors.temperature_max = "Максимум не может быть ниже минимума.";
    if (
      ["chilled", "frozen"].includes(data.climate) &&
      data.temperature_min === null
    )
      errors.temperature_min = "Укажите рабочий диапазон температуры.";
    if (data.climate === "frozen" && data.temperature_max > 0)
      errors.temperature_max = "Для морозильника максимум не выше 0 °C.";
  }
  return errors;
}
