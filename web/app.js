let currentUser = {
    token: localStorage.getItem("wh_token") || "",
    role: localStorage.getItem("wh_role") || "",
    username: localStorage.getItem("wh_username") || "", // Новое поле
    items: [],
};

const getItems = (j) => {
    if (j && j.result && j.result.items) return j.result.items;
    if (j && j.result && Array.isArray(j.result)) return j.result;
    return [];
};

const getLogs = (j) => {
    if (j && j.result && j.result.logs) return j.result.logs;
    if (j && j.result && Array.isArray(j.result)) return j.result;
    return [];
};

const getAuthData = (j) => {
    if (j && j.result && j.result.token) return j.result;
    return null;
};

async function login() {
    const username = document.getElementById("username").value.trim();
    const role = document.getElementById("role").value;

    if (!username) return alert("Введите имя пользователя");

    try {
        const res = await fetch("/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username, role }),
        });
        const d = await res.json();

        if (res.ok) {
            const authData = getAuthData(d);
            if (authData) {
                currentUser.token = authData.token;
                currentUser.role = authData.role;
                currentUser.username = authData.username || username;

                localStorage.setItem("wh_token", currentUser.token);
                localStorage.setItem("wh_role", currentUser.role);
                localStorage.setItem("wh_username", currentUser.username);

                showMainContent();
                refresh();
            }
        } else {
            alert("Ошибка входа: " + (d.error || "неверные данные"));
        }
    } catch (e) {
        alert("Ошибка сети");
    }
}

function showMainContent() {
    document.getElementById("auth-section").style.display = "none";
    document.getElementById("main-content").style.display = "block";

    const displayUser = currentUser.username
        ? currentUser.username
        : "Сотрудник";
    document.getElementById("user-info").innerText =
        `${displayUser} | Роль: ${currentUser.role.toUpperCase()}`;

    document.getElementById("admin-tools").style.display =
        currentUser.role === "viewer" ? "none" : "block";
    document.getElementById("logs-section").style.display =
        currentUser.role === "admin" ? "block" : "none";
}

function logout() {
    localStorage.clear();
    location.reload();
}

function clearFilters() {
    document.getElementById("log-from").value = "";
    document.getElementById("log-to").value = "";
    document.getElementById("log-user").value = "";
    document.getElementById("log-item-id").value = "";
    refresh();
}

async function refresh() {
    if (!currentUser.token) return;
    const h = { Authorization: `Bearer ${currentUser.token}` };

    try {
        const resI = await fetch("/items", { headers: h });
        if (resI.status === 401) return logout();

        const rawI = await resI.json();
        currentUser.items = getItems(rawI);

        const tbody = document.querySelector("#itemsTable tbody");
        if (tbody) {
            tbody.innerHTML = "";
            if (currentUser.items.length === 0) {
                tbody.innerHTML =
                    '<tr><td colspan="5" style="text-align:center">На складе пусто</td></tr>';
            }
            currentUser.items.forEach((it) => {
                const canE = currentUser.role !== "viewer",
                    canD = currentUser.role === "admin";
                const id = it.id || it.ID,
                    name = it.name || it.Name,
                    qty = it.quantity ?? it.Quantity,
                    price = it.price ?? it.Price;

                tbody.innerHTML += `<tr>
                    <td>#${id}</td>
                    <td><b>${name}</b></td>
                    <td><span style="font-size:16px; font-weight:bold">${qty}</span> 
                        ${
                            canE
                                ? `<button onclick="updateQty(${id}, ${qty + 1})" style="background:#2ecc71; padding:4px 8px; margin-left:10px;">+</button>
                        <button onclick="updateQty(${id}, ${qty - 1})" style="background:#e74c3c; padding:4px 8px;">-</button>`
                                : ""
                        }
                    </td>
                    <td>${price.toLocaleString()} ₽</td>
                    <td>
                        ${canE ? `<button class="btn-outline" onclick="openEditModal(${id})" style="background:#f39c12; color:white; border:none; padding:5px 10px; border-radius:4px; cursor:pointer">Правка</button>` : ""}
                        ${canD ? `<button class="btn-danger" onclick="deleteItem(${id})" style="margin-left:5px; padding:5px 10px; border-radius:4px; border:none; color:white; cursor:pointer">Удалить</button>` : ""}
                    </td>
                </tr>`;
            });
        }

        if (currentUser.role === "admin") {
            const q = new URLSearchParams({
                from: document.getElementById("log-from").value,
                to: document.getElementById("log-to").value,
                user: document.getElementById("log-user").value,
                item_id: document.getElementById("log-item-id").value,
            }).toString();

            const resL = await fetch(`/items/logs?${q}`, { headers: h });
            const rawL = await resL.json();
            const logs = getLogs(rawL);

            const lbody = document.querySelector("#logsTable tbody");
            if (lbody) {
                lbody.innerHTML = "";
                if (logs.length === 0) {
                    lbody.innerHTML =
                        '<tr><td colspan="5" style="text-align:center">История пуста</td></tr>';
                }
                logs.forEach((l) => {
                    const old = l.old_data || l.OldData || {},
                        n = l.new_data || l.NewData || {};
                    let diff = "";

                    if (l.action === "UPDATE") {
                        const oN = old.name || old.Name,
                            nN = n.name || n.Name;
                        const oQ = old.quantity ?? old.Quantity,
                            nQ = n.quantity ?? n.Quantity;
                        const oP = old.price ?? old.Price,
                            nP = n.price ?? n.Price;

                        if (oN !== nN)
                            diff += `Имя: <del>${oN}</del> → <ins>${nN}</ins><br>`;
                        if (oQ !== nQ)
                            diff += `Кол-во: <del>${oQ}</del> → <ins style="color:${nQ > oQ ? "green" : "red"}">${nQ}</ins><br>`;
                        if (oP !== nP)
                            diff += `Цена: <del>${oP}</del> → <ins>${nP}</ins>`;
                        if (!diff) diff = `Обновлено без изменений`;
                    } else if (l.action === "INSERT") {
                        diff = `Принято: <b>${n.quantity ?? n.Quantity} шт.</b> по ${n.price ?? n.Price} ₽`;
                    } else if (l.action === "DELETE") {
                        diff = `Удалено со склада (было ${old.quantity ?? old.Quantity} шт.)`;
                    }

                    const dateStr = new Date(l.changed_at).toLocaleString(
                        "ru-RU",
                    );

                    lbody.innerHTML += `<tr>
                        <td><b>${n.name || old.name || n.Name || old.Name || "---"}</b> <small>(#${l.item_id})</small></td>
                        <td><span class="badge badge-${l.action.toLowerCase()}">${l.action}</span></td>
                        <td><i>${l.changed_by}</i></td>
                        <td style="white-space:nowrap; font-size:12px">${dateStr}</td>
                        <td><div class="log-detail">${diff}</div></td>
                    </tr>`;
                });
            }
        }
    } catch (e) {
        console.error("Refresh UI error:", e);
    }
}

async function addItem() {
    const nEl = document.getElementById("name"),
        qEl = document.getElementById("qty"),
        pEl = document.getElementById("price");

    if (nEl.value.trim() === "" || qEl.value === "" || pEl.value === "") {
        return alert("Все поля должны быть заполнены");
    }

    const payload = {
        name: nEl.value.trim(),
        quantity: parseInt(qEl.value),
        price: parseFloat(pEl.value),
    };

    const res = await fetch("/items", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${currentUser.token}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
    });

    if (res.ok) {
        nEl.value = "";
        qEl.value = "0";
        pEl.value = "";
        refresh();
    } else {
        const e = await res.json();
        alert(e.error || "Ошибка сервера");
    }
}

async function updateQty(id, q) {
    if (q < 0) return alert("Меньше 0 нельзя");
    const it = currentUser.items.find((i) => (i.id || i.ID) === id);
    if (!it) return;

    await fetch(`/items/${id}`, {
        method: "PUT",
        headers: {
            Authorization: `Bearer ${currentUser.token}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            id: id,
            name: it.name || it.Name,
            price: it.price || it.Price,
            quantity: q,
        }),
    });
    refresh();
}

async function deleteItem(id) {
    if (confirm("Удалить товар?")) {
        await fetch(`/items/${id}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${currentUser.token}` },
        });
        refresh();
    }
}

function openEditModal(id) {
    const it = currentUser.items.find((i) => (i.id || i.ID) === id);
    document.getElementById("edit-id").value = id;
    document.getElementById("edit-name").value = it.name || it.Name;
    document.getElementById("edit-qty").value = it.quantity ?? it.Quantity;
    document.getElementById("edit-price").value = it.price ?? it.Price;
    document.getElementById("edit-modal").style.display = "flex";
}

function closeEditModal() {
    document.getElementById("edit-modal").style.display = "none";
}

async function saveEdit() {
    const id = +document.getElementById("edit-id").value;
    const nameEl = document.getElementById("edit-name");
    const qtyEl = document.getElementById("edit-qty");
    const priceEl = document.getElementById("edit-price");

    if (nameEl.value.trim() === "") return alert("Введите название товара");
    if (qtyEl.value === "") return alert("Количество должно быть числом");
    if (priceEl.value === "") return alert("Цена должна быть числом");

    const payload = {
        id: id,
        name: nameEl.value.trim(),
        price: parseFloat(priceEl.value),
        quantity: parseInt(qtyEl.value),
    };

    const res = await fetch(`/items/${id}`, {
        method: "PUT",
        headers: {
            Authorization: `Bearer ${currentUser.token}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
    });

    if (res.ok) {
        closeEditModal();
        refresh();
    } else {
        const e = await res.json();
        alert(e.error || "Ошибка сервера");
    }
}

document.addEventListener("DOMContentLoaded", () => {
    if (currentUser.token) {
        showMainContent();
        refresh();
    }
});
