import { TTARCH2Reader, inspectLuaBytes } from "./src/ttarch2-reader.js";

(function () {
  "use strict";

  const clone = (value) => JSON.parse(JSON.stringify(value));

  const STORAGE_KEY = "twd-ua-localization-v2";
  const LEGACY_STORAGE_KEY = "twd-ua-localization-v1";
  const GLOSSARY_KEY = "twd-ua-glossary-v1";
  const STATUS = {
    draft: { label: "Чернетка", className: "status-draft" },
    review: { label: "На перевірці", className: "status-review" },
    approved: { label: "Затверджено", className: "status-approved" },
    issue: { label: "Уточнення", className: "status-issue" }
  };
  const DEMO_ENTRIES = [
    { id: "demo-001", sourceFile: "demo/WalkingDead101-demo.tsv", speaker: "Приклад персонажа", source: "This is a sample line for the translation workspace.", translation: "Це приклад репліки для перекладацького робочого простору.", season: "1", episode: "01", status: "approved", note: "Демонстраційний запис." },
    { id: "demo-002", sourceFile: "demo/WalkingDead101-demo.tsv", speaker: "Приклад персонажа", source: "We should check the road before we move on.", translation: "Перш ніж рушати далі, треба перевірити дорогу.", season: "1", episode: "01", status: "review", note: "Приклад редакторського статусу." },
    { id: "demo-003", sourceFile: "demo/WalkingDead101-demo.tsv", speaker: "Другий приклад", source: "I do not know what happens next.", translation: "Я не знаю, що буде далі.", season: "1", episode: "01", status: "draft", note: "" },
    { id: "demo-004", sourceFile: "demo/WalkingDead201-demo.tsv", speaker: "Другий приклад", source: "Please, give me a moment.", translation: "", season: "2", episode: "01", status: "draft", note: "Переклад ще не готовий." },
    { id: "demo-005", sourceFile: "demo/WalkingDead302-demo.tsv", speaker: "Приклад персонажа", source: "That name needs to be checked in the glossary.", translation: "Цю назву потрібно звірити з глосарієм.", season: "3", episode: "02", status: "issue", note: "Перевірити термінологію." },
    { id: "demo-006", sourceFile: "demo/WalkingDead401-demo.tsv", speaker: "Другий приклад", source: "The next section is ready for review.", translation: "Наступний розділ готовий до перевірки.", season: "4", episode: "01", status: "review", note: "" }
  ].map((entry) => ({ ...entry, baseTranslation: entry.translation, baseStatus: entry.status, baseNote: entry.note }));
  const DEMO_GLOSSARY = [
    { source: "Example term", translation: "Приклад терміна", note: "Демонстраційний запис, замінити термінологією проєкту." },
    { source: "Another example", translation: "Ще один приклад", note: "Погоджений відповідник для демонстрації таблиці." }
  ];

  let entries = clone(DEMO_ENTRIES);
  let glossary = clone(DEMO_GLOSSARY);
  let glossaryBaseline = clone(DEMO_GLOSSARY);
  let selectedKey = entries[0] ? entryKey(entries[0]) : null;
  let isDemo = true;
  let hasSavedWorkspace = false;
  let activeTermIndex = null;
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);
  const escapeHtml = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const normalizeStatus = (value) => STATUS[value] ? value : "draft";
  const seasonLabel = (season) => ({ "1": "Сезон 1", "2": "Сезон 2", "3": "Сезон 3", "4": "Сезон 4", m: "Michonne", ui: "Меню та інтерфейс" }[String(season)] || "Без сезону");
  const countLabel = (count, one, few, many) => {
    const n = Math.abs(count) % 100;
    const last = n % 10;
    if (n > 10 && n < 20) return `${count} ${many}`;
    if (last > 1 && last < 5) return `${count} ${few}`;
    if (last === 1) return `${count} ${one}`;
    return `${count} ${many}`;
  };

  function entryKey(entry) {
    return `${encodeURIComponent(String(entry.sourceFile || "unknown.tsv"))}::${encodeURIComponent(String(entry.id))}`;
  }

  function normalizeEntry(entry) {
    const translation = String(entry.translation == null ? entry.actorSpeechTranslation || "" : entry.translation);
    const status = normalizeStatus(entry.status || "draft");
    const note = String(entry.note || "");
    return {
      id: String(entry.id == null ? entry.strNumber == null ? "" : entry.strNumber : entry.id),
      sourceFile: String(entry.sourceFile || entry.file || "legacy-import.tsv"),
      speaker: String(entry.speaker == null ? entry.actorName || "" : entry.speaker),
      source: String(entry.source == null ? entry.actorSpeechOriginal || "" : entry.source),
      translation,
      season: String(entry.season || ""),
      episode: String(entry.episode || ""),
      status,
      note,
      baseTranslation: String(entry.baseTranslation == null ? translation : entry.baseTranslation),
      baseStatus: normalizeStatus(entry.baseStatus || status),
      baseNote: String(entry.baseNote == null ? note : entry.baseNote)
    };
  }

  function isChanged(entry) {
    return entry.translation !== entry.baseTranslation || entry.status !== entry.baseStatus || entry.note !== entry.baseNote;
  }

  function loadSaved() {
    try {
      let saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) saved = localStorage.getItem(LEGACY_STORAGE_KEY);
      let parsed = null;
      if (saved) {
        parsed = JSON.parse(saved);
        if (parsed && Array.isArray(parsed.entries)) {
          entries = parsed.entries.map(normalizeEntry);
          selectedKey = entries[0] ? entryKey(entries[0]) : null;
          isDemo = parsed.isDemo !== false;
          hasSavedWorkspace = true;
        }
      }
      const savedGlossary = localStorage.getItem(GLOSSARY_KEY);
      if (savedGlossary) {
        const parsedGlossary = JSON.parse(savedGlossary);
        if (Array.isArray(parsedGlossary)) glossary = parsedGlossary;
      } else if (parsed && Array.isArray(parsed.glossary)) {
        glossary = parsed.glossary;
      }
      glossaryBaseline = parsed && Array.isArray(parsed.glossaryBaseline) ? parsed.glossaryBaseline : clone(glossary);
    } catch (error) {
      console.warn("Не вдалося прочитати локальні дані:", error);
      showToast("Не вдалося прочитати збережені дані. Імпортуйте резервну копію JSON.");
    }
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 2, savedAt: new Date().toISOString(), isDemo, entries, glossary, glossaryBaseline }));
      localStorage.setItem(GLOSSARY_KEY, JSON.stringify(glossary));
      hasSavedWorkspace = true;
      const indicator = $("save-indicator");
      if (indicator) indicator.innerHTML = '<span class="state-dot"></span> Збережено локально';
      return true;
    } catch (error) {
      const indicator = $("save-indicator");
      if (indicator) indicator.textContent = "Помилка збереження";
      showToast("Браузер не зміг зберегти дані. Завантажте резервну копію JSON.");
      return false;
    }
  }

  function showToast(message) {
    const toast = $("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("visible"), 3500);
  }

  function downloadFile(filename, content, type) {
    const blob = new Blob(["\ufeff", content], { type: type || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  function decodeEscapes(value) {
    return String(value == null ? "" : value).replace(/\\r/g, "\r").replace(/\\n/g, "\n").replace(/\\t/g, "\t");
  }

  function encodeEscapes(value) {
    return String(value == null ? "" : value).replace(/\r\n/g, "\\r\\n").replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t");
  }

  function inferFileContext(filename) {
    const name = String(filename || "").replace(/\.[^.]+$/, "");
    const episode = name.match(/WalkingDead([1-4])(\d{2})/i);
    if (episode) return { season: episode[1], episode: episode[2] };
    if (/SeasonM|WalkingDeadM/i.test(name)) return { season: "m", episode: "" };
    if (/UISeason|MenuSeason|ProjectSeason|\bUI\b|\bMenu\b|\bBoot\b/i.test(name)) return { season: "ui", episode: "" };
    return { season: "", episode: "" };
  }

  function parseTSV(content, filename) {
    const sourceFile = String(filename || "imported.tsv").replace(/\\/g, "/");
    const context = inferFileContext(sourceFile);
    const lines = String(content).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const result = [];
    const seen = new Set();
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      const cells = lines[i].split("\t");
      if (cells.length !== 3 && cells.length !== 4) {
        throw new Error(`${sourceFile}, рядок ${i + 1}: очікується 3 або 4 колонки, отримано ${cells.length}.`);
      }
      const id = cells[0].trim();
      if (!id) throw new Error(`${sourceFile}, рядок ${i + 1}: відсутній ID репліки.`);
      if (seen.has(id)) throw new Error(`${sourceFile}, рядок ${i + 1}: повторний ID ${id}. Файл не імпортовано.`);
      seen.add(id);
      const translation = cells.length === 4 ? decodeEscapes(cells[3]) : "";
      result.push({
        id,
        sourceFile,
        speaker: decodeEscapes(cells[1]),
        source: decodeEscapes(cells[2]),
        translation,
        season: context.season,
        episode: context.episode,
        status: "draft",
        note: "",
        baseTranslation: translation,
        baseStatus: "draft",
        baseNote: ""
      });
    }
    if (!result.length) throw new Error(`${sourceFile}: не знайдено жодного запису.`);
    return result;
  }

  function parseJSON(content) {
    const parsed = JSON.parse(String(content).replace(/^\uFEFF/, ""));
    const source = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.entries) ? parsed.entries : parsed && Array.isArray(parsed.changes) ? parsed.changes : null;
    if (!source) throw new Error("JSON має містити масив entries або changes.");
    if (!source.length && !(parsed && !Array.isArray(parsed) && Array.isArray(parsed.glossary))) throw new Error("У JSON немає записів або змін глосарія.");
    const normalized = source.map((item) => normalizeEntry({ ...item, sourceFile: item.sourceFile || item.resource || "contribution.tsv" }));
    return {
      entries: normalized,
      glossary: parsed && !Array.isArray(parsed) && Array.isArray(parsed.glossary) ? parsed.glossary : null,
      glossaryBaseline: parsed && !Array.isArray(parsed) && Array.isArray(parsed.glossaryBaseline) ? parsed.glossaryBaseline : null,
      replaceTranslations: Boolean(parsed && parsed.type === "twd-ua-contribution")
    };
  }

  function mergeEntries(incoming, replaceTranslations) {
    const byKey = new Map(entries.map((entry) => [entryKey(entry), entry]));
    let added = 0;
    let updated = 0;
    incoming.forEach((newEntry) => {
      const key = entryKey(newEntry);
      const existing = byKey.get(key);
      if (existing) {
        if (newEntry.speaker) existing.speaker = newEntry.speaker;
        if (newEntry.source) existing.source = newEntry.source;
        if (replaceTranslations || newEntry.translation.trim()) existing.translation = newEntry.translation;
        if (newEntry.season) existing.season = newEntry.season;
        if (newEntry.episode) existing.episode = newEntry.episode;
        if (replaceTranslations) {
          existing.status = newEntry.status;
          existing.note = newEntry.note;
        } else if (!existing.note && newEntry.note) {
          existing.note = newEntry.note;
        }
        updated++;
      } else {
        byKey.set(key, normalizeEntry(newEntry));
        added++;
      }
    });
    entries = Array.from(byKey.values());
    isDemo = false;
    selectedKey = incoming[0] ? entryKey(incoming[0]) : selectedKey;
    persist();
    renderAll();
    showToast(`Імпорт завершено: ${added} нових, ${updated} оновлено. Записи зіставляються за файлом ресурсу та ID.`);
  }

  function currentPayload() {
    return {
      project: "The Walking Dead: The Telltale Definitive Series — Ukrainian fan localization",
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      entries,
      glossary,
      glossaryBaseline
    };
  }

  function exportJSON() {
    downloadFile("walking-dead-ua-backup.json", JSON.stringify(currentPayload(), null, 2), "application/json;charset=utf-8");
    showToast("Повну резервну копію JSON завантажено.");
  }

  function getCurrent() {
    return entries.find((entry) => entryKey(entry) === selectedKey) || null;
  }

  function safeTSVPath(sourceFile) {
    let path = String(sourceFile || "resource").replace(/\\/g, "/");
    path = path.split("/").filter((part) => part && part !== "." && part !== "..").join("/");
    if (!path) path = "resource";
    path = path.replace(/\.[^.]+$/, "") + ".tsv";
    return path;
  }

  function entriesToTSV(resourceEntries) {
    return resourceEntries.map((entry) => [entry.id, entry.speaker, entry.source, entry.translation].map(encodeEscapes).join("\t")).join("\r\n") + "\r\n";
  }

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= bytes[i];
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xEDB88320 : 0);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function zipStored(files) {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let localOffset = 0;
    const dosTime = 0;
    const dosDate = ((2026 - 1980) << 9) | (12 << 5) | 11;

    files.forEach((file) => {
      const nameBytes = encoder.encode(file.name);
      const data = encoder.encode(file.content);
      const crc = crc32(data);
      const local = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034B50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      local.set(nameBytes, 30);
      localParts.push(local, data);

      const central = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014B50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, localOffset, true);
      central.set(nameBytes, 46);
      centralParts.push(central);
      localOffset += local.length + data.length;
    });

    const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054B50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, localOffset, true);
    ev.setUint16(20, 0, true);
    return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
  }

  function downloadTSVArchive() {
    if (!entries.length) {
      showToast("Спершу імпортуйте тексти з TTG-Tools.");
      return;
    }
    const groups = new Map();
    entries.forEach((entry) => {
      const name = safeTSVPath(entry.sourceFile);
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(entry);
    });
    const files = Array.from(groups.entries()).map(([name, group]) => ({ name, content: entriesToTSV(group) }));
    if (files.length === 1) {
      downloadFile(files[0].name.split("/").pop(), files[0].content, "text/tab-separated-values;charset=utf-8");
    } else {
      const blob = zipStored(files);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "walking-dead-ua-ttg-resources.zip";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    }
    showToast(`Підготовлено ${files.length} TSV-файл(ів), згрупованих за початковими ресурсами.`);
  }

  function exportContribution() {
    const changed = entries.filter(isChanged);
    const glossaryChanged = JSON.stringify(glossary) !== JSON.stringify(glossaryBaseline);
    if (!changed.length && !glossaryChanged) {
      showToast("Змін ще немає. Відредагуйте переклад, статус, примітку або глосарій.");
      return;
    }
    const changes = changed.map((entry) => ({
      id: entry.id,
      sourceFile: entry.sourceFile,
      speaker: entry.speaker,
      source: entry.source,
      baseTranslation: entry.baseTranslation,
      translation: entry.translation,
      status: entry.status,
      note: entry.note
    }));
    const payload = {
      type: "twd-ua-contribution",
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      summary: { changedEntries: changes.length, resourceFiles: new Set(changes.map((item) => item.sourceFile)).size, glossaryChanged },
      changes,
      ...(glossaryChanged ? { glossary, glossaryBaseline } : {})
    };
    downloadFile("twd-ua-contribution.json", JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
    showToast(`Внесок підготовлено: ${changes.length} змінених реплік${glossaryChanged ? " і глосарій" : ""}.`);
  }

  function filteredEntries() {
    const query = $("search-input").value.trim().toLocaleLowerCase("uk");
    const status = $("status-filter").value;
    const season = $("season-filter").value;
    const resource = $("source-filter").value;
    return entries.filter((entry) => {
      const translated = entry.translation.trim().length > 0;
      const matchesStatus = status === "all" || (status === "empty" ? !translated : entry.status === status);
      const matchesSeason = season === "all" || entry.season === season;
      const matchesResource = resource === "all" || entry.sourceFile === resource;
      const haystack = `${entry.id} ${entry.sourceFile} ${entry.speaker} ${entry.source} ${entry.translation} ${entry.note}`.toLocaleLowerCase("uk");
      return matchesStatus && matchesSeason && matchesResource && (!query || haystack.includes(query));
    });
  }

  function renderSourceFilter() {
    const select = $("source-filter");
    const previous = select.value;
    const resources = Array.from(new Set(entries.map((entry) => entry.sourceFile))).sort((a, b) => a.localeCompare(b, "uk"));
    select.innerHTML = '<option value="all">Усі файли ресурсів</option>' + resources.map((file) => `<option value="${escapeHtml(file)}">${escapeHtml(file)}</option>`).join("");
    select.value = resources.includes(previous) ? previous : "all";
  }

  function renderStats() {
    const total = entries.length;
    const translated = entries.filter((entry) => entry.translation.trim()).length;
    const approved = entries.filter((entry) => entry.status === "approved" && entry.translation.trim()).length;
    const changed = entries.filter(isChanged).length;
    const glossaryChanged = JSON.stringify(glossary) !== JSON.stringify(glossaryBaseline);
    const percent = total ? Math.round((translated / total) * 100) : 0;
    $("stat-total").textContent = total.toLocaleString("uk-UA");
    $("stat-translated").textContent = translated.toLocaleString("uk-UA");
    $("stat-approved").textContent = approved.toLocaleString("uk-UA");
    $("stat-progress").textContent = `${percent}%`;
    $("progress-fill").style.width = `${percent}%`;
    $("project-total").textContent = total.toLocaleString("uk-UA");
    $("project-percent").textContent = `${percent}%`;
    $("contribution-count").textContent = (changed + (glossaryChanged ? 1 : 0)).toLocaleString("uk-UA");
    $("contribution-summary").textContent = changed || glossaryChanged ? `${changed} змінених реплік у ${new Set(entries.filter(isChanged).map((entry) => entry.sourceFile)).size} файлах ресурсів${glossaryChanged ? "; глосарій також змінено" : ""}.` : "Змін поки немає. Відредагуйте переклад, статус, примітку або глосарій.";
    $("list-summary").textContent = isDemo ? "Демо-набір" : `${new Set(entries.map((entry) => entry.sourceFile)).size} файлів ресурсів`;
    $("demo-notice").hidden = !isDemo;
  }

  function renderEntries() {
    renderSourceFilter();
    const visible = filteredEntries();
    $("visible-count").textContent = countLabel(visible.length, "запис", "записи", "записів");
    const list = $("entries-list");
    if (!visible.length) {
      list.innerHTML = '<div class="table-empty">Нічого не знайдено. Змініть фільтри або імпортуйте інший файл.</div>';
      selectedKey = null;
    } else {
      if (!visible.some((entry) => entryKey(entry) === selectedKey)) selectedKey = entryKey(visible[0]);
      list.innerHTML = visible.map((entry) => {
        const status = entry.translation.trim() ? STATUS[entry.status] : { label: "Без перекладу", className: "status-empty" };
        const selected = entryKey(entry) === selectedKey ? " selected" : "";
        const changed = isChanged(entry) ? '<span class="entry-changed" title="Є незбережений внесок">Змінено</span>' : "";
        return `<button class="entry-item${selected}" type="button" data-entry-key="${escapeHtml(entryKey(entry))}"><span class="entry-main"><span class="entry-meta"><span class="entry-id">#${escapeHtml(entry.id)}</span><span class="entry-speaker">${escapeHtml(entry.speaker || "Без імені")}</span>${changed}</span><span class="entry-preview">${escapeHtml(entry.source || "(порожній оригінал)")}</span><span class="entry-preview translated">${escapeHtml(entry.translation || "Переклад відсутній")}</span></span><span class="status-pill ${status.className}">${status.label}</span></button>`;
      }).join("");
      list.querySelectorAll("[data-entry-key]").forEach((button) => button.addEventListener("click", () => {
        selectedKey = button.dataset.entryKey;
        renderEntries();
      }));
    }
    renderEditor();
    renderStats();
  }

  function renderEditor() {
    const entry = getCurrent();
    $("editor-empty").hidden = Boolean(entry);
    $("editor-content").hidden = !entry;
    if (!entry) return;
    $("editor-title").textContent = `Репліка #${entry.id}`;
    $("entry-id").textContent = `ID ${entry.id}`;
    $("entry-season").textContent = entry.season ? seasonLabel(entry.season) + (entry.episode ? ` · Епізод ${entry.episode}` : "") : "Сезон не визначено";
    $("entry-speaker").textContent = entry.speaker || "Персонаж не визначений";
    $("entry-source-file").textContent = entry.sourceFile;
    $("source-text").value = entry.source;
    $("translation-text").value = entry.translation;
    $("entry-status").value = normalizeStatus(entry.status);
    $("entry-note").value = entry.note;
    $("entry-save-state").textContent = isChanged(entry) ? "Є зміни для внеску" : "Зміни зберігаються автоматично";
    updateCounter();
    const visible = filteredEntries();
    const position = visible.findIndex((item) => entryKey(item) === entryKey(entry));
    $("previous-entry").disabled = position <= 0;
    $("next-entry").disabled = position < 0 || position >= visible.length - 1;
    $("mark-review-button").disabled = !entry.translation.trim();
  }

  function updateCounter() {
    const length = $("translation-text").value.length;
    $("translation-counter").textContent = countLabel(length, "символ", "символи", "символів");
    $("mark-review-button").disabled = !$("translation-text").value.trim();
  }

  function updateCurrent(field, value) {
    const entry = getCurrent();
    if (!entry) return;
    entry[field] = value;
    if (field === "translation" && value.trim() && entry.status === "approved") entry.status = "review";
    persist();
    $("entry-status").value = entry.status;
    if (field === "translation") updateCounter();
    renderEntryListOnly();
    $("entry-save-state").textContent = isChanged(entry) ? "Є зміни для внеску" : "Початкова версія відновлена";
  }

  function renderEntryListOnly() {
    const selected = selectedKey;
    const visible = filteredEntries();
    $("visible-count").textContent = countLabel(visible.length, "запис", "записи", "записів");
    const list = $("entries-list");
    if (!visible.length) {
      list.innerHTML = '<div class="table-empty">Нічого не знайдено. Змініть фільтри або імпортуйте інший файл.</div>';
    } else {
      list.innerHTML = visible.map((entry) => {
        const status = entry.translation.trim() ? STATUS[entry.status] : { label: "Без перекладу", className: "status-empty" };
        const selectedClass = entryKey(entry) === selected ? " selected" : "";
        const changed = isChanged(entry) ? '<span class="entry-changed">Змінено</span>' : "";
        return `<button class="entry-item${selectedClass}" type="button" data-entry-key="${escapeHtml(entryKey(entry))}"><span class="entry-main"><span class="entry-meta"><span class="entry-id">#${escapeHtml(entry.id)}</span><span class="entry-speaker">${escapeHtml(entry.speaker || "Без імені")}</span>${changed}</span><span class="entry-preview">${escapeHtml(entry.source || "(порожній оригінал)")}</span><span class="entry-preview translated">${escapeHtml(entry.translation || "Переклад відсутній")}</span></span><span class="status-pill ${status.className}">${status.label}</span></button>`;
      }).join("");
      list.querySelectorAll("[data-entry-key]").forEach((button) => button.addEventListener("click", () => {
        selectedKey = button.dataset.entryKey;
        renderEntries();
      }));
    }
    renderStats();
  }

  function renderGlossary() {
    const query = $("glossary-search").value.trim().toLocaleLowerCase("uk");
    const visible = glossary.map((term, index) => ({ ...term, index })).filter((term) => `${term.source} ${term.translation} ${term.note}`.toLocaleLowerCase("uk").includes(query));
    $("glossary-count").textContent = countLabel(glossary.length, "термін", "терміни", "термінів");
    $("glossary-empty").hidden = visible.length > 0;
    $("glossary-body").innerHTML = visible.map((term) => `<tr><td>${escapeHtml(term.source)}</td><td>${escapeHtml(term.translation)}</td><td>${escapeHtml(term.note || "—")}</td><td><button class="text-button" type="button" data-edit-term="${term.index}">Змінити</button> <button class="text-button" type="button" data-delete-term="${term.index}">Видалити</button></td></tr>`).join("");
    $("glossary-body").querySelectorAll("[data-edit-term]").forEach((button) => button.addEventListener("click", () => openTermDialog(Number(button.dataset.editTerm))));
    $("glossary-body").querySelectorAll("[data-delete-term]").forEach((button) => button.addEventListener("click", () => {
      const index = Number(button.dataset.deleteTerm);
      if (confirm(`Видалити термін «${glossary[index].source}»?`)) {
        glossary.splice(index, 1);
        persist();
        renderGlossary();
        showToast("Термін видалено.");
      }
    }));
  }

  function renderAll() {
    renderStats();
    renderEntries();
    renderGlossary();
  }

  function setView(viewName) {
    document.querySelectorAll(".view").forEach((view) => {
      const active = view.id === `view-${viewName}`;
      view.hidden = !active;
      view.classList.toggle("active", active);
    });
    document.querySelectorAll(".nav-link").forEach((button) => button.classList.toggle("active", button.dataset.view === viewName));
    $("topbar-section").textContent = ({ workspace: "Переклад", glossary: "Глосарій", project: "Проєкт", contribute: "Внески", archives: "Файли гри", guide: "Інструкція" })[viewName] || "Переклад";
  }

  function openTermDialog(index) {
    activeTermIndex = Number.isInteger(index) ? index : null;
    const term = activeTermIndex === null ? { source: "", translation: "", note: "" } : glossary[activeTermIndex];
    $("term-dialog-title").textContent = activeTermIndex === null ? "Новий термін" : "Редагувати термін";
    $("term-source").value = term.source;
    $("term-translation").value = term.translation;
    $("term-note").value = term.note;
    $("term-dialog").showModal();
  }

  function moveSelection(direction) {
    const visible = filteredEntries();
    const currentIndex = visible.findIndex((entry) => entryKey(entry) === selectedKey);
    const next = visible[currentIndex + direction];
    if (!next) return;
    selectedKey = entryKey(next);
    renderEntries();
    const selectedButton = document.querySelector(".entry-item.selected");
    if (selectedButton) selectedButton.scrollIntoView({ block: "nearest" });
  }

  async function handleImportFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    try {
      const parsedFiles = await Promise.all(files.map(async (file) => {
        const content = await file.text();
        if (file.name.toLowerCase().endsWith(".json")) return parseJSON(content);
        return { entries: parseTSV(content, file.webkitRelativePath || file.name), glossary: null, replaceTranslations: false };
      }));
      let incoming = [];
      let incomingGlossary = null;
      let replaceTranslations = false;
      if (parsedFiles.some((item) => item.replaceTranslations) && parsedFiles.length > 1) {
        throw new Error("Пакет внеску JSON імпортуйте окремо від TSV або повних резервних копій.");
      }
      parsedFiles.forEach((parsed) => {
        incoming = incoming.concat(parsed.entries);
        if (Array.isArray(parsed.glossary)) incomingGlossary = parsed.glossary;
        replaceTranslations = replaceTranslations || parsed.replaceTranslations;
      });
      if (!incoming.length && !incomingGlossary) throw new Error("У вибраних файлах немає записів або змін глосарія.");
      const keys = new Set();
      for (const entry of incoming) {
        const key = entryKey(entry);
        if (keys.has(key)) throw new Error(`Повторний запис із тим самим файлом та ID: ${entry.sourceFile} · ${entry.id}.`);
        keys.add(key);
      }
      if (incomingGlossary) {
        glossary = incomingGlossary;
        const glossaryBase = parsedFiles.find((item) => Array.isArray(item.glossaryBaseline));
        glossaryBaseline = glossaryBase ? glossaryBase.glossaryBaseline : clone(incomingGlossary);
      }
      if (incoming.length) mergeEntries(incoming, replaceTranslations);
      else { isDemo = false; persist(); renderAll(); showToast("Глосарій імпортовано."); }
      if (incomingGlossary) { persist(); renderGlossary(); }
    } catch (error) {
      showToast(`Помилка імпорту: ${error.message}`);
    } finally {
      $("file-input").value = "";
    }
  }

  async function loadPublishedData(showMessage) {
    try {
      const manifestResponse = await fetch("./data/manifest.json", { cache: "no-cache" });
      if (!manifestResponse.ok) throw new Error(`Не вдалося завантажити manifest.json (${manifestResponse.status}).`);
      const manifest = await manifestResponse.json();
      if (!manifest || manifest.schemaVersion !== 1 || !Array.isArray(manifest.resources)) {
        throw new Error("Некоректний формат data/manifest.json.");
      }

      const publishedEntries = [];
      for (const resourcePath of manifest.resources) {
        if (typeof resourcePath !== "string" || resourcePath.startsWith("/") || resourcePath.includes("..")) {
          throw new Error("Маніфест містить некоректний шлях до ресурсу.");
        }
        const response = await fetch(`./data/${resourcePath}`, { cache: "no-cache" });
        if (!response.ok) throw new Error(`Не вдалося завантажити data/${resourcePath} (${response.status}).`);
        const payload = await response.json();
        const resourceEntries = Array.isArray(payload) ? payload : payload && Array.isArray(payload.entries) ? payload.entries : null;
        if (!resourceEntries) throw new Error(`У data/${resourcePath} немає масиву entries.`);
        const sourceFile = payload && !Array.isArray(payload) && payload.sourceFile ? payload.sourceFile : resourcePath.replace(/^resources\//, "").replace(/\.json$/i, ".tsv");
        resourceEntries.forEach((entry) => publishedEntries.push(normalizeEntry({ ...entry, sourceFile: entry.sourceFile || sourceFile })));
      }

      let publishedGlossary = null;
      if (typeof manifest.glossary === "string" && manifest.glossary) {
        if (manifest.glossary.startsWith("/") || manifest.glossary.includes("..")) throw new Error("Маніфест містить некоректний шлях до глосарія.");
        const response = await fetch(`./data/${manifest.glossary}`, { cache: "no-cache" });
        if (!response.ok) throw new Error(`Не вдалося завантажити глосарій (${response.status}).`);
        const payload = await response.json();
        publishedGlossary = Array.isArray(payload) ? payload : payload && Array.isArray(payload.terms) ? payload.terms : null;
        if (!publishedGlossary) throw new Error("Некоректний формат опублікованого глосарія.");
      }

      if (publishedEntries.length) {
        if (!hasSavedWorkspace) {
          entries = publishedEntries;
          selectedKey = entries[0] ? entryKey(entries[0]) : null;
        } else {
          const byKey = new Map(entries.map((entry) => [entryKey(entry), entry]));
          for (const published of publishedEntries) {
            const key = entryKey(published);
            const current = byKey.get(key);
            if (!current) {
              byKey.set(key, published);
              continue;
            }
            const localChanged = isChanged(current);
            const oldTranslation = current.translation;
            const oldStatus = current.status;
            const oldNote = current.note;
            current.speaker = published.speaker;
            current.source = published.source;
            current.baseTranslation = published.translation;
            current.baseStatus = published.status;
            current.baseNote = published.note;
            if (localChanged) {
              current.translation = oldTranslation;
              current.status = oldStatus;
              current.note = oldNote;
            } else {
              current.translation = published.translation;
              current.status = published.status;
              current.note = published.note;
            }
          }
          entries = Array.from(byKey.values());
        }
        isDemo = false;
      }

      if (publishedGlossary) {
        const localGlossaryChanged = JSON.stringify(glossary) !== JSON.stringify(glossaryBaseline);
        glossaryBaseline = clone(publishedGlossary);
        if (!hasSavedWorkspace || !localGlossaryChanged) glossary = clone(publishedGlossary);
      }

      if (publishedEntries.length || publishedGlossary) {
        hasSavedWorkspace = true;
        persist();
        renderAll();
      }
      if (showMessage) showToast(publishedEntries.length ? `Оновлено з GitHub: ${publishedEntries.length} погоджених записів.` : "У репозиторії ще немає опублікованих перекладацьких ресурсів.");
      return true;
    } catch (error) {
      if (showMessage) showToast(`Не вдалося оновити дані з GitHub: ${error.message}`);
      else console.info("Публічний набір перекладу поки недоступний:", error.message);
      return false;
    }
  }


  let activeArchiveReader = null;
  let activeArchiveEntry = null;
  let standaloneLuaName = null;
  let currentGameFileBytes = null;
  let currentGameFileIsText = false;

  function formatArchiveSize(bytes) {
    if (bytes < 1024) return bytes + " Б";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " КіБ";
    if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " МіБ";
    return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " ГіБ";
  }

  function setArchiveStatus(message, isError) {
    const status = $("archive-status");
    status.textContent = message;
    status.classList.toggle("archive-error", Boolean(isError));
  }

  function showGameFilePreview(name, bytes, allowLuaEdit) {
    currentGameFileBytes = bytes;
    currentGameFileIsText = false;
    $("archive-preview-title").textContent = name;
    $("archive-preview-size").textContent = formatArchiveSize(bytes.length);
    $("archive-preview").readOnly = true;
    const isLua = /\.(lua|lenc)$/i.test(name);
    const inspection = isLua ? inspectLuaBytes(bytes) : null;

    if (inspection && inspection.kind === "text") {
      $("archive-preview").value = inspection.text;
      $("archive-preview").readOnly = !allowLuaEdit;
      currentGameFileIsText = Boolean(allowLuaEdit);
      $("archive-preview-note").textContent = allowLuaEdit
        ? "Текстовий Lua-скрипт. Можна відредагувати та завантажити окремим файлом."
        : "Текстовий Lua-скрипт із архіву. Після редагування його можна завантажити окремо; змінений .ttarch2 поки не перепаковується.";
    } else if (inspection && (inspection.kind === "bytecode" || inspection.kind === "encrypted")) {
      $("archive-preview").value = inspection.message + "\n\nПерші байти: " + bytesToHex(bytes, 96);
      $("archive-preview-note").textContent = inspection.message;
    } else {
      const note = inspection ? inspection.message : "Бінарний ресурс. Для цього типу ще немає текстового переглядача.";
      $("archive-preview").value = note + "\n\nПерші байти: " + bytesToHex(bytes, 192);
      $("archive-preview-note").textContent = note;
    }
    $("archive-download-button").disabled = false;
  }

  function bytesToHex(bytes, limit) {
    const count = Math.min(bytes.length, limit);
    const rows = [];
    for (let i = 0; i < count; i += 16) {
      const part = bytes.subarray(i, Math.min(i + 16, count));
      const hex = Array.from(part, (value) => value.toString(16).padStart(2, "0")).join(" ");
      const asciiText = Array.from(part, (value) => value >= 32 && value <= 126 ? String.fromCharCode(value) : ".");
      rows.push(i.toString(16).padStart(8, "0") + "  " + hex.padEnd(47, " ") + "  " + asciiText.join(""));
    }
    if (bytes.length > count) rows.push("… показано " + count + " із " + bytes.length + " байтів");
    return rows.join("\n");
  }

  function downloadGameFile(filename, bytes) {
    const blob = new Blob([bytes], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename.replace(/[\\/:*?"<>|]/g, "_");
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  function renderArchiveFileList() {
    const list = $("archive-files");
    if (!activeArchiveReader) {
      list.innerHTML = '<div class="archive-empty">Відкрийте .ttarch2, щоб переглянути його вміст.</div>';
      $("archive-file-count").textContent = "0 файлів";
      return;
    }
    const query = $("archive-search").value.trim().toLocaleLowerCase("uk");
    const visible = activeArchiveReader.files.filter((file) => file.name.toLocaleLowerCase("uk").includes(query));
    $("archive-file-count").textContent = countLabel(visible.length, "файл", "файли", "файлів");
    if (!visible.length) {
      list.innerHTML = '<div class="archive-empty">За цим запитом нічого не знайдено.</div>';
      return;
    }
    list.innerHTML = visible.map((file) => {
      const selected = activeArchiveEntry && file.index === activeArchiveEntry.index ? " selected" : "";
      const extension = file.extension || "без типу";
      return '<button class="archive-file-row' + selected + '" type="button" data-archive-index="' + file.index + '">' +
        '<span class="archive-file-main"><strong>' + escapeHtml(file.name) + '</strong><small>' + escapeHtml(extension) + '</small></span>' +
        '<span class="archive-file-size">' + formatArchiveSize(file.size) + '</span></button>';
    }).join("");
    list.querySelectorAll("[data-archive-index]").forEach((button) => {
      button.addEventListener("click", () => {
        const entry = activeArchiveReader.files[Number(button.dataset.archiveIndex)];
        if (entry) selectArchiveEntry(entry);
      });
    });
  }

  async function selectArchiveEntry(entry) {
    if (!activeArchiveReader) return;
    activeArchiveEntry = entry;
    renderArchiveFileList();
    $("archive-preview-title").textContent = entry.name;
    $("archive-preview-size").textContent = formatArchiveSize(entry.size);
    $("archive-preview").value = "Читання ресурсу…";
    $("archive-preview").readOnly = true;
    $("archive-preview-note").textContent = "Витягування лише цього ресурсу з локального архіву.";
    $("archive-download-button").disabled = true;
    setArchiveStatus("Читаю " + entry.name + "…", false);
    try {
      const bytes = await activeArchiveReader.readFile(entry);
      showGameFilePreview(entry.name, bytes, true);
      setArchiveStatus("Ресурс прочитано. Архів не змінено.", false);
    } catch (error) {
      currentGameFileBytes = null;
      currentGameFileIsText = false;
      $("archive-preview").value = error.message;
      $("archive-preview-note").textContent = "Не вдалося прочитати цей ресурс.";
      setArchiveStatus(error.message, true);
    }
  }

  async function openGameFile() {
    const file = $("archive-file-input").files[0];
    if (!file) {
      setArchiveStatus("Спочатку виберіть .ttarch2, .obb або звичайний .lua-файл.", true);
      return;
    }

    $("archive-open-button").disabled = true;
    $("archive-download-button").disabled = true;
    activeArchiveReader = null;
    activeArchiveEntry = null;
    standaloneLuaName = null;
    currentGameFileBytes = null;
    currentGameFileIsText = false;
    $("archive-files").innerHTML = '<div class="archive-empty">Обробка файлу…</div>';
    $("archive-meta").hidden = true;
    $("archive-preview").value = "";
    $("archive-preview-note").textContent = "";
    setArchiveStatus("Відкриваю " + file.name + "…", false);

    try {
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith(".lua") || lowerName.endsWith(".lenc")) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        standaloneLuaName = file.name;
        showGameFilePreview(file.name, bytes, true);
        $("archive-meta").hidden = false;
        $("archive-meta").textContent = "Окремий Lua-файл · " + formatArchiveSize(file.size);
        $("archive-files").innerHTML = '<div class="archive-empty">Відкрито окремий Lua-файл, не архів.</div>';
        $("archive-file-count").textContent = "1 файл";
        const inspection = inspectLuaBytes(bytes);
        if (inspection.kind === "text") {
          setArchiveStatus("Lua-файл відкрито. Редагування працює локально; натисніть «Завантажити файл», щоб зберегти копію.", false);
        } else {
          setArchiveStatus(inspection.message, true);
        }
      } else {
        const reader = await TTARCH2Reader.open(file, { keyHex: $("archive-key").value });
        activeArchiveReader = reader;
        const info = reader;
        $("archive-meta").hidden = false;
        $("archive-meta").textContent = [
          info.magic,
          info.isCompressed ? "стиснений: " + info.compression : "без стиснення",
          info.isEncrypted ? "зашифрований" : "не зашифрований",
          info.usedBuiltInKey ? "ключ TTG-Tools: Definitive Series" : (info.isEncrypted ? "власний ключ" : ""),
          "формат " + info.version,
          info.chunkSize ? "блок " + formatArchiveSize(info.chunkSize) : "",
          countLabel(info.files.length, "файл", "файли", "файлів")
        ].filter(Boolean).join(" · ");
        $("archive-search").value = "";
        renderArchiveFileList();
        const firstLua = info.files.find((entry) => entry.extension === ".lua");
        if (firstLua) await selectArchiveEntry(firstLua);
        else {
          $("archive-preview-title").textContent = "Оберіть ресурс";
          $("archive-preview-size").textContent = "";
          $("archive-preview").value = "Каталог архіву прочитано. Виберіть файл зліва, щоб переглянути його вміст.";
          $("archive-preview").readOnly = true;
          $("archive-preview-note").textContent = "Доступні ресурси можна фільтрувати за назвою.";
          setArchiveStatus("Архів відкрито. У каталозі " + info.files.length + " ресурсів.", false);
        }
      }
    } catch (error) {
      $("archive-files").innerHTML = '<div class="archive-empty">Архів не відкрито.</div>';
      $("archive-file-count").textContent = "0 файлів";
      $("archive-preview").value = error.message;
      $("archive-preview-note").textContent = "Перевірте файл, формат стиснення та ключ, якщо архів зашифровано.";
      setArchiveStatus(error.message, true);
    } finally {
      $("archive-open-button").disabled = false;
    }
  }

  function saveCurrentGameFile() {
    if (!currentGameFileBytes) return;
    const bytes = currentGameFileIsText
      ? new TextEncoder().encode($("archive-preview").value)
      : currentGameFileBytes;
    const name = activeArchiveEntry ? activeArchiveEntry.name : standaloneLuaName;
    if (!name) return;
    downloadGameFile(name, bytes);
    showToast("Окремий файл завантажено. Вихідний .ttarch2 не змінювався.");
  }

  function initArchiveExplorer() {
    $("archive-open-button").addEventListener("click", openGameFile);
    $("archive-search").addEventListener("input", renderArchiveFileList);
    $("archive-download-button").addEventListener("click", saveCurrentGameFile);
    $("archive-key").addEventListener("input", () => {
      if ($("archive-key").value) {
        $("archive-key-note").textContent = "Власний ключ використовується лише для цього відкриття й не зберігається.";
      } else {
        $("archive-key-note").textContent = "Для Definitive Series ключ застосовується автоматично; власний ключ має пріоритет. Нічого не зберігається.";
      }
    });
  }

  function resetWorkspace() {
    if (!confirm("Скинути всі локальні репліки та глосарій і повернути демонстраційні дані? Спершу експортуйте резервну копію, якщо вона потрібна.")) return;
    entries = clone(DEMO_ENTRIES);
    glossary = clone(DEMO_GLOSSARY);
    glossaryBaseline = clone(DEMO_GLOSSARY);
    selectedKey = entries[0] ? entryKey(entries[0]) : null;
    isDemo = true;
    persist();
    renderAll();
    showToast("Локальні дані скинуто до демонстраційного набору.");
  }

  function init() {
    loadSaved();
    initArchiveExplorer();
    $("import-button").addEventListener("click", () => $("file-input").click());
    $("empty-import-button").addEventListener("click", () => $("file-input").click());
    $("file-input").addEventListener("change", (event) => handleImportFiles(event.target.files));
    $("export-tsv-button").addEventListener("click", downloadTSVArchive);
    $("export-all-tsv-button").addEventListener("click", downloadTSVArchive);
    $("export-json-button").addEventListener("click", exportJSON);
    $("project-export-json").addEventListener("click", exportJSON);
    $("refresh-published-button").addEventListener("click", () => loadPublishedData(true));
    $("contribution-backup-button").addEventListener("click", exportJSON);
    $("export-contribution-button").addEventListener("click", exportContribution);
    $("reset-project-button").addEventListener("click", resetWorkspace);
    $("search-input").addEventListener("input", renderEntries);
    $("source-filter").addEventListener("change", renderEntries);
    $("status-filter").addEventListener("change", renderEntries);
    $("season-filter").addEventListener("change", renderEntries);
    $("clear-filters").addEventListener("click", () => {
      $("search-input").value = "";
      $("source-filter").value = "all";
      $("status-filter").value = "all";
      $("season-filter").value = "all";
      renderEntries();
    });
    $("translation-text").addEventListener("input", (event) => updateCurrent("translation", event.target.value));
    $("entry-status").addEventListener("change", (event) => updateCurrent("status", event.target.value));
    $("entry-note").addEventListener("input", (event) => updateCurrent("note", event.target.value));
    $("previous-entry").addEventListener("click", () => moveSelection(-1));
    $("next-entry").addEventListener("click", () => moveSelection(1));
    $("copy-source-button").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText($("source-text").value);
        showToast("Оригінал скопійовано.");
      } catch (_) {
        $("source-text").select();
        showToast("Виділіть текст і скопіюйте його вручну.");
      }
    });
    $("mark-review-button").addEventListener("click", () => {
      const entry = getCurrent();
      if (!entry || !entry.translation.trim()) return;
      entry.status = "review";
      persist();
      renderAll();
      showToast("Репліку передано на перевірку.");
    });
    $("dismiss-demo").addEventListener("click", () => { $("demo-notice").hidden = true; });
    document.querySelectorAll(".nav-link").forEach((button) => button.addEventListener("click", () => setView(button.dataset.view)));
    $("glossary-search").addEventListener("input", renderGlossary);
    $("add-term-button").addEventListener("click", () => openTermDialog(null));
    $("term-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const term = { source: $("term-source").value.trim(), translation: $("term-translation").value.trim(), note: $("term-note").value.trim() };
      if (!term.source || !term.translation) return;
      if (activeTermIndex === null) glossary.push(term); else glossary[activeTermIndex] = term;
      persist();
      renderGlossary();
      $("term-dialog").close();
      showToast("Глосарій оновлено.");
    });
    document.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        persist();
        showToast("Дані збережено в цьому браузері.");
      }
    });
    renderAll();
    if (!hasSavedWorkspace) loadPublishedData(false);
  }

  init();
})();
