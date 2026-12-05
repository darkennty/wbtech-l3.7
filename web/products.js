"use strict";
const catalog = {
  categories: [],
  sellers: [],
  page: 1,
  total: 0,
  limit: 12,
  request: 0,
  detail: null,
  images: [],
  attributes: {},
  category: "other",
  reading: false,
  openRequest: 0,
};
const productStatus = {
  draft: "Черновик",
  active: "Активна",
  archived: "Архив",
};
const productUnits = { piece: "шт.", pack: "упак.", set: "компл." };
const zones = {
  dry: "Сухой склад",
  chilled: "Холодильная зона",
  frozen: "Морозильная зона",
  chemicals: "Бытовая химия",
};
const commonProductKeys = [
  "name",
  "description",
  "category",
  "price",
  "quantity",
  "status",
  "barcode",
  "length_mm",
  "width_mm",
  "height_mm",
  "weight_g",
];
const detailKeys = [
  "seller_id",
  "brand",
  "manufacturer",
  "country",
  "vendor_code",
  "group_code",
  "unit",
  "package_length_mm",
  "package_width_mm",
  "package_height_mm",
  "gross_weight_g",
  "units_per_box",
  "storage_zone",
  "temperature_min",
  "temperature_max",
  "shelf_life_days",
  "batch_tracking",
  "serial_tracking",
  "fragile",
  "hazardous",
  "stackable",
  "storage_notes",
];
const numericKeys = new Set([
  "seller_id",
  "price",
  "quantity",
  "length_mm",
  "width_mm",
  "height_mm",
  "weight_g",
  "package_length_mm",
  "package_width_mm",
  "package_height_mm",
  "gross_weight_g",
  "units_per_box",
  "temperature_min",
  "temperature_max",
  "shelf_life_days",
]);
const booleanKeys = new Set([
  "batch_tracking",
  "serial_tracking",
  "fragile",
  "hazardous",
  "stackable",
]);
const productMoney = (v) =>
  Number(v).toLocaleString("ru-RU", { style: "currency", currency: "RUB" });
const categoryName = (id) =>
  catalog.categories.find((c) => c.id === id)?.name || id;
const productStamp = (i) =>
  `Артикул ${i.sku} · Обновлено ${new Date(i.updated_at).toLocaleString("ru-RU")}`;
function productEditSnapshot() {
  const fields = Object.fromEntries([...commonProductKeys, ...detailKeys].filter(k => k !== "quantity").map(k => {
    const el = $("product-" + k);
    return [k, booleanKeys.has(k) ? el.checked : numericKeys.has(k) ? (k.startsWith("temperature") && el.value === "" ? null : Number(el.value || 0)) : el.value.trim()];
  }));
  const attributes = Object.fromEntries([...$("product-attributes").querySelectorAll("[data-attribute]")].map(el => [el.dataset.attribute, el.value.trim()]).filter(([,v]) => v).sort(([a],[b]) => a.localeCompare(b)));
  return JSON.stringify({fields,attributes,images:catalog.images.map(im => im.id || im.data)});
}
function productHasChanges() {
 return !state.editingItem?.id || catalog.editorBaseline !== productEditSnapshot();
}
async function ensureCategories() {
  if (!catalog.sellers.length) {
    const data = await api("/wms/sellers");
    catalog.sellers = data.sellers;
  }

  if (catalog.categories.length) return;
  const data = await api("/product-categories");
  catalog.categories = data.categories;
  const options = catalog.categories
    .map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`)
    .join("");
  $("catalog-category").innerHTML =
    '<option value="">Все категории</option>' + options;
  $("product-category").innerHTML = options;
}
async function loadItems() {
  const request = ++catalog.request;
  if (!state.user) return;
  $("add-item").hidden = state.user.role === "viewer";
  $("inventory-description").textContent =
    "Номенклатура, варианты и требования к хранению. Каждый артикул — отдельная складская позиция.";
  $("items-error").hidden = true;
  $("items-body").setAttribute("aria-busy", "true");
  if (!$("items-body").children.length)
    $("items-body").innerHTML = '<div class="empty">Загружаем каталог…</div>';
  $("catalog-prev").disabled = true;
  $("catalog-next").disabled = true;
  try {
    await ensureCategories();
    const query = new URLSearchParams({
      q: $("catalog-query").value.trim(),
      category: $("catalog-category").value,
      status: $("catalog-status").value,
      sort: $("catalog-sort").value,
      page: catalog.page,
      limit: catalog.limit,
    });
    const data = await api("/items?" + query);
    if (request !== catalog.request || !state.user) return;
    if (!data.items.length && catalog.page > 1 && data.total > 0) {
      catalog.page = Math.max(1, Math.ceil(data.total / catalog.limit));
      return loadItems();
    }
    state.items = data.items;
    catalog.total = data.total;
    $("catalog-count").textContent = `Найдено товаров: ${data.total}`;
    $("items-body").innerHTML = data.items.length
      ? data.items
          .map(
            (i) =>
              `<article class="catalog-card"><button class="catalog-cover" data-product-view="${i.id}" aria-label="Открыть ${esc(i.name)}">${i.images?.length ? `<img loading="lazy" src="${esc(i.images[0].url)}" alt="${esc(i.name)}">` : '<span class="photo-empty">Нет фотографии</span>'}<span class="product-state state-${esc(i.status)}">${esc(productStatus[i.status])}</span></button><div class="catalog-card-body"><div class="catalog-meta">${esc(categoryName(i.category))}${i.details.brand ? " · " + esc(i.details.brand) : ""}</div><button class="product-name-link" data-product-view="${i.id}">${esc(i.name)}</button><span class="catalog-sku">${esc(i.sku)}</span><div class="catalog-attributes">${Object.entries(
                i.characteristics || {},
              )
                .filter(([, v]) => v)
                .slice(0, 2)
                .map(([, v]) => `<span>${esc(v)}</span>`)
                .join(
                  "",
                )}</div><div class="catalog-card-bottom"><strong class="catalog-stock">Остаток: ${i.quantity} ${esc(productUnits[i.details.unit] || "шт.")}</strong><span class="catalog-accounting-price">${productMoney(i.price)}</span></div><button class="secondary full" data-product-view="${i.id}">Открыть карточку</button></div></article>`,
          )
          .join("")
      : '<div class="catalog-empty"><span aria-hidden="true">▧</span><h2>Товары не найдены</h2><p>Измените условия поиска или создайте первую карточку.</p></div>';
    $("catalog-page").textContent =
      `Страница ${catalog.page} из ${Math.max(1, Math.ceil(data.total / catalog.limit))}`;
    $("catalog-prev").disabled = catalog.page <= 1;
    $("catalog-next").disabled = catalog.page * catalog.limit >= data.total;
  } catch (error) {
    if (request !== catalog.request) return;
    $("items-body").innerHTML = "";
    $("catalog-count").textContent = "";
    loadError("items-error", error, loadItems);
  } finally {
    if (request === catalog.request)
      $("items-body").removeAttribute("aria-busy");
  }
}
$("catalog-filters").addEventListener("submit", (e) => {
  e.preventDefault();
  catalog.page = 1;
  loadItems();
});
$("catalog-filters").addEventListener("reset", () => {
  catalog.page = 1;
  setTimeout(loadItems, 0);
});
for (const key of ["category", "status", "sort"])
  $("catalog-" + key).addEventListener("change", () => {
    catalog.page = 1;
    loadItems();
  });
$("catalog-prev").addEventListener("click", () => {
  catalog.page--;
  loadItems().then(() => window.scrollTo({ top: 0, behavior: "instant" }));
});
$("catalog-next").addEventListener("click", () => {
  catalog.page++;
  loadItems().then(() => window.scrollTo({ top: 0, behavior: "instant" }));
});
$("items-body").addEventListener("click", (e) => {
  const b = e.target.closest("[data-product-view]");
  if (b) showProduct(Number(b.dataset.productView));
});
function specList(pairs) {
  return (
    '<dl class="product-spec-table">' +
    pairs
      .filter(([, v]) => v !== "" && v !== null && v !== undefined)
      .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`)
      .join("") +
    "</dl>"
  );
}
const yes = (v) => (v ? "Да" : "Нет");
const dims = (l, w, h) =>
  l && w && h ? `${l} × ${w} × ${h} мм` : "Не указаны";
async function showProduct(id) {
  const seq = ++catalog.openRequest;
  try {
    await ensureCategories();
    const data = await api("/items/" + id);
    if (seq !== catalog.openRequest || !state.user) return;
    if (data.item.details.seller_id) {
      const sellers = await api("/wms/sellers?id=" + data.item.details.seller_id);
      for (const seller of sellers.sellers) cacheSeller(seller);
      if (seq !== catalog.openRequest) return;
    }
    catalog.detail = data.item;
    renderProductDetail();
    $("product-detail").showModal();
    $("product-detail-content").scrollTop = 0;
  } catch (error) {
    flash(error.message);
  }
}
function renderProductDetail() {
  const i = catalog.detail,
    d = i.details,
    category = catalog.categories.find((c) => c.id === i.category);
  $("detail-window-title").textContent = i.name;
  $("product-detail-content").innerHTML =
    `<div class="detail-hero"><div class="detail-gallery">${i.images.length ? `<img id="detail-photo" class="detail-photo" src="${esc(i.images[0].url)}" alt="${esc(i.name)}"><div class="detail-thumbnails">${i.images.map((im, n) => `<button type="button" data-gallery-index="${n}" aria-label="Фотография ${n + 1}" aria-pressed="${n === 0}"><img src="${esc(im.url)}" alt=""></button>`).join("")}</div>` : '<div class="detail-photo photo-empty">Фотографии не добавлены</div>'}</div><div class="detail-summary"><span class="product-state state-${esc(i.status)}">${esc(productStatus[i.status])}</span><h1 id="detail-title">${esc(i.name)}</h1><div class="detail-stock-summary"><span>Общий остаток</span><strong>${i.quantity} ${esc(productUnits[d.unit] || "шт.")}</strong><small>По всем складам, включая межскладской транзит</small></div>${specList(
      [
        ["Продавец", catalog.sellers.find(p => p.id === d.seller_id)?.name || "Не указан"],
        ["Категория", categoryName(i.category)],
        ["Артикул", i.sku],
        ["Штрихкод", i.barcode || "Не указан"],
        ["Бренд", d.brand || "Не указан"],
        ["Производитель", d.manufacturer],
        ["Страна", d.country],
        ["Артикул производителя", d.vendor_code],
        ["Код модели / группы", d.group_code],
        ["Учётная цена", productMoney(i.price)],
      ],
    )}<p class="muted small">${esc(productStamp(i))}</p></div></div><section class="detail-section"><h2>Описание</h2><p class="product-description">${esc(i.description || "Описание ещё не заполнено.")}</p></section><div class="detail-columns"><section class="detail-section"><h2>Характеристики</h2>${specList((category?.attributes || []).map((a) => [a.label, (i.characteristics || {})[a.key] || "Не указано"]))}</section><section class="detail-section"><h2>Габариты и упаковка</h2>${specList(
      [
        ["Размеры изделия", dims(i.length_mm, i.width_mm, i.height_mm)],
        ["Вес нетто", i.weight_g ? i.weight_g + " г" : "Не указан"],
        [
          "Размеры упаковки",
          dims(d.package_length_mm, d.package_width_mm, d.package_height_mm),
        ],
        [
          "Вес брутто",
          d.gross_weight_g ? d.gross_weight_g + " г" : "Не указан",
        ],
        [
          "Объём упаковки",
          d.package_length_mm && d.package_width_mm && d.package_height_mm
            ? (
                (d.package_length_mm *
                  d.package_width_mm *
                  d.package_height_mm) /
                1e6
              ).toLocaleString("ru-RU") + " л"
            : "Не указан",
        ],
        ["Единиц в коробе", d.units_per_box],
        ["Хрупкий", yes(d.fragile)],
        ["Штабелирование", yes(d.stackable)],
      ],
    )}</section><section class="detail-section"><h2>Хранение и учёт</h2>${specList(
      [
        ["Зона", zones[d.storage_zone]],
        [
          "Температура",
          d.temperature_min != null
            ? `${d.temperature_min}…${d.temperature_max} °C`
            : "Не указана",
        ],
        [
          "Срок годности",
          d.shelf_life_days
            ? d.shelf_life_days + " дней"
            : "Не указан / не ограничен",
        ],
        ["Учёт партий", yes(d.batch_tracking)],
        ["Серийные номера", yes(d.serial_tracking)],
        ["Особое обращение", yes(d.hazardous)],
        ["Дополнительно", d.storage_notes],
      ],
    )}</section></div>`;
  $("product-variants").hidden = false;
  $("product-variants").textContent =
    "Все товары категории «" + categoryName(i.category) + "»";
  $("product-edit").hidden = state.user.role === "viewer";
  $("product-copy").hidden = state.user.role === "viewer";
  $("product-history").hidden = state.user.role !== "admin";
}
$("product-detail-content").addEventListener("click", (e) => {
  const b = e.target.closest("[data-gallery-index]");
  if (!b) return;
  const idx = Number(b.dataset.galleryIndex);
  $("detail-photo").src = catalog.detail.images[idx].url;
  document
    .querySelectorAll("[data-gallery-index]")
    .forEach((el) => el.setAttribute("aria-pressed", String(el === b)));
});
$("product-variants").addEventListener("click", () => {
  rememberProductReturn();
  $("product-detail").close();
  $("catalog-query").value = "";
  $("catalog-category").value = catalog.detail.category;
  $("catalog-status").value = "";
  catalog.page = 1;
  showPage("inventory");
});
$("product-edit").addEventListener("click", () => {
  const i = catalog.detail;
  openProductEditor(i);
});
$("product-copy").addEventListener("click", () => {
  const i = structuredClone(catalog.detail);
  i.id = 0;
  i.sku = "";
  i.version = 0;
  i.barcode = "";
  i.images = [];
  i.quantity = 0;
  i.status = "draft";
  i.name += " — новый вариант";
  openProductEditor(i);
});
$("product-history").addEventListener("click", () => {
  rememberProductReturn();
  $("product-detail").close();
  $("log-item-id").value = catalog.detail.id;
  $("log-from").value = "";
  $("log-to").value = "";
  $("log-user").value = "";
  showPage("logs");
});
$("add-item").addEventListener("click", async () => {
  try {
    await ensureCategories();
    openProductEditor();
  } catch (e) {
    flash(e.message);
  }
});
function saveCategoryDraft() {
  catalog.attributes[catalog.category] = Object.fromEntries(
    [...$("product-attributes").querySelectorAll("[data-attribute]")].map(
      (el) => [el.dataset.attribute, el.value],
    ),
  );
}
function renderAttributes() {
  const cat = catalog.categories.find(
    (c) => c.id === $("product-category").value,
  );
  catalog.category = cat.id;
  const values = catalog.attributes[cat.id] || {};
  $("product-attributes").innerHTML = cat.attributes
    .map((a) => {
      const key = "attr_" + a.key,
        id = "product-" + key;
      const common = `id="${id}" name="${key}" data-attribute="${esc(a.key)}" aria-describedby="${id}-error"`;
      const input =
        a.type === "select"
          ? `<select ${common}><option value="">Не указано</option>${a.options.map((v) => `<option ${values[a.key] === v ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>`
          : `<input ${common} type="${a.type === "number" ? "number" : "text"}" ${a.type === "number" ? `min="${a.min ?? 0}" max="100000000" step="${a.step || "any"}"` : 'maxlength="1000"'} value="${esc(values[a.key] || "")}">`;
      return `<div class="field"><label for="${id}">${esc(a.label)}${a.required ? " *" : ""}</label>${input}<small class="field-error" id="${id}-error"></small></div>`;
    })
    .join("");
}
$("product-category").addEventListener("change", () => {
  saveCategoryDraft();
  renderAttributes();
});
function openProductEditor(item) {
  if (state.user.role === "viewer") return;
  const form = $("item-form");

  form.reset();
  state.editingItem = item?.id ? item : null;
  const base = {
    name: "",
    description: "",
    category: "other",
    price: 0,
    quantity: 0,
    status: "draft",
    barcode: "",
    length_mm: 0,
    width_mm: 0,
    height_mm: 0,
    weight_g: 0,
    ...item,
  };
  const d = {
    unit: "piece",
    units_per_box: 1,
    storage_zone: "dry",
    stackable: true,
    ...item?.details,
  };
  for (const key of [...commonProductKeys, ...detailKeys]) {
    const input = $("product-" + key),
      v = commonProductKeys.includes(key) ? base[key] : d[key];
    if (booleanKeys.has(key)) input.checked = !!v;
    else
      input.value =
        !item?.id &&
        ["price", "length_mm", "width_mm", "height_mm", "weight_g"].includes(
          key,
        ) &&
        v === 0
          ? ""
          : String(v ?? "");
  }
  $("product-quantity").readOnly = true;
  $("product-quantity-label").textContent =
    "Общий остаток, включая межскладской транзит";
  $("product-quantity-hint").textContent = item?.id
    ? "Текущий остаток. Редактирование карточки его не изменяет."
    : "Остаток появится после проведения приёмки в разделе «Складские операции».";
  $("product-sku").textContent = item?.id
    ? productStamp(item)
    : "Артикул будет присвоен автоматически после сохранения.";
  $("item-title").textContent = item?.id
    ? "Редактирование карточки"
    : "Новый товар";
  catalog.images = (item?.images || []).map((im) => ({ ...im }));
  catalog.category = base.category;
  catalog.attributes = { [base.category]: { ...item?.characteristics } };
  catalog.reading = false;
  renderAttributes();
  renderEditorGallery();
  sellerSearchSequence++;
  clearTimeout(sellerSearchTimer);
  const selectedSeller = catalog.sellers.find(p => p.id === Number($("product-seller_id").value));
  $("product-seller-search").value = selectedSeller?.name || "";
  $("product-seller-search").setCustomValidity("");
  closeSellerResults();
  catalog.editorBaseline = productEditSnapshot();
  openDialog("item-dialog");
  $("item-dialog").scrollTop = 0;
  document.querySelector("#item-form .editor-sections").scrollTop = 0;
  setProductSection("section-identity");
  $("product-name").focus({ preventScroll: true });
}
function renderEditorGallery() {
  $("product-gallery-editor").innerHTML =
    catalog.images
      .map(
        (im, n) =>
          `<div class="editor-image"><img src="${esc(im.data || im.url)}" alt="Фото ${n + 1}"><span>${n === 0 ? "Главное фото" : "Фото " + (n + 1)}</span><div>${n ? `<button type="button" class="secondary" data-image-main="${n}" aria-label="Сделать фото ${n + 1} главным">Главное</button>` : ""}<button type="button" class="secondary" data-image-remove="${n}" aria-label="Убрать фото ${n + 1}">Убрать</button></div></div>`,
      )
      .join("") ||
    '<p class="muted">Добавьте общий вид, детали и маркировку товара.</p>';
}
$("product-gallery-editor").addEventListener("click", (e) => {
  const main = e.target.closest("[data-image-main]"),
    remove = e.target.closest("[data-image-remove]");
  if (main) {
    const i = catalog.images.splice(Number(main.dataset.imageMain), 1)[0];
    catalog.images.unshift(i);
  }
  if (remove) catalog.images.splice(Number(remove.dataset.imageRemove), 1);
  renderEditorGallery();
});
$("product-files").addEventListener("change", async () => {
  const files = [...$("product-files").files];
  if (!files.length) return;
  const form = $("item-form");
  clearErrors(form);
  if (files.length + catalog.images.length > 6) {
    formError(form, {
      message: "Не более 6 фотографий в карточке.",
      fields: {
        images: "Уберите лишние фотографии или выберите меньше файлов.",
      },
    });
    $("product-files").value = "";
    return;
  }
  catalog.reading = true;
  busy(form, true, "Читаем фотографии…");
  try {
    const next = [];
    for (const file of files) {
      if (
        file.size > 5 * 1024 * 1024 ||
        !["image/jpeg", "image/png", "image/webp"].includes(file.type)
      )
        throw new Error("Выберите JPEG, PNG или WebP до 5 МБ на файл.");
      const data = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(new Error("Не удалось прочитать файл."));
        r.readAsDataURL(file);
      });
      await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () =>
          img.width * img.height <= 40000000
            ? resolve()
            : reject(
                new Error("Фотография должна быть не больше 40 мегапикселей."),
              );
        img.onerror = () => reject(new Error("Не удалось открыть фотографию."));
        img.src = data;
      });
      next.push({ data, size: file.size });
    }
    if (
      [...catalog.images, ...next].reduce((n, im) => n + (im.size || 0), 0) >
      20 * 1024 * 1024
    )
      throw new Error("Общий размер новых фотографий — до 20 МБ.");
    catalog.images.push(...next);
    renderEditorGallery();
  } catch (e) {
    formError(form, { message: e.message, fields: { images: e.message } });
  } finally {
    catalog.reading = false;
    busy(form, false);
    $("product-files").value = "";
  }
});
for (const key of ["temperature_min", "temperature_max"]) {
  const el = $("product-" + key);
  el.min = -100;
  el.max = 100;
  el.step = "any";
}
$("product-price").step = "0.01";
$("product-price").max = "9999999999.99";
$("item-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  if (form.dataset.busy === "true" || catalog.reading || !productHasChanges()) return;
  clearErrors(form);
  saveCategoryDraft();
  const payload = {
    details: {},
    images: catalog.images.map((im) =>
      im.id ? { id: im.id } : { data: im.data },
    ),
    characteristics: catalog.attributes[catalog.category] || {},
    version: state.editingItem?.version || 0,
  };
  const fields = {};
  for (const key of [...commonProductKeys, ...detailKeys]) {
    const input = $("product-" + key);
    let v = input.value.trim();
    if (booleanKeys.has(key)) v = input.checked;
    else if (numericKeys.has(key)) {
      v = v === "" && key.startsWith("temperature") ? null : Number(v || 0);
      if (
        v !== null &&
        (!Number.isFinite(v) ||
          (!["price", "temperature_min", "temperature_max"].includes(key) &&
            !Number.isInteger(v)))
      )
        fields[key] = "Введите корректное число.";
      if (v !== null && input.min !== "" && v < Number(input.min))
        fields[key] = `Минимальное значение: ${input.min}.`;
      if (v !== null && input.max !== "" && v > Number(input.max))
        fields[key] = `Максимальное значение: ${input.max}.`;
    }
    if (commonProductKeys.includes(key)) payload[key] = v;
    else payload.details[key] = v;
  }
  if (payload.name.length < 2)
    fields.name = "Введите название из двух или более символов.";
  const details = payload.details;
  if ((details.temperature_min === null) !== (details.temperature_max === null))
    fields.temperature_min = "Укажите обе границы температуры.";
  if (
    details.temperature_min !== null &&
    details.temperature_max !== null &&
    details.temperature_min > details.temperature_max
  )
    fields.temperature_max = "Максимум не может быть ниже минимума.";
  if (details.gross_weight_g > 0 && details.gross_weight_g < payload.weight_g)
    fields.gross_weight_g = "Вес с упаковкой не может быть меньше веса товара.";
  if (payload.status === "archived" && state.editingItem?.quantity > 0)
    fields.status =
      "Сначала отгрузите, верните поставщику или спишите остаток товара.";
  if (invalid(form, fields)) return;
  busy(form, true, "Сохраняем карточку…");
  try {
    const data = await api(
      state.editingItem ? "/items/" + state.editingItem.id : "/items",
      {
        method: state.editingItem ? "PUT" : "POST",
        body: JSON.stringify(payload),
      },
    );
    $("item-dialog").close();
    form.reset();
    catalog.images = [];
    catalog.attributes = {};
    flash(
      state.editingItem
        ? "Изменения карточки сохранены."
        : `Создан товар ${data.sku}.`,
    );
    catalog.page = 1;
    await loadItems();
    await showProduct(data.id);
  } catch (error) {
    formError(form, error);
    const first = form.querySelector("[aria-invalid=true]");
    revealWithin(first);
  } finally {
    busy(form, false);
  }
});
$("item-dialog").addEventListener("close", () => {
  catalog.images = [];
  catalog.attributes = {};
});

function setProductSection(id) {
  document.querySelectorAll("[data-editor-section]").forEach((b) => {
    if (b.dataset.editorSection === id) b.setAttribute("aria-current", "true");
    else b.removeAttribute("aria-current");
  });
}
document.querySelector(".editor-nav").addEventListener("click", (event) => {
  const button = event.target.closest("[data-editor-section]");
  if (!button) return;
  event.preventDefault();
  const section = $(button.dataset.editorSection),
    scroller = document.querySelector("#item-form .editor-sections");
  revealWithin(section, scroller, "start");
  setProductSection(section.id);
  const heading = section.querySelector("h3");
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
});
document
  .querySelector("#item-form .editor-sections")
  .addEventListener("scroll", (event) => {
    const top = event.currentTarget.getBoundingClientRect().top;
    const sections = [
      ...event.currentTarget.querySelectorAll(".editor-section"),
    ];
    const atBottom =
      event.currentTarget.scrollTop > 0 &&
      event.currentTarget.scrollTop + event.currentTarget.clientHeight >=
        event.currentTarget.scrollHeight - 2;
    const current = atBottom
      ? sections.at(-1)
      : sections
          .filter((s) => s.getBoundingClientRect().top <= top + 48)
          .at(-1) || sections[0];
    if (current) setProductSection(current.id);
  });

const productExamples = {
  name: "Например: Футболка хлопковая белая, M",
  description: "Материал, назначение, комплектация и особенности ухода",
  brand: "Например: Без бренда",
  manufacturer: "Например: ООО «Текстиль»",
  country: "Например: Россия",
  vendor_code: "Например: TS-WHITE-M",
  group_code: "Например: TS-2026",
  barcode: "Например: 4601234567893",
  length_mm: "Например: 300",
  width_mm: "Например: 220",
  height_mm: "Например: 30",
  weight_g: "Например: 180",
  package_length_mm: "Например: 320",
  package_width_mm: "Например: 240",
  package_height_mm: "Например: 40",
  gross_weight_g: "Например: 220",
  units_per_box: "Например: 12",
  price: "Например: 890",
  temperature_min: "Например: 2",
  temperature_max: "Например: 6",
  shelf_life_days: "Например: 30",
  storage_notes: "Например: Беречь от влаги и прямых солнечных лучей",
};
for (const [key, value] of Object.entries(productExamples))
  $("product-" + key)?.setAttribute("placeholder", value);

let sellerSearchTimer;
let sellerSearchSequence = 0;
function closeSellerResults() {
 sellerSearchSequence++;
 clearTimeout(sellerSearchTimer);
 $("product-seller-results").hidden = true;
 $("product-seller-search").setAttribute("aria-expanded", "false");
}
function sellerLookupFocused() {
 return $("product-seller-search").closest(".seller-lookup").contains(document.activeElement);
}
function cacheSeller(seller) {
 const index = catalog.sellers.findIndex(p => p.id === seller.id);
 if (index < 0) catalog.sellers.push(seller); else catalog.sellers[index] = seller;
}
async function searchProductSeller() {
 if (!sellerLookupFocused()) return;
 const seq = ++sellerSearchSequence;
 const input = $("product-seller-search"), results = $("product-seller-results");
 results.style.top = (input.offsetTop + input.offsetHeight + 4) + "px";
 results.hidden = false;
 input.setAttribute("aria-expanded", "true");
 results.textContent = "Поиск продавцов…";
 try {
  const data = await api("/wms/sellers?" + new URLSearchParams({q:input.value.trim()}));
  if (seq !== sellerSearchSequence || !$("item-dialog").open || !sellerLookupFocused()) return;
  data.sellers.forEach(cacheSeller);
  results.innerHTML = data.sellers.map(p => `<button type="button" class="secondary" data-select-seller="${p.id}"><strong>${esc(p.name)}</strong><small>${esc(p.code)}${p.address ? " · " + esc(p.address) : ""}</small></button>`).join("") + `<p role="status">${data.sellers.length === 20 ? "Показаны первые 20. Уточните название или код." : data.sellers.length ? "Выберите продавца из списка." : "Продавцы не найдены. Уточните название или код."}</p>`;
 } catch (err) { if (seq === sellerSearchSequence) results.textContent = err.message; }
}
$("product-seller-search").addEventListener("input", () => {
 sellerSearchSequence++;
 clearTimeout(sellerSearchTimer);
 $("product-seller_id").value = "0";
 const input = $("product-seller-search");
 input.setCustomValidity(input.value.trim() ? "Выберите существующего продавца из результатов поиска." : "");
 closeSellerResults();
 sellerSearchTimer = setTimeout(searchProductSeller,300);
});
$("product-seller-search").addEventListener("focus", () => {
 if (!Number($("product-seller_id").value)) searchProductSeller();
});
$("product-seller-search").addEventListener("keydown", e => {
 if (e.key === "Enter") { e.preventDefault(); clearTimeout(sellerSearchTimer); searchProductSeller(); }
 if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSellerResults(); }
});
// Keep input focus until click commits the choice. Some browsers do not focus
// buttons on pointer interaction, so blur would otherwise hide them before click.
for (const eventName of ["pointerdown", "mousedown"]) {
 $("product-seller-results").addEventListener(eventName, e => {
  if (e.button === 0 && e.target.closest("[data-select-seller]")) e.preventDefault();
 });
}
$("product-seller-results").addEventListener("click", e => {
 const button = e.target.closest("[data-select-seller]");
 if (!button) return;
 const seller = catalog.sellers.find(p => p.id === Number(button.dataset.selectSeller));
 if (!seller?.active) return;
 sellerSearchSequence++;
 clearTimeout(sellerSearchTimer);
 $("product-seller_id").value = String(seller.id);
 $("product-seller-search").value = seller.name;
 $("product-seller-search").setCustomValidity("");
 $("product-seller-search").focus({preventScroll:true});
 closeSellerResults();
 $("product-seller-search").dispatchEvent(new Event("change",{bubbles:true}));
});

$("product-seller-search").closest(".seller-lookup").addEventListener("focusout", () => {
 queueMicrotask(() => { if (!sellerLookupFocused()) closeSellerResults(); });
});
document.addEventListener("pointerdown", e => {
 if (!e.target.closest(".seller-lookup")) closeSellerResults();
});
$("product-seller-results").addEventListener("keydown", e => {
 if (e.key === "Escape") {
  e.preventDefault(); e.stopPropagation();
  $("product-seller-search").focus({preventScroll:true});
  closeSellerResults();
 }
});
