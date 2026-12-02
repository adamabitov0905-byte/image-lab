# Заметки для ИИ-агента

## Стек
- Electron 33 (Chromium 130), без фреймворков и сборщика: обычные script-теги.
- Рендерер — ванильный JS, глобальные функции, без модулей.
- GIF: библиотека gifenc (dist/gifenc.esm.js, обёрнута в IIFE -> window.GifEnc).
- Android: один Activity с WebView, JS-мост AndroidBridge.

## Точки входа
- main.js: createWindow, ipcMain.handle('open-dialog' | 'read-paths' | 'save-file' | 'selftest-done').
- preload.js: contextBridge.exposeInMainWorld('api', ...).
- renderer.js: state (глобальный объект), renderList, selectFile, loadSingle, loadCompare,
  applyTransform, applyFps, toSvg, savePng, buildGif.

## Важные ограничения
- Глобальные имена: contextBridge создаёт window.api, поэтому локальную переменную
  нельзя называть api (переименована в bridge).
- gifenc.global.js минифицирован и объявляет глобальную $, поэтому обёрнут в IIFE.
  При обновлении библиотеки повторить обёртку и присвоение window.GifEnc.
- Картинки хранятся как data URL внутри state.files[i].dataUrl.
- Позиционирование: у img задаются width/height = natural * zoom, transform
  translate(-50%,-50%) translate(pan) rotate(...) scaleX(flip).

## Как менять
- Новые кнопки: index.html -> .panel-foot или .tools, обработчик в конце renderer.js.
- Новые свойства: функция renderProps, массив rows.
- GIF: parseGifInfo (только чтение), decodeGifFrames (ImageDecoder), applyFps (перекодирование).
- Векторизация: traceLayer (обход границ), rdpOpen/simplifyLoop, toSvg.

## Проверка после правок
1. node --check renderer.js
2. npx electron . --selftest --files <png> <svg> <gif>
3. npx electron . --smoke --files <png> <gif> и посмотреть smoke.png
4. Сборка: npx electron-builder --win nsis --x64

## Android
- android/java/com/imagelab/app/MainActivity.java — WebView, выбор файлов (onShowFileChooser),
  сохранение в Загрузки через MediaStore (Bridge.saveFile).
- assets/www — копия index.html, styles.css, renderer.js, gifenc.global.js.
- Сборка: javac (JAVA_HOME) -> d8 -> aapt2 compile/link -> добавить classes.dex ->
  zipalign -> apksigner sign. Пути с обратными слэшами внутри APK недопустимы: перепаковывать.