// DOM-only regression checks; no browser, application server, or real database.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function run(Window) {
  const window = new Window({
    url: "http://warehouse.test",
    settings: {
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
    },
  });
  const root = path.join(__dirname, "..");
  window.fetch = async () => ({
    ok: false,
    status: 401,
    json: async () => ({ error: "Нет сеанса" }),
  });
  window.structuredClone = structuredClone;
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.document.write(
    fs
      .readFileSync(path.join(root, "index.html"), "utf8")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<link\b[^>]*>/gi, ""),
  );
  for (const file of ["styles.css", "wms.css", "warehouse-map.css"]) {
    const style = window.document.createElement("style");
    style.textContent = fs.readFileSync(path.join(root, file), "utf8");
    window.document.head.appendChild(style);
  }
  window.eval(
    [
      "app.js",
      "products.js",
      "wms.js",
      "warehouse-map.js",
      "wms-rules.js",
      "search-select.js",
      "form-readiness.js",
    ]
      .map((f) => fs.readFileSync(path.join(root, f), "utf8"))
      .join("\n") +
      "\nwindow.testAPI={showPage,showProduct,state,wms,catalog,setAPI(fn){api=fn},loadWMS,openWMSDocument,lookupWMS,openCellPicker,openWMSAction,renderWMSDocument,renderWMS,openConfig,closeDialog,formError,mapMoveFromStock,revealWithin,focusWithin,warehousePlan,cellChoiceReason,stockLine,addStockLine,lineQuantityLimit,validateDraft,validateWMSAction,quantityIssue,busy,operationRoute,returnLines,formIssues,updateFormReadiness};",
  );
  const pause = () => new Promise((resolve) => setTimeout(resolve, 0));
  await pause();
  const h = window.testAPI,
    $ = (id) => window.document.getElementById(id),
    click = (selector) => {
      const el = window.document.querySelector(selector);
      assert.ok(el, selector);
      el.click();
    },
    submit = (id) =>
      $(id).dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      );
  const product = {
    id: 10,
    sku: "SKU-TEST",
    name: "Тестовый товар",
    category: "other",
    status: "active",
    price: 100,
    quantity: 10,
    description: "Описание",
    characteristics: {},
    images: [],
    updated_at: new Date().toISOString(),
    details: {
      brand: "Тест",
      seller_id: 3,
      storage_zone: "dry",
      package_length_mm: 100,
      package_width_mm: 100,
      package_height_mm: 100,
      gross_weight_g: 100,
      unit: "piece",
      stackable: true,
    },
  };
  const structure = {
    warehouses: [
      { id: 1, name: "Склад А", city:"Москва", code: "A", active: true },
      { id: 2, name: "Склад Б", city:"Казань", code: "B", active: true },
    ],
    partners: [
      { id: 3, name: "Продавец", kind: "seller", active: true },
      { id: 1, name: "Поставщик", kind: "supplier", active: true },
      { id: 2, name: "ПВЗ", city:"Москва", kind: "pickup", active: true },
    ],
    zones: [
      {
        id: 1,
        warehouse_id: 1,
        name: "Приёмка",
        code: "R",
        purpose: "receiving",
        climate: "dry",
        categories: [],
        active: true,
      },
      {
        id: 2,
        warehouse_id: 1,
        name: "Хранение",
        code: "S",
        purpose: "storage",
        climate: "dry",
        categories: [],
        active: true,
      },
      {
        id: 3,
        warehouse_id: 1,
        name: "Карантин",
        code: "Q",
        purpose: "quarantine",
        climate: "dry",
        categories: [],
        active: true,
      },
      {
        id: 4,
        warehouse_id: 2,
        name: "Хранение Б",
        code: "B",
        purpose: "storage",
        climate: "dry",
        categories: [],
        active: true,
      },
    ],
    cells: [1, 2, 3, 4].map((n) => ({
      id: n,
      zone_id: n,
      code: "CELL-" + n,
      rack: 1,
      tier: 1,
      position: 1,
      length_mm: 1000,
      width_mm: 1000,
      height_mm: 1000,
      max_weight_g: 100000,
      max_units: 100,
      quantity: n === 1 ? 10 : 0,
      reserved: 0,
      used_weight_g: n === 1 ? 1000 : 0,
      used_volume_mm3: n === 1 ? 10000000 : 0,
      blocked: false,
    })),
  };
  let mapStock = null;
  const stock = {
    id: 100,
    item_id: 10,
    sku: product.sku,
    name: product.name,
    category: "other",
    details: product.details,
    warehouse_id: 1,
    warehouse: "Склад А",
    cell_id: 1,
    cell: "CELL-1",
    zone: "Приёмка",
    lot_id: 1,
    lot_number: "LOT",
    serial: "",
    manufactured_on: "",
    expires_on: "",
    supplier_id: 1,
    supplier: "Поставщик",
    condition: "good",
    quantity: 10,
    reserved: 0,
    available: 10,
    version: 1,
  };
  const sent = [],
    readRequests = [];
  let saved, received, assigned;
  let operationRows = [];
  h.setAPI(async (url, options = {}) => {
    readRequests.push(url);
    if (url === "/wms/workers")
      return {
        workers: [
          { username: "admin", name: "Администратор" },
          { username: "runner", name: "Исполнитель" },
        ],
      };
    if (url === "/wms/documents/20/assign") {
      assigned = JSON.parse(options.body);
      return {
        document: {
          ...h.wms.document,
          assigned_to: assigned.assigned_to,
          status: "assigned",
          version: 2,
        },
      };
    }
    if (url.startsWith("/wms/sellers")) {
      const q = new URLSearchParams(url.split("?")[1] || "");
      return { sellers: structure.partners.filter(p => p.kind === "seller" && (!q.get("id") || p.id === Number(q.get("id"))) && (!q.get("q") || p.name.includes(q.get("q")))) };
    }
    if (url === "/wms/structure") return structuredClone(structure);
    if (url === "/wms/summary")
      return {
        on_hand: 10,
        available: 10,
        reserved: 0,
        in_transit: 0,
        quarantine: 0,
        expiring: 0,
      };
    if (url === "/product-categories")
      return {
        categories: [{ id: "other", name: "Прочие товары", attributes: [] }],
      };
    if (url.startsWith("/items?")) return { items: [product], total: 100 };
    if (url.startsWith("/items/logs?")) return { logs: [] };
    if (url === "/items/10") return { item: product };
    if (url.startsWith("/wms/stock?")) {
      if (
        mapStock &&
        new URLSearchParams(url.split("?")[1]).get("item_id") === "10"
      )
        return { stock: mapStock, total: mapStock.length };
      return { stock: [stock], total: 1 };
    }
    if (url.startsWith("/wms/documents?")) return { documents: operationRows, total: operationRows.length };
    if (url === "/wms/documents" && options.method === "POST") {
      const body = JSON.parse(options.body);
      sent.push(body);
      saved = {
        ...body,
        id: 20,
        number: "WMS-TEST",
        version: 1,
        status: "draft",
        created_by: "admin",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        lines: body.lines.map((l, n) => ({
          ...l,
          id: 201 + n,
          name: product.name,
          sku: product.sku,
          received_quantity: 0,
          lost_quantity: 0,
          returned_quantity: 0,
        })),
        events: [],
      };
      return { document: saved };
    }
    if (url === "/wms/documents/20") return {document:saved};
    if (url === "/wms/documents/20/post")
      return { document: { ...saved, status: "completed", version: 2 } };
    if (url === "/wms/documents/20/receive") {
      received = JSON.parse(options.body);
      return { document: { ...h.wms.document, status: "partial", version: 4 } };
    }
    throw new Error("Unexpected test API " + url);
  });
  try {
    h.state.user = {
      id: 1,
      username: "admin",
      name: "Администратор",
      role: "admin",
    };
    assert.match(
      window.getComputedStyle(
        window.document.querySelector("#login-form .primary.full"),
      ).backgroundColor,
      /^(#176650|rgb\(23, 102, 80\))$/,
      "map states must not recolor full-width primary buttons",
    );
    // A section jump must scroll only the editor pane, without changing the URL,
    // dialog scroll offset or document scroll position. Geometry is controlled here;
    // this is a behavioral regression check, not a browser rendering test.
    const pane = window.document.querySelector("#item-form .editor-sections"),
      dialog = $("item-dialog");
    const originalPaneRect = pane.getBoundingClientRect;
    pane.getBoundingClientRect = () => ({
      top: 120,
      left: 200,
      bottom: 620,
      right: 900,
    });
    Object.defineProperty(pane, "clientHeight", {
      configurable: true,
      value: 500,
    });
    Object.defineProperty(pane, "clientWidth", {
      configurable: true,
      value: 700,
    });
    const sections = [...pane.querySelectorAll(".editor-section")],
      rects = sections.map((x) => x.getBoundingClientRect);
    sections.forEach((section, n) => {
      section.getBoundingClientRect = () => ({
        top: 120 + n * 600 - pane.scrollTop,
        bottom: 720 + n * 600 - pane.scrollTop,
        left: 200,
        right: 900,
      });
    });
    dialog.showModal();
    dialog.scrollTop = 41;
    window.document.documentElement.scrollTop = 377;
    const hash = window.location.hash;
    for (const [n, section] of sections.entries()) {
      click('[data-editor-section="' + section.id + '"]');
      assert.equal(pane.scrollTop, n * 600);
      assert.equal(dialog.scrollTop, 41);
      assert.equal(window.document.documentElement.scrollTop, 377);
      assert.equal(window.location.hash, hash);
      assert.equal(window.document.activeElement, section.querySelector("h3"));
      assert.equal(
        window.document.querySelectorAll(
          "[data-editor-section][aria-current=true]",
        ).length,
        1,
      );
    }
    // Error focus uses the same owner and does not invoke browser ancestor scrolling.
    const input = $("product-name"),
      inputRect = input.getBoundingClientRect;
    input.getBoundingClientRect = () => ({
      top: 150 - pane.scrollTop,
      bottom: 194 - pane.scrollTop,
      left: 220,
      right: 600,
    });
    h.formError($("item-form"), {
      message: "Ошибка",
      fields: { name: "Название обязательно" },
    });
    assert.equal(window.document.activeElement, input);
    assert.equal(pane.scrollTop, 30);
    assert.equal(dialog.scrollTop, 41);
    assert.equal(window.document.documentElement.scrollTop, 377);
    input.getBoundingClientRect = inputRect;
    pane.getBoundingClientRect = originalPaneRect;
    sections.forEach(
      (section, n) => (section.getBoundingClientRect = rects[n]),
    );
    dialog.close();
    pane.scrollTop = 0;
    dialog.scrollTop = 0;
    await h.loadWMS();
    await h.openWMSDocument();
    await h.lookupWMS();
    assert.ok($("wd-to_warehouse_id-search").hasAttribute("aria-invalid"));
    assert.equal(h.wms.draft.lines.length, 0);
    $("wms-document-dialog").close();
    await h.openWMSDocument({
      kind: "receipt",
      owner_id: 3,
      to_warehouse_id: 1,
      partner_id: 1,
    });

    await pause();
    const warehouseSearch = $("wd-to_warehouse_id-search");
    warehouseSearch.focus();
    warehouseSearch.value = "Несуществующий склад";
    warehouseSearch.dispatchEvent(new window.Event("input",{bubbles:true}));
    assert.equal($("wd-to_warehouse_id").value, "");
    assert.equal(warehouseSearch.checkValidity(), false);
    warehouseSearch.value = "Склад А";
    warehouseSearch.dispatchEvent(new window.Event("input",{bubbles:true}));
    click('#wd-to_warehouse_id-search-results [data-reference-value="1"]');
    assert.equal($("wd-to_warehouse_id").value, "1");
    assert.equal(warehouseSearch.checkValidity(), true);
    assert.equal($("wd-to_warehouse_id-search-results").hidden, true);
    await h.lookupWMS();
    click('[data-lookup-result="0"]');
    await pause();
    assert.equal($("wl-line_0_to_cell_id").querySelector('option[value="3"]'), null);
    const cellSearch = $("wl-line_0_to_cell_id-search");
    cellSearch.focus(); cellSearch.value = "CELL-2";
    cellSearch.dispatchEvent(new window.Event("input",{bubbles:true}));
    click('#wl-line_0_to_cell_id-search-results [data-reference-value="2"]');
    assert.equal($("wl-line_0_to_cell_id").value, "2");
    $("wl-line_0_quantity").value = "101";
    $("wl-line_0_quantity").dispatchEvent(new window.Event("input",{bubbles:true}));
    await pause();
    assert.equal($("wl-line_0_to_cell_id").value, "");
    assert.equal($("wl-line_0_to_cell_id-search").value, "");
    $("wl-line_0_quantity").value = "1";
    $("wl-line_0_quantity").dispatchEvent(new window.Event("input",{bubbles:true}));

    $("wl-line_0_quantity").value = "3";
    $("wl-line_0_to_cell_id").value = "1";
    $("wl-line_0_lot_number").value = "UI-LOT";
    submit("wms-document-form");
    await pause();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].lines[0].quantity, 3);
    assert.equal(sent[0].lines[0].to_cell_id, 1);
    assert.equal(sent[0].partner_id, 1);
    assert.equal($("wms-document-view").open, true);
    assert.ok(!JSON.stringify(sent[0]).includes("_item"));
    h.openWMSAction("post");
    submit("wms-action-form");
    await pause();
    assert.equal(h.wms.document.status, "completed");
    $("wms-document-view").close();
    await h.openWMSDocument({
      kind: "inspection",
      from_warehouse_id: 1,
      reason: "Проверка качества",
    });
    assert.equal($("wd-kind").value, "inspection");
    await h.lookupWMS();
    click('[data-lookup-result="0"]');
    await h.openCellPicker("destination", 0);
    await pause();
    click('#wms-cell-content [data-plan-zone="2"]');
    await pause();
    click('#wms-cell-content [data-plan-cell="2"]');
    assert.equal(
      window.document.querySelector('[data-cell-pick="2"]').disabled,
      true,
    );
    assert.match(
      window.document.querySelector("#wms-cell-content .seat-reason")
        .textContent,
      /карантин/,
    );
    click('#wms-cell-content [data-plan-zone="3"]');
    await pause();
    click('#wms-cell-content [data-plan-cell="3"]');
    assert.equal(
      window.document.querySelector('[data-cell-pick="3"]').disabled,
      false,
    );
    assert.notEqual(
      $("wl-line_0_to_cell_id").value,
      "3",
      "a seat click must not commit the destination",
    );
    click('[data-cell-pick="3"]');
    assert.equal($("wl-line_0_to_cell_id").value, "3");
    h.closeDialog("wms-document-dialog");
    assert.equal($("wms-document-dialog").open, false);
    assert.equal(window.document.querySelector(".discard"), null);
    h.wms.view = "stock";
    await h.renderWMS();
    assert.ok(
      window.document.querySelector("#wms-content [data-stock-history]"),
    );
    h.wms.view = "documents";
    await h.renderWMS();
    assert.ok($("wms-doc-filter"));
    operationRows = [saved];
    await h.renderWMS();
    click("#wms-content [data-operation-row] td:nth-child(2)");
    await pause();
    assert.equal($("wms-document-view").open, true);
    assert.equal(h.wms.document.id, saved.id);
    $("wms-document-view").close();
    operationRows = [];

    await h.openConfig("zones");
    assert.ok($("wc-purpose"));
    assert.ok($("wc-temperature_min"));
    $("wms-config-dialog").close();
    const transfer = {
      ...saved,
      kind: "transfer",
      status: "shipped",
      from_warehouse_id: 1,
      to_warehouse_id: 2,
      partner_id: 0,
      version: 3,
      lines: [{ ...saved.lines[0], quantity: 5, to_cell_id: 4 }],
    };
    h.renderWMSDocument(transfer);
    await h.openWMSAction("receive");
    $("wa-qty-201").value = "2";
    $("wa-condition-201").value = "good";
    submit("wms-action-form");
    await pause();
    assert.equal(received.receipts[0].quantity, 2);
    assert.equal(received.receipts[0].cell_id, 4);
    assert.equal(received.version, 3);
    assert.equal(h.wms.document.status, "partial");
    // Plan footprints and floor controls, zoom, and search across tiers.
    $("wms-document-view").close();
    structure.cells.push({
      ...structure.cells[1],
      id: 5,
      code: "UPPER",
      tier: 2,
    });
    h.wms.warehouse = 1;
    h.wms.view = "map";
    await h.loadWMS();
    await pause();
    assert.ok(window.document.querySelector(".seat-grid"));
    click('#wms-content [data-plan-zone="2"]');
    await pause();
    assert.equal(
      window.document.querySelector('#wms-content [data-plan-cell="5"]'),
      null,
    );
    const before = window.document.querySelector(
      "#wms-content [data-plan-scale]",
    ).textContent;
    click('#wms-content [data-plan-zoom="in"]');
    assert.notEqual(
      window.document.querySelector("#wms-content [data-plan-scale]")
        .textContent,
      before,
    );
    for (let n = 0; n < 12; n++) click('#wms-content [data-plan-zoom="out"]');
    assert.equal(
      window.document.querySelector("#wms-content [data-plan-scale]")
        .textContent,
      "40%",
    );
    assert.equal(
      window.document
        .querySelector("#wms-content .seat-grid")
        .style.getPropertyValue("zoom"),
      "0.2",
    );
    assert.equal(
      window.document.querySelector('#wms-content [data-plan-zoom="out"]')
        .disabled,
      true,
    );
    click('#wms-content [data-plan-zoom="reset"]');
    assert.equal(
      window.document.querySelector("#wms-content [data-plan-scale]")
        .textContent,
      "100%",
    );
    const viewportBefore = window.document.querySelector(
      "#wms-content .seat-viewport",
    );
    viewportBefore.scrollTop = 180;
    viewportBefore.scrollLeft = 240;
    click('#wms-content [data-plan-level="2"]');
    await pause();
    assert.equal(
      window.document.querySelector("#wms-content .seat-viewport").scrollTop,
      180,
    );
    assert.equal(
      window.document.querySelector("#wms-content .seat-viewport").scrollLeft,
      240,
    );
    assert.match(
      window.document.querySelector("#wms-content .seat-rack-heading")
        .textContent,
      /Стеллаж 01.*Ярус 2/,
    );
    assert.equal(
      window.document.querySelectorAll("#wms-content .seat-row-label").length,
      0,
    );
    assert.ok(
      window.document.querySelector('#wms-content [data-plan-cell="5"]'),
    );
    assert.equal(
      window.document.querySelector('#wms-content [data-plan-cell="2"]'),
      null,
    );
    window.document.querySelector("#wms-content [data-plan-search]").value =
      "CELL-2";
    click("#wms-content [data-plan-find]");
    await pause();
    assert.equal(
      window.document.querySelector(
        "#wms-content [data-plan-level][aria-pressed=true]",
      ).dataset.planLevel,
      "1",
    );
    assert.ok(
      window.document.querySelector(
        '#wms-content [data-plan-cell="2"][aria-pressed=true]',
      ),
    );
    // Duplicate codes must offer disambiguation rather than silently pick a zone.
    structure.cells.push({
      ...structure.cells[0],
      id: 6,
      code: "CELL-2",
      position: 2,
    });
    await h.loadWMS();
    await pause();
    window.document.querySelector("#wms-content [data-plan-search]").value =
      "CELL-2";
    click("#wms-content [data-plan-find]");
    assert.equal(
      window.document.querySelectorAll("#wms-content [data-plan-match]").length,
      2,
    );
    click('#wms-content [data-plan-match="6"]');
    await pause();
    assert.equal(
      window.document.querySelector("#wms-content .warehouse-plan").dataset
        .zone,
      "1",
    );
    assert.equal(
      window.document
        .querySelector('#wms-content [data-plan-cell="6"]')
        .getAttribute("aria-pressed"),
      "true",
    );
    const first = window.document.querySelector(
      '#wms-content [data-plan-cell="1"]',
    );
    first.focus();
    first.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    );
    assert.equal(window.document.activeElement.dataset.planCell, "6");
    // Keep absent seats as placeholders on another tier; do not change rack alignment.
    click('#wms-content [data-plan-zone="2"]');
    await pause();
    click('#wms-content [data-plan-level="2"]');
    await pause();
    assert.equal(
      window.document.querySelectorAll("#wms-content .seat-grid .seat-cell")
        .length,
      1,
    );
    await h.mapMoveFromStock(100, 1, 1);
    await pause();
    assert.equal($("wms-cell-dialog").open, true);
    assert.equal(h.wms.draft.lines[0].stock_id, 100);
    click('#wms-cell-content [data-plan-cell="1"]');
    assert.equal(
      window.document.querySelector('#wms-cell-content [data-cell-pick="1"]')
        .disabled,
      true,
    );
    click('#wms-cell-content [data-plan-zone="2"]');
    await pause();
    click('#wms-cell-content [data-plan-cell="2"]');
    click('#wms-cell-content [data-cell-pick="2"]');
    assert.equal($("wl-line_0_to_cell_id").value, "2");
    $("wl-line_0_quantity").value = "2";
    submit("wms-document-form");
    await pause();
    assert.equal(sent.at(-1).kind, "move");
    assert.equal(sent.at(-1).lines[0].quantity, 2);
    await h.openWMSAction("assign");
    $("wa-assigned_to").value = "runner";
    submit("wms-action-form");
    await pause();
    assert.equal(assigned.assigned_to, "runner");
    assert.equal(h.wms.document.status, "assigned");
    assert.ok(window.document.querySelector('[data-wms-action="complete"]'));
    assert.ok(window.document.querySelector('[data-wms-action="reject"]'));
    const task = structuredClone(h.wms.document);
    h.state.user.role = "manager";
    h.state.user.username = "stranger";
    h.renderWMSDocument(task);
    assert.equal(
      window.document.querySelector('[data-wms-action="complete"]'),
      null,
    );
    h.state.user.username = "runner";
    h.renderWMSDocument(task);
    assert.ok(window.document.querySelector('[data-wms-action="complete"]'));
    await h.openWMSAction("reject");
    assert.ok($("wa-reason"));
    $("wms-action-dialog").close();
    h.state.user.username = "admin";
    h.state.user.role = "viewer";
    h.renderWMSDocument({ ...saved, status: "draft" });
    assert.equal(
      window.document.querySelector("#wms-view-actions [data-wms-action]"),
      null,
    );
    assert.equal(
      window.document.querySelector("#wms-view-actions [data-edit-document]"),
      null,
    );
    h.state.user.role = "admin";
    $("wms-document-view").close();
    await h.openWMSDocument({
      kind: "receipt",
      owner_id: 3,
      to_warehouse_id: 1,
      partner_id: 1,
    });
    h.formError($("wms-document-form"), {
      message: "Проверьте поля.",
      fields: { line_0_quantity: "Недостаточно товара." },
    });
    assert.match(
      window.document.querySelector("#wms-document-form .form-error")
        .textContent,
      /Недостаточно товара/,
    );
    // Map layout must survive style-src 'self': no HTML style attributes.
    const markup = h.warehousePlan(1, false, null, { overview: true });
    assert.ok(!/style=/.test(markup));
    assert.match(markup, /floor-receiving/);
    assert.match(markup, /floor-shipping/);
    assert.match(markup, /floor-storage/);
    assert.equal(
      window.getComputedStyle(
        window.document.querySelector(".seat-rack-places"),
      ).display,
      "flex",
    );
    const freezer = {
      ...structure.cells[0],
      id: 700,
      climate: "frozen",
      temperature_min: -22,
      temperature_max: -18,
      quantity: 0,
      used_weight_g: 0,
      used_volume_mm3: 0,
    };
    h.wms.picker = {
      mode: "destination",
      item: {
        ...product,
        details: {
          ...product.details,
          storage_zone: "frozen",
          temperature_min: -25,
          temperature_max: -18,
        },
      },
      condition: "good",
      quantity: 2,
    };
    assert.equal(h.cellChoiceReason(freezer), "");
    assert.match(h.cellChoiceReason({ ...freezer, climate: "" }), /условия/);
    assert.match(
      h.cellChoiceReason({ ...freezer, temperature_max: -10 }),
      /Температура/,
    );
    // Return from related pages to the exact product and catalog context.
    for (const modal of window.document.querySelectorAll("dialog[open]"))
      modal.close();
    h.state.user = {
      id: 1,
      username: "admin",
      name: "Администратор",
      role: "admin",
    };
    await h.showPage("inventory");
    $("catalog-query").value = "Тест";
    h.catalog.page = 2;
    await h.showProduct(10);
    $("product-detail-content").scrollTop = 160;
    click("#product-stock");
    await pause();
    await pause();
    assert.equal(h.state.page, "wms");
    assert.equal(h.wms.stockItem, 10);
    assert.match($("navigation-back").textContent, /Тестовый товар/);
    click("#navigation-back");
    await pause();
    await pause();
    assert.equal(h.state.page, "inventory");
    assert.equal($("product-detail").open, true);
    assert.equal(h.catalog.page, 2);
    assert.equal($("catalog-query").value, "Тест");
    assert.equal($("product-detail-content").scrollTop, 160);
    click("#product-history");
    await pause();
    assert.equal(h.state.page, "logs");
    assert.equal($("inventory-page").hidden, false);
    assert.equal($("inventory-catalog").hidden, true);
    assert.equal($("logs-page").hidden, false);
    assert.ok($("inventory-page").contains($("logs-page")));
    assert.equal(window.document.querySelector('.sidebar [data-page="logs"]'), null);
    assert.equal(window.document.querySelector('.sidebar [data-page="inventory"]').getAttribute("aria-current"), "page");

    assert.equal($("log-item-id").value, "10");
    click("#navigation-back");
    await pause();
    await pause();
    assert.equal(h.state.page, "inventory");
    assert.equal($("product-detail").open, true);
    assert.equal(h.catalog.detail.id, 10);
    assert.equal(h.catalog.page, 2);
    // A child editor returns to the product without losing its scroll position.
    $("product-detail-content").scrollTop = 120;
    assert.match($("product-detail-content").textContent, /Продавец/);
    click("#product-edit");
    assert.equal($("product-seller_id").value, "3");
    await pause();
    h.updateFormReadiness($("item-form"));
    const saveProductButton = $("item-form").querySelector("button[type=submit]");
    assert.equal($("item-form-readiness").hidden, true);
    $("product-name").focus();
    $("product-country").focus();
    await pause();
    assert.equal($("product-name").hasAttribute("aria-invalid"), false);

    assert.equal(saveProductButton.disabled, true);

    const sellerSearch = $("product-seller-search");
    sellerSearch.focus();
    sellerSearch.value = "Несуществующий продавец";
    sellerSearch.dispatchEvent(new window.Event("input", {bubbles:true}));
    assert.equal($("product-seller_id").value, "0");
    assert.equal(sellerSearch.checkValidity(), false);
    $("product-name").focus();
    await pause();
    assert.equal(sellerSearch.getAttribute("aria-invalid"), "true");
    assert.match($("product-seller-search-error").textContent, /Выберите продавца/);
    sellerSearch.focus();

    h.updateFormReadiness($("item-form"));
    assert.equal(saveProductButton.disabled, true);
    sellerSearch.value = "Продавец";
    sellerSearch.dispatchEvent(new window.Event("input", {bubbles:true}));
    sellerSearch.dispatchEvent(new window.KeyboardEvent("keydown", {key:"Enter",bubbles:true}));
    await pause();
    const pointerOption = window.document.querySelector('[data-select-seller="3"]');
    // Browser sequence: pointerdown/mousedown -> default blur -> mouseup/click.
    // Cancellation must keep the input focused even when buttons do not take focus.
    const down = new window.PointerEvent("pointerdown", {bubbles:true,cancelable:true,button:0,pointerType:"mouse"});
    pointerOption.querySelector("strong").dispatchEvent(down);
    assert.equal(down.defaultPrevented, true);
    if (!down.defaultPrevented) sellerSearch.blur();
    await pause();
    assert.equal(window.document.activeElement, sellerSearch);
    assert.equal($("product-seller-results").hidden, false);
    pointerOption.dispatchEvent(new window.MouseEvent("mouseup",{bubbles:true,button:0}));
    pointerOption.click();
    assert.equal($("product-seller_id").value, "3");
    assert.equal(sellerSearch.checkValidity(), true);
    assert.equal($("product-seller-results").hidden, true);
    sellerSearch.value = "Произвольный текст";
    sellerSearch.dispatchEvent(new window.Event("input",{bubbles:true}));
    sellerSearch.dispatchEvent(new window.KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
    await pause();
    assert.equal($("product-seller-results").hidden, false);
    $("product-name").focus();
    await pause();
    assert.equal($("product-seller-results").hidden, true);
    assert.equal(sellerSearch.checkValidity(), false);
    assert.equal($("product-seller_id").value, "0");
    sellerSearch.focus();
    sellerSearch.value = "Продавец";
    sellerSearch.dispatchEvent(new window.Event("input",{bubbles:true}));
    sellerSearch.dispatchEvent(new window.KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
    await pause();
    const sellerOption = window.document.querySelector('[data-select-seller="3"]');
    sellerOption.focus();
    await pause();
    assert.equal($("product-seller-results").hidden, false);
    sellerOption.click();
    assert.equal($("product-seller_id").value, "3");
    assert.equal($("product-seller-results").hidden, true);

    const stableActions = saveProductButton.closest(".stable-form-actions");
    assert.ok(stableActions);
    const stableMessages = stableActions.querySelector(".action-messages");
    assert.ok(stableMessages.contains($("item-form-readiness")));
    assert.equal(stableMessages.querySelector("button"), null);
    assert.equal(stableActions.querySelectorAll(":scope > button").length, 2);
    const originalName = $("product-name").value;
    $("product-name").focus();
    $("product-name").value = "А";
    $("product-name").dispatchEvent(new window.Event("input",{bubbles:true}));
    sellerSearch.focus();
    await pause();
    assert.equal($("product-name").getAttribute("aria-invalid"), "true");
    assert.match($("product-name-error").textContent, /двух|две|2|не менее/i);
    assert.equal(saveProductButton.disabled, true);
    $("product-name").value = originalName;
    $("product-name").dispatchEvent(new window.Event("input",{bubbles:true}));
    await pause();
    assert.equal($("product-name-error").textContent, "");
    assert.equal($("product-name").hasAttribute("aria-invalid"), false);

    $("product-name").value += " изменено";
    h.updateFormReadiness($("item-form"));
    assert.doesNotMatch($("item-form-readiness").textContent, /Нет изменений/);
    $("product-name").value = originalName;
    h.updateFormReadiness($("item-form"));
    assert.doesNotMatch($("item-form-readiness").textContent, /Нет изменений/);
    assert.equal(saveProductButton.disabled, true);

    await pause();
    assert.equal($("item-dialog").open, true);
    assert.equal($("product-detail").open, true);
    click("#item-dialog .dialog-back");
    await pause();
    assert.equal($("item-dialog").open, false);
    assert.equal($("product-detail").open, true);
    assert.equal($("product-detail-content").scrollTop, 120);
    // Page detours restore the parent dialog as well as the product on top.
    $("product-detail").close();
    $("wms-history-dialog").showModal();
    await h.showProduct(10);
    click("#product-history");
    await pause();
    assert.equal($("wms-history-dialog").open, false);
    click("#navigation-back");
    await pause();
    await pause();
    assert.equal($("wms-history-dialog").open, true);
    assert.equal($("product-detail").open, true);
    for (const modal of window.document.querySelectorAll("dialog[open]"))
      modal.close();
    h.wms.view = "map";
    h.wms.warehouse = 1;
    h.wms.picker = null;
    await h.loadWMS();
    await pause();
    click("#wms-content [data-plan-cell]");
    await pause();
    const cellPopup = window.document.querySelector(
      "#wms-content [data-plan-popup]",
    );
    assert.equal(cellPopup.open, true);
    assert.match(cellPopup.textContent, /Тестовый товар/);
    assert.ok(cellPopup.querySelector('[data-config="cells"]'));
    assert.ok(cellPopup.querySelector("[data-receipt-cell]"));
    assert.ok(cellPopup.querySelector("[data-product]"));
    assert.ok(cellPopup.querySelector("[data-stock-history]"));
    assert.ok(cellPopup.querySelector("[data-stock-move]"));
    assert.equal(cellPopup.querySelector("[data-cell-open]"), null);
    assert.ok(
      window.document.querySelector(
        "#wms-content .seat-map-frame > .seat-levels",
      ),
    );

    click("#wms-content [data-plan-close]");
    assert.equal(cellPopup.open, false);

    // Selecting a source cell lets the operator choose a specific stock row and
    // quantity in place. An invalid quantity must not close the map or mutate a draft.
    await h.openWMSDocument({ kind: "move", from_warehouse_id: 1 });
    await h.openCellPicker("source");
    await pause();
    click('#wms-cell-content [data-plan-cell="1"]');
    await pause();
    const sourceQty = window.document.querySelector(
      "#wms-cell-content [data-plan-popup] input[type=number]",
    );
    assert.ok(sourceQty);
    assert.equal(sourceQty.max, "10");
    sourceQty.value = "11";
    click('#wms-cell-content [data-pick-stock="100"]');
    await pause();
    assert.equal(h.wms.draft.lines.length, 0);
    assert.equal($("wms-cell-dialog").open, true);
    assert.equal(sourceQty.getAttribute("aria-invalid"), "true");
    sourceQty.value = "4";
    click('#wms-cell-content [data-pick-stock="100"]');
    await pause();
    await pause();
    assert.equal(h.wms.draft.lines.length, 1);
    assert.equal(h.wms.draft.lines[0].stock_id, 100);
    assert.equal(h.wms.draft.lines[0].quantity, 4);
    assert.equal($("wms-cell-dialog").open, false);
    assert.equal($("wl-line_0_quantity").max, "10");
    // The other rows consume the same available stock; count corrections are distinct.
    h.addStockLine(stock, 6);
    assert.equal(h.lineQuantityLimit(h.wms.draft, h.wms.draft.lines[0]), 4);
    assert.throws(() => h.addStockLine(stock, 1), /остатка|больше/);
    h.wms.draft.lines[1].quantity = 7;
    assert.ok(h.validateDraft(h.wms.draft).line_0_quantity);
    assert.ok(h.validateDraft(h.wms.draft).line_1_quantity);
    assert.ok(h.quantityIssue(1.5));
    assert.ok(h.quantityIssue(-1));
    assert.ok(h.quantityIssue(NaN));
    assert.equal(h.quantityIssue(0, 0, 10), "");
    h.wms.draft.lines.length = 1;
    h.wms.draft.lines[0].quantity = 4;
    const docForm = $("wms-document-form"),
      kind = $("wd-kind");
    assert.equal(kind.disabled, true);
    h.busy(docForm, true);
    h.busy(docForm, false);
    assert.equal(
      kind.disabled,
      true,
      "busy must restore disabled route fields",
    );
    // Errors reveal an optional field and keep the user at the place to correct it.
    const advanced = docForm.querySelector(".operation-extra");
    advanced.open = false;
    h.formError(docForm, {
      message: "Основание слишком длинное",
      fields: { reference: "До 200 символов" },
    });
    assert.equal(advanced.open, true);
    assert.equal(window.document.activeElement, $("wd-reference"));
    for (const modal of window.document.querySelectorAll("dialog[open]"))
      modal.close();
    h.wms.view = "tasks";
    h.wms.taskScope = "mine";
    h.wms.taskStatus = "assigned";
    await h.renderWMS();
    assert.ok($("wms-task-filter"));
    const taskRequest = new URL(readRequests.at(-1), "http://warehouse.test");
    assert.equal(taskRequest.searchParams.get("tasks"), "true");
    assert.equal(taskRequest.searchParams.get("assigned_to"), "admin");
    assert.equal(taskRequest.searchParams.get("status"), "assigned");
    assert.equal($("wms-create-document").textContent, "Создать перемещение");
    const receiptDoc = {
      lines: [
        {
          id: 7,
          quantity: 5,
          received_quantity: 2,
          lost_quantity: 0,
          condition: "quarantine",
        },
      ],
    };
    const invalidReceipt = h.validateWMSAction("receive", receiptDoc, {
      reason: "",
      receipts: [
        { line_id: 7, quantity: 2, missing: 2, cell_id: 0, condition: "good" },
      ],
    });
    assert.ok(invalidReceipt["qty-7"]);
    assert.ok(invalidReceipt["cell-7"]);
    assert.ok(invalidReceipt["condition-7"]);
    assert.ok(invalidReceipt.reason);
    assert.equal(
      Object.keys(
        h.validateWMSAction("receive", receiptDoc, {
          reason: "",
          receipts: [
            {
              line_id: 7,
              quantity: 3,
              missing: 0,
              cell_id: 3,
              condition: "quarantine",
            },
          ],
        }),
      ).length,
      0,
    );
    const serialLine = h.stockLine(
      {
        ...stock,
        serial: "SN-1",
        details: { ...stock.details, serial_tracking: true },
      },
      1,
      "move",
    );
    assert.equal(
      h.lineQuantityLimit({ kind: "move", lines: [serialLine] }, serialLine),
      1,
    );
    const returns = h.returnLines({
      lines: [{ id: 8, quantity: 5, returned_quantity: 3 }],
    });
    assert.equal(returns[0]._returnLimit, 2);
    assert.deepEqual(
      Array.from(
        h.operationRoute({
          kind: "shipment",
          from_warehouse_id: 1,
          partner_id: 2,
        }),
      ),
      ["Склад А", "ПВЗ"],
    );
    // Empty warehouse plans must not throw from deferred event setup.
    structure.warehouses.push({ id: 9, name: "Пустой склад", active: true });
    h.wms.warehouse = 9;
    h.wms.view = "map";
    await h.loadWMS();
    await pause();
    assert.match($("wms-content").textContent, /ещё нет отделов/);
    // Invalid configuration is rejected at its field before any write request.
    await h.openConfig("cells");
    $("wc-code").value = "TEST-CELL";
    $("wc-zone_id").value = "1";
    $("wc-rack").value = "1.5";
    const configRequestCount = readRequests.length;
    submit("wms-config-form");
    await pause();
    assert.equal(readRequests.length, configRequestCount);
    assert.equal($("wc-rack").getAttribute("aria-invalid"), "true");
    $("wc-rack").value = "1";
    $("wc-climate").value = "frozen";
    $("wc-temperature_min").value = "-18";
    $("wc-temperature_max").value = "2";
    submit("wms-config-form");
    await pause();
    assert.equal($("wc-temperature_max").getAttribute("aria-invalid"), "true");
    $("wms-config-dialog").close();
    // New readiness controls cover empty, valid and cleared inputs.
    const loginSubmit = $("login-form").querySelector("[type=submit]");
    $("login-username").value = "";
    $("login-password").value = "";
    h.updateFormReadiness($("login-form"));
    assert.equal(loginSubmit.disabled, true);
    $("login-username").value = "admin";
    $("login-password").value = "password";
    h.updateFormReadiness($("login-form"));
    assert.equal(loginSubmit.disabled, false);
    $("login-password").value = "";
    h.updateFormReadiness($("login-form"));
    assert.equal(loginSubmit.disabled, true);

    h.formError($("login-form"), {message:"Неверный логин или пароль. Проверьте данные и попробуйте ещё раз."});
    $("login-password").value = "x";
    $("login-password").dispatchEvent(new window.Event("input",{bubbles:true}));
    assert.equal($("login-form").querySelector(".form-error").textContent, "");
    $("login-password").value = "";
    $("login-password").dispatchEvent(new window.Event("input",{bubbles:true}));
    $("login-password").focus();
    $("login-username").focus();
    await pause();
    h.updateFormReadiness($("login-form"));
    assert.match($("login-password-error").textContent, /Заполните/);
    assert.equal($("login-form-readiness").hidden, true);
    assert.equal($("login-form-readiness").textContent, "");
    assert.equal(loginSubmit.disabled,true);
    await h.openWMSDocument({ kind: "move", from_warehouse_id: 1 });
    await pause();
    assert.equal(
      $("wms-document-form").querySelector("[type=submit]").disabled,
      true,
    );
    const firstLine = h.addStockLine(stock, 4);
    firstLine.to_cell_id = 2;
    // Adding another source must preserve the first line and consume only its share.
    assert.equal(
      h.cellChoiceReason(structure.cells[0], { mode: "source" }),
      "",
    );
    h.addStockLine(stock, 6);
    assert.match(
      h.cellChoiceReason(structure.cells[0], { mode: "source" }),
      /выбран/,
    );
    assert.equal(h.wms.draft.lines.length, 2);
    assert.equal(h.wms.draft.lines[0].quantity, 4);
    for (const modal of window.document.querySelectorAll("dialog[open]"))
      modal.close();
    h.wms.view = "stock";
    h.wms.warehouse = 1;
    await h.loadWMS();
    await pause();
    mapStock = [stock, { ...stock, id: 101, cell_id: 2 }];
    click("#wms-content [data-stock-map]");
    await pause();
    await pause();
    assert.equal(h.wms.view, "map");
    assert.equal(h.wms.warehouse, 1);
    assert.equal(
      window.document
        .querySelector('#wms-content [data-plan-cell="1"]')
        .getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      window.document.querySelector("#wms-content [data-plan-popup]").open,
      false,
    );
    assert.equal(
      window.document
        .querySelector('#wms-content [data-plan-cell="2"]')
        .getAttribute("aria-pressed"),
      "true",
    );
    click('#wms-content [data-plan-zone="2"]');
    await pause();
    assert.equal(
      window.document
        .querySelector('#wms-content [data-plan-cell="2"]')
        .getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      window.document.querySelector("#wms-content [data-plan-popup]").open,
      false,
    );
    click("#wms-content [data-plan-overview]");
    await pause();
    click('#wms-content [data-plan-cell="1"]');
    await pause();
    assert.equal(
      window.document.querySelector("#wms-content [data-plan-popup]").open,
      true,
    );
    window.document.querySelector("#wms-content [data-plan-popup]").close();
    click('#wms-content [data-plan-zone="1"]');
    await pause();
    assert.equal(
      window.document
        .querySelector('#wms-content [data-plan-cell="1"]')
        .getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      window.document.querySelector("#wms-content [data-plan-popup]").open,
      false,
    );
    await h.loadWMS();
    await pause();
    assert.equal(
      window.document
        .querySelector('#wms-content [data-plan-cell="1"]')
        .getAttribute("aria-pressed"),
      "true",
    );
    mapStock = null;
    click("#wms-nav");
    await pause();
    await pause();
    assert.equal(h.wms.warehouse, 0);
    assert.equal(h.wms.view, "map");

    $("wms-document-dialog").close();
    await h.openWMSDocument({kind:"shipment",from_warehouse_id:2});
    await pause();
    assert.equal($("wd-partner_id").querySelector('option[value="2"]'), null);
    $("wms-document-dialog").close();
    await h.openWMSDocument({kind:"shipment",from_warehouse_id:1});
    await pause();
    assert.ok($("wd-partner_id").querySelector('option[value="2"]'));
    $("wms-document-dialog").close();
    await h.openWMSDocument({kind:"return"});
    await pause();
    await pause();
    assert.equal($("wd-source_document_id").disabled, true);
    assert.match($("wd-source_document_id-hint").textContent,/нет/i);
    assert.equal($("wms-document-form-readiness").hidden, true);
    assert.equal($("wms-document-form").querySelector("button[type=submit]").disabled, true);
    $("wms-document-dialog").close();
    // A second movement entry point appends; it must not recreate the draft.
    await h.openWMSDocument({ kind: "move", from_warehouse_id: 1 });
    h.addStockLine(stock, 2);
    // Render fields before the next operation synchronizes their values.
    await h.openCellPicker("source");
    for (const modal of window.document.querySelectorAll(".cell-popover[open]"))
      modal.close();
    $("wms-cell-dialog").close();
    await h.mapMoveFromStock(100, 1, 1, 3);
    await pause();
    assert.equal(h.wms.draft.lines.length, 2);
    assert.equal(h.wms.draft.lines[0].quantity, 2);
    assert.equal(h.wms.draft.lines[1].quantity, 3);
    const scaleOutput = window.document.querySelector(
      "#wms-cell-content [data-plan-scale]",
    );
    assert.equal(scaleOutput.textContent, "100%");
    assert.equal(
      window.document
        .querySelector("#wms-cell-content .seat-grid")
        .style.getPropertyValue("zoom"),
      "0.5",
    );
    click('#wms-cell-content [data-plan-zoom="in"]');
    assert.equal(scaleOutput.textContent, "110%");
    const result = {
      passed: true,
      scenarios: [
        "source map item and quantity",
        "cumulative stock bounds",
        "busy state restoration",
        "task filters",
        "partial receipt validation",
        "optional field error focus",
        "empty warehouse",
        "nested editor and page return",
        "product return from stock and history",
        "required route",
        "receipt",
        "posting",
        "operation selection",
        "map compatibility",
        "immediate close",
        "filters",
        "configuration",
        "partial receipt",
        "permissions",
        "errors",
        "2D map",
        "tiers",
        "zoom",
        "cell search",
        "map movement",
        "task assignment",
        "task permissions",
        "explicit seat confirmation",
        "unavailable reason",
        "ambiguous search",
        "keyboard navigation",
        "confined section scrolling",
        "confined validation focus",
        "CSP-compatible horizontal racks",
        "shared dock cell conditions",
      ],
    };
    console.log("WMS DOM checks passed:", result.scenarios.join(", "));
    return result;
  } finally {
    await window.happyDOM.close();
  }
}
module.exports = run;
if (require.main === module)
  run(require("happy-dom").Window).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
