"use strict";

// Readiness is advisory in the UI. Existing submit validators and transactional
// server checks remain authoritative, including when data changes concurrently.
function collectFormIssues(form) {
  const value = (id) => {
    const input = $(id);
    return input
      ? id.includes("password")
        ? input.value
        : input.value.trim()
      : "";
  };
  const required = (ids) =>
    Object.fromEntries(
      ids
        .filter((id) => !value(id))
        .map((id) => [
          id,
          "Заполните " +
            (document.querySelector(`label[for="${id}"]`)?.textContent ||
              "обязательное поле") +
            ".",
        ]),
    );
  let errors = {};
  switch (form.id) {
    case "login-form":
      return required(["login-username", "login-password"]);
    case "password-form":
      errors = required([
        "current-password",
        "new-password",
        "confirm-password",
      ]);
      if (passwordIssue(value("new-password")))
        errors.password = passwordIssue(value("new-password"));
      if (value("new-password") !== value("confirm-password"))
        errors.confirm = "Пароли должны совпадать.";
      if (value("current-password") === value("new-password"))
        errors.same = "Новый пароль должен отличаться от текущего.";
      return errors;
    case "user-form":
      errors = required(["user-name", "user-username", "user-role"]);
      if (
        !state.editingUser &&
        !/^[a-z0-9][a-z0-9._-]{2,49}$/.test(
          value("user-username").toLowerCase(),
        )
      )
        errors.username =
          "Логин: от 3 до 50 латинских букв, цифр, точек, дефисов или подчёркиваний.";
      if (
        (!state.editingUser || value("user-password")) &&
        passwordIssue(value("user-password"))
      )
        errors.password = passwordIssue(value("user-password"));
      return errors;
    case "item-form": {
      errors = required(["product-name", "product-category", "product-status"]);
      if (value("product-name").length < 2)
        errors.name = "Название: не менее двух символов.";
      if (!productHasChanges()) errors.unchanged = "Нет изменений для сохранения.";
      if ($("product-seller-search").value.trim() && !Number($("product-seller_id").value)) errors.seller_id = "Выберите продавца из результатов поиска.";
      if (catalog.reading) errors.images = "Дождитесь загрузки фотографий.";
      if (value("product-status") === "active") {
        Object.assign(
          errors,
          required(["product-description", "product-brand"]),
        );
        for (const key of [
          "price",
          "package_length_mm",
          "package_width_mm",
          "package_height_mm",
          "gross_weight_g",
        ])
          if (Number(value("product-" + key)) <= 0)
            errors[key] =
              "Укажите положительное значение: " +
              document.querySelector(`label[for="product-${key}"]`)
                ?.textContent;
        if (!catalog.images.length)
          errors.images = "Добавьте фотографию для активной карточки.";
        for (const attribute of catalog.categories.find(
          (c) => c.id === value("product-category"),
        )?.attributes || []) {
          const input = form.elements.namedItem("attr_" + attribute.key);
          if (attribute.required && !input?.value.trim())
            errors[attribute.key] =
              "Заполните характеристику «" + attribute.label + "».";
        }
        if (
          value("product-category") === "food" &&
          (!Number(value("product-shelf_life_days")) ||
            !$("product-batch_tracking").checked)
        )
          errors.food =
            "Для продуктов укажите срок годности и включите учёт партий.";
        if (
          value("product-category") === "chemicals" &&
          value("product-storage_zone") !== "chemicals"
        )
          errors.zone = "Для бытовой химии нужна отдельная зона.";
        if (
          ["chilled", "frozen"].includes(value("product-storage_zone")) &&
          !value("product-temperature_min")
        )
          errors.temperature = "Укажите рабочие температуры.";
      }
      if (
        (value("product-temperature_min") === "") !==
        (value("product-temperature_max") === "")
      )
        errors.temperature = "Укажите обе границы температуры.";
      if (
        value("product-temperature_min") &&
        Number(value("product-temperature_min")) >
          Number(value("product-temperature_max"))
      )
        errors.temperature =
          "Минимальная температура не должна превышать максимальную.";
      if (
        value("product-storage_zone") === "frozen" &&
        Number(value("product-temperature_max")) > 0
      )
        errors.temperature = "Температура морозильника не выше нуля.";
      if (
        Number(value("product-gross_weight_g")) > 0 &&
        Number(value("product-gross_weight_g")) <
          Number(value("product-weight_g"))
      )
        errors.weight = "Вес брутто не может быть меньше веса нетто.";
      if (
        value("product-status") === "archived" &&
        state.editingItem?.quantity > 0
      )
        errors.status = "Нельзя архивировать товар с остатком.";
      break;
    }
    case "wms-document-form":
      if (!wms.draft || !D("kind")) return { route: "Выберите операцию." };
      syncDocumentLines();
      return validateDraft(documentValues());
    case "wms-config-form": {
      if (!wms.config) return { configuration: "Выберите объект настройки." };
      const data = {};
      for (const input of form.querySelectorAll("input,select,textarea")) {
        if (!input.name || input.name === "categories") continue;
        data[input.name] =
          input.type === "checkbox"
            ? input.checked
            : input.type === "number" || input.name.endsWith("_id")
              ? input.value === ""
                ? null
                : Number(input.value)
              : input.value.trim();
      }
      return validateConfiguration(wms.config.entity, data);
    }
    case "wms-action-form": {
      if (!wms.action || !wms.document) return { action: "Выберите действие." };
      const payload = {
        assigned_to: value("wa-assigned_to"),
        reason: value("wa-reason"),
      };
      if (wms.action.name === "receive")
        payload.receipts = wms.document.lines
          .filter((l) => $("wa-qty-" + l.id))
          .map((l) => ({
            line_id: l.id,
            quantity: Number(value("wa-qty-" + l.id)),
            missing: Number(value("wa-missing-" + l.id)),
            cell_id: Number(value("wa-cell-" + l.id)),
            condition: value("wa-condition-" + l.id),
          }))
          .filter((l) => l.quantity || l.missing);
      return validateWMSAction(wms.action.name, wms.document, payload);
    }
    case "log-filters":
      if (
        value("log-from") &&
        value("log-to") &&
        value("log-from") > value("log-to")
      )
        errors.dates = "Дата начала должна быть не позже даты окончания.";
      break;
  }
  for (const input of form.querySelectorAll("input,select,textarea")) {
    if (input.disabled || input.readOnly || input.type === "hidden") continue;
    if (input.id === "product-seller-search" && errors.seller_id) continue;
    if (!input.checkValidity())
      errors[input.name || input.id] =
        "Проверьте поле «" +
        (document.querySelector(`label[for="${input.id}"]`)?.textContent ||
          input.name ||
          "значение") +
        "».";
  }
  return errors;
}
function formIssues(form) {
 const issues = collectFormIssues(form);
 for (const input of form.querySelectorAll(".reference-lookup > input")) {
  if (!input.disabled && !input.checkValidity()) issues[input.id] = input.validationMessage;
 }
 return issues;
}
// Field feedback is revealed after leaving a control; readiness still prevents
// submitting incomplete forms before every field has been visited.
function fieldIssue(form, input, issues) {
 const aliases = {
  "product-seller-search": ["seller_id"],
  "product-temperature_min": ["temperature", "temperature_min"],
  "product-temperature_max": ["temperature", "temperature_max"],
  "product-gross_weight_g": ["weight", "gross_weight_g"],
  "product-storage_zone": ["zone", "storage_zone"],
  "product-shelf_life_days": ["food", "shelf_life_days"],
  "product-batch_tracking": ["food", "batch_tracking"],
  "product-files": ["images"],
  "new-password": ["password", "same"],
  "confirm-password": ["confirm"],
 };
 const keys = [input.id, input.name, input.dataset.selectId, input.dataset.selectName, ...(aliases[input.id] || [])];
 const key = keys.find(key => issues[key]);
 return key ? issues[key] : (!input.checkValidity() ? input.validationMessage || "Проверьте значение поля." : "");
}
function updateFieldFeedback(form, issues) {
 for (const input of form.querySelectorAll("input,select,textarea")) {
  if (!input.dataset.validationTouched || input.type === "hidden") continue;
  let message = fieldIssue(form,input,issues);
  if (input.disabled) message = "";
  const id = input.id + "-error";
  let target = document.getElementById(id);
  if (!target && message) {
   target = document.createElement("small");
   target.id = id;
   target.className = "field-error";
   target.setAttribute("aria-live","polite");
   input.insertAdjacentElement("afterend",target);
   input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"),id].filter(Boolean).join(" "));
  }
  if (target && target.textContent !== message) target.textContent = message;
  if (message) input.setAttribute("aria-invalid","true");
  else input.removeAttribute("aria-invalid");
 }
}
function updateFormReadiness(form) {
  if (
    form.dataset.busy === "true" ||
    (form.closest("dialog") && !form.closest("dialog").open)
  )
    return;
  const buttons = [...form.querySelectorAll("button[type=submit]")];
  if (!buttons.length) return;
  const issues = formIssues(form),
    messages = [...new Set([...form.querySelectorAll("[data-validation-touched]")].filter(input => !input.disabled).map(input => fieldIssue(form, input, issues)).filter(Boolean))];
  updateFieldFeedback(form, issues);
  const blocked = Object.keys(issues).length > 0;
  for (const button of buttons) {
    if (button.disabled !== blocked)
      button.disabled = blocked;
  }
  let hint = form.querySelector(".form-readiness");
  if (!hint) {
    hint = document.createElement("p");
    hint.className = "form-readiness";
    hint.id = form.id + "-readiness";
    hint.setAttribute("aria-live", "polite");
    const actions = buttons[0].closest(".dialog-actions");
    if (actions) {
      actions.classList.add("stable-form-actions");
      const messages = document.createElement("div");
      messages.className = "action-messages";
      for (const child of [...actions.children]) {
        if (child.tagName === "SPAN") messages.append(child);
      }
      messages.append(hint);
      actions.prepend(messages);
    } else {
      buttons[0].parentElement.insertBefore(hint, buttons[0]);
    }
    for (const button of buttons)
      button.setAttribute("aria-describedby", hint.id);
  }
  const message = messages.length && buttons[0].closest(".dialog-actions")
    ? messages.slice(0, 2).join(" ") +
      (messages.length > 2 ? ` Ещё полей: ${messages.length - 2}.` : "")
    : "";
  if (hint.textContent !== message) hint.textContent = message;
  hint.hidden = !message;
}
let readinessQueued = false;
function scheduleFormReadiness() {
  if (readinessQueued) return;
  readinessQueued = true;
  queueMicrotask(() => {
    readinessQueued = false;
    document.querySelectorAll("form").forEach(updateFormReadiness);
  });
}
function markFieldChanged(event) {
 const input = event.target;
 if (input.matches?.("input,select,textarea")) input.dataset.validationChanged = "true";
 scheduleFormReadiness();
}
document.addEventListener("input", markFieldChanged);
document.addEventListener("change", markFieldChanged);
document.addEventListener("reset", event => {
 event.target.querySelectorAll("input,select,textarea").forEach(input => { delete input.dataset.validationTouched; delete input.dataset.validationChanged; });
 scheduleFormReadiness();
});
document.addEventListener("focusout", event => {
 const input = event.target;
 if (!input.matches?.("input,select,textarea") || !input.form || !input.dataset.validationChanged) return;
 // Choosing a seller is part of the same field interaction.
 queueMicrotask(() => {
  if (input.id === "product-seller-search" && input.closest(".seller-lookup").contains(document.activeElement)) return;
  input.dataset.validationTouched = "true";
  updateFormReadiness(input.form);
 });
});
new MutationObserver(scheduleFormReadiness).observe(document.body, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["open", "disabled"],
});
document.addEventListener(
  "submit",
  (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || form.dataset.busy === "true")
      return;
    const issues = formIssues(form);
    if (Object.keys(issues).length) {
      event.preventDefault();
      event.stopImmediatePropagation();
      updateFormReadiness(form);
      const error = form.querySelector(".form-error");
      if (error)
        formError(form, {
          message: "Заполните обязательные поля.",
          fields: issues,
        });
    }
  },
  true,
);
scheduleFormReadiness();
