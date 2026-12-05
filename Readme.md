# wms_app

Складской учёт на Go, Gin и PostgreSQL. В браузере доступны каталог товаров с фотографиями, карта складов и ячеек, остатки по партиям и владельцам, приёмка, перемещения, отгрузка, возвраты и инвентаризация. Администратор ведёт справочники и учётные записи, кладовщик проводит операции, наблюдатель просматривает данные.

## Запуск

1. Для первого запуска скопируйте `.env.example` в `.env`.
2. Укажите `APP_ADMIN_USERNAME` и временный `APP_ADMIN_PASSWORD` длиной от 12 символов до 72 байт. При первом входе приложение предложит сменить пароль.
3. Выполните `docker compose up --build -d` и откройте [localhost:8080](http://localhost:8080).

PostgreSQL создаёт таблицы, ограничения и журнал аудита из [db/schema.sql](db/schema.sql) при инициализации тома `wms_app_data`. Затем сервис `seed` создаёт три склада, ячейки, контрагентов, товары и проведённые приёмки. API запускается после успешного наполнения. Повторный запуск генератора использует коды существующих объектов и номера поступлений, поэтому расходованные остатки сохраняются.

`docker compose down` сохраняет данные. Для сброса к демонстрационному набору выполните `docker compose down -v`, затем `docker compose up --build -d`. Сброс удаляет все данные тома этого проекта, включая учётные записи.

## Локальная разработка

Для запуска Go на хосте укажите в `.env` адрес и опубликованный порт PostgreSQL. `APP_HTTP_ADDR` задаёт порт HTTP-сервера. Для HTTPS установите `APP_COOKIE_SECURE=true`.

```sh
docker compose up -d --wait db
go run ./cmd/seed-demo
go run ./cmd/app
```

## Проверки

```sh
go test ./...
WAREHOUSE_TEST_DSN='postgres://postgres:password@localhost:5432/warehouse_test?sslmode=disable' go test -race ./...
```

Интеграционные тесты создают временную схему в указанной PostgreSQL и удаляют её по завершении. Для проверки веб-интерфейса требуется Node.js 22.12+.

```sh
npm install --prefix /tmp/warehouse-ui-check happy-dom@21.0.4
NODE_PATH=/tmp/warehouse-ui-check/node_modules node web/tests/wms-ui.cjs
```

## API

Ответ успеха: `{"status":200,"result":{...}}`, фактический HTTP-статус соответствует `status`. Ошибка: `{"error":"...","fields":{"имя_поля":"..."}}`; `fields` присутствует при ошибках полей.

| Метод | Путь | Назначение |
|---|---|---|
| POST | `/login` | `{username,password}`, устанавливает cookie, возвращает профиль |
| GET | `/auth/me` | Текущий профиль, в том числе `must_change_password` |
| POST | `/auth/logout` | Отзыв текущего сеанса |
| POST | `/auth/password` | `{current_password,new_password}`, отзыв всех сеансов |
| GET | `/product-categories` | Категории и схемы атрибутов (`key`, `label`, `type`, `required`, `options`) |
| GET | `/users` | Список сотрудников, только администратор |
| POST | `/users` | `{username,name,role,password}`, только администратор |
| PATCH | `/users/:id` | `{name,role,active,password?}`, только администратор; пустой пароль сохраняет прежний |
| GET | `/items` | `{items,total,page,limit}`; параметры `q`, `category`, `status`, `sort`, `page`, `limit` |
| GET | `/items/:id` | Полная карточка в `result.item` |
| GET | `/items/:id/images/:image` | Файл фотографии с правильным Content-Type |
| POST | `/items` | Добавить товар, администратор/кладовщик |
| PUT | `/items/:id` | Сохранить полную карточку с актуальной `version`, администратор/кладовщик |
| DELETE | `/items/:id` | Совместимый маршрут архивирования без удаления, администратор |
| GET | `/items/logs` | Журнал товаров, администратор; фильтры `from`, `to`, `user`, `action`, `item_id` |

Для запросов используйте cookie из `/login`. При обязательной смене пароля доступны только профиль, смена пароля и выход.

Карточка передаёт общие поля на верхнем уровне, логистику в `details`, атрибуты в `characteristics`. `images` содержит упорядоченный полный набор изображений: `{id}` для уже сохранённых или `{data}` с base64/data URL для новых. Отсутствующие в массиве старые фото удаляются после успешного сохранения. При создании `id`, `sku`, `version` и даты назначает сервер; `quantity` должен быть равен нулю. При обновлении `quantity` и `sku` не меняются. Ошибки полей возвращают 422, занятый штрихкод и конфликт версии — 409. Допустимые сортировки: `updated`, `name`, `price_asc`, `price_desc`; размер страницы — 1–100 (по умолчанию 24).

### API складского учёта

Все маршруты требуют действующего сеанса и выполненной смены временного пароля.

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/wms/structure` | Склады, контрагенты, зоны и ячейки с текущей загрузкой |
| GET | `/wms/workers`, `/wms/sellers` | Справочники исполнителей и продавцов |
| DELETE | `/wms/warehouses/:id` | Удалить пустой склад без истории операций |
| GET | `/wms/summary` | Сводные показатели |
| POST / PUT | `/wms/configuration/:entity` / `/wms/configuration/:entity/:id` | Создать / изменить `warehouses`, `zones`, `cells`, `partners`; только администратор |
| GET | `/wms/stock` | `{stock,total,page,limit}`; фильтры `warehouse_id`, `cell_id`, `item_id`, `condition`, `q`, `available`, `page`, `limit` |
| GET | `/wms/stock/:id/history` | До 200 последних движений позиции остатка |
| GET | `/wms/documents` | `{documents,total,page,limit}`; фильтры `warehouse_id`, `kind`, `status`, `q`, `page`, `limit` |
| GET | `/wms/documents/:id` | Документ со строками и историей |
| POST / PUT | `/wms/documents` / `/wms/documents/:id` | Сохранить черновик; при обновлении нужна актуальная `version` |
| POST | `/wms/documents/:id/:action` | Переход состояния: `post`, `reserve`, `unreserve`, `ship`, `receive`, `deliver`, `cancel`, `assign`, `complete`, `reject` |

Размер страницы складских списков по умолчанию 50, максимум 200. В документе от 1 до 100 строк. Для приёмки строка содержит `item_id`, `quantity`, `to_cell_id`, `condition`, `lot_number`, `serial`, `manufactured_on`, `expires_on`; для расхода/перемещения — `stock_id`, `quantity`, при необходимости `to_cell_id`. В инвентаризации `quantity` — фактическое количество; учётный остаток и версия фиксируются сервером. Для возврата из ПВЗ передайте `source_document_id`, а в строках — `source_line_id`. При повторном редактировании черновика идентификаторы его строк могут измениться.

Действия принимают `{version,request_key,reason?}`. Межскладская приёмка дополнительно принимает `receipts:[{line_id,cell_id,quantity,missing,condition}]`. `quantity` и `missing` — добавляемые количества этой приёмки, а не накопленные итоги. Сохраните один `request_key` для повторов одного и того же действия после сетевого сбоя. При изменении содержимого уже исполненного запроса с тем же ключом сервер вернёт конфликт.
