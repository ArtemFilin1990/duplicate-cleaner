# Duplicate Cleaner для Google Диска

Безопасный поиск, проверка и удаление дубликатов файлов на Google Диске. Чистая статика
(`index.html` + `core.js`), без бэкенда и сборки. Подключение к Диску — по официальному
протоколу OAuth (Google Identity Services). Access-токен живёт только в памяти вкладки.

🔗 **Демо/прод:** `https://artemfilin1990.github.io/duplicate-cleaner/`

## Возможности
- ⚡ Сканирование Диска через Drive API (пагинация, индикатор прогресса).
- 📂 Группировка дубликатов: по **содержимому (md5-хеш)** — по умолчанию, либо по имени+размеру / имени / размеру.
- 🔍 Инспектор файла: миниатюра, полный путь, даты, размер, точный MIME-тип, прямая ссылка в Диск.
- 🎯 Фильтры по категориям (изображения, видео, аудио, архивы, документы, код) и диапазону размера.
- 🧠 Умные правила автовыбора: оставить самый новый / старый / большой файл в группе.
- 🚀 Пакетное удаление через Google Drive **Batch API**. По умолчанию — **в Корзину** (обратимо),
  с опцией безвозвратного удаления. Защита: последний файл в группе никогда не удаляется.
- 🎬 **Демо-режим** (кнопка «Демо») — посмотреть всю логику на синтетических данных без входа в Google.

## Структура
```
duplicate-cleaner/
  index.html                # UI и слой приложения (OAuth, Drive API, рендеринг)
  core.js                   # чистый движок дедупликации (без DOM) — общий для UI и тестов
  test/dedup.test.js        # автотесты движка (node --test)
  .github/workflows/        # (опционально) CI-деплой на GitHub Pages
  README.md
  docs/superpowers/specs/2026-06-23-duplicate-cleaner-design.md
```
> ⚠️ `index.html` и `core.js` всегда деплоятся **вместе**.

## Тесты
```bash
npm test          # = node --test
```
Проверяют группировку (хеш / имя+размер / имя / размер), fallback для Google-документов,
исключение файлов без размера, фильтры, авто-правила, защиту от полного удаления группы и
разбор multipart-ответа Drive Batch API.

## Локальный запуск
OAuth требует «авторизованного источника», поэтому файл нельзя открыть как `file://`.
```bash
cd duplicate-cleaner
python -m http.server 8000        # или: npx serve -l 8000
```
Откройте `http://localhost:8000` (для входа в Google добавьте этот origin — см. ниже).
Кнопка **«Демо»** работает и без сервера/входа.

## Настройка Google Cloud (OAuth)
1. https://console.cloud.google.com → проект → включите **Google Drive API**.
2. **OAuth consent screen** → **External** → в **Test users** добавьте свой аккаунт
   (режим *Testing* — без верификации Google, до 100 тест-пользователей).
3. **Credentials → OAuth client ID → Web application**.
4. В **Authorized JavaScript origins** добавьте источники, с которых открываете приложение:
   - локально: `http://localhost:8000`
   - прод (GitHub Pages): `https://artemfilin1990.github.io`
5. Скопируйте **Client ID** (`…apps.googleusercontent.com`) и вставьте его на стартовом экране.

Запрашиваемый scope: `https://www.googleapis.com/auth/drive`.

## Деплой на GitHub Pages
Репозиторий — чистая статика, файлы в корне. Два способа:

**A. Deploy from a branch (просто, без CI):**
1. Запушить в `main`.
2. **Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)`**.
3. Сайт: `https://artemfilin1990.github.io/duplicate-cleaner/`.
Файл `.nojekyll` отключает обработку Jekyll.

**B. GitHub Actions (с гейтом по тестам):**
- Workflow `.github/workflows/deploy-pages.yml` гоняет `node --test`, затем публикует на Pages.
- Включить: **Settings → Pages → Source: GitHub Actions**.
- ⚠️ Для пуша файлов в `.github/workflows/` токен/аккаунт должен иметь право **Workflows**.

После деплоя добавьте прод-origin `https://artemfilin1990.github.io` в Authorized JavaScript origins.

## Безопасность
- Удаление по умолчанию — в **Корзину** (восстановимо ~30 дней). «Навсегда» — отдельный тумблер с подтверждением.
- В каждой группе всегда остаётся минимум один файл.
- Никаких серверов и секретов в репозитории: токен не сохраняется, Client ID хранится только в localStorage браузера пользователя.
