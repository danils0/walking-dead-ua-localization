import { TelltaleBlowfishV7 } from "./telltale-blowfish-v7.js";

const MAX_FILES = 1000000;
const MAX_HEADER_BYTES = 256 * 1024 * 1024;
const MAX_BLOCKS = 100000;
const MAX_RESOURCE_BYTES = 256 * 1024 * 1024;
// The Walking Dead: The Telltale Definitive Series archive key, sourced from
// HeitorSpectre/TTG-Tools (Forms/MainMenu.cs, WDTDS).
const DEFINITIVE_SERIES_KEY = Uint8Array.from([
  0x96, 0xCA, 0x99, 0x9F, 0x8D, 0xDA, 0x9A, 0x87, 0xD7, 0xCD, 0xD9,
  0xBB, 0x93, 0xD1, 0xBE, 0xC0, 0xD7, 0x91, 0x71, 0xDC, 0x9E, 0xD9,
  0x8D, 0xD0, 0xD1, 0x8C, 0xD8, 0xC3, 0xA0, 0xB0, 0xC6, 0x95, 0xC3,
  0x9C, 0x93, 0xBB, 0xCC, 0xCC, 0xA7, 0xD3, 0xB9, 0xD9, 0xD9, 0xD0,
  0x8E, 0x93, 0xBE, 0xDA, 0xAE, 0xD1, 0x8D, 0x77, 0xD5, 0xD3, 0xA3
]);


function ascii(bytes) {
  let result = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    result += String.fromCharCode(...bytes.subarray(i, Math.min(i + 8192, bytes.length)));
  }
  return result;
}

function readU64(view, offset) {
  let value;
  if (typeof view.getBigUint64 === "function") {
    value = view.getBigUint64(offset, true);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("Архів містить завелике 64-бітне зміщення для браузерного перегляду.");
    }
    return Number(value);
  }
  return view.getUint32(offset, true) + view.getUint32(offset + 4, true) * 4294967296;
}

function ensureRange(bytes, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new Error("Пошкоджений заголовок .ttarch2: вихід за межі " + label + ".");
  }
}

function parseHexKey(value) {
  const clean = String(value || "").replace(/\s+/g, "").replace(/^0x/i, "");
  if (!clean) return null;
  if (!/^[0-9a-f]+$/i.test(clean) || clean.length % 2 !== 0 || clean.length > 112) {
    throw new Error("Ключ Blowfish має бути шістнадцятковим рядком парної довжини (до 56 байтів).");
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

async function inflateBlock(bytes) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("Цей браузер не підтримує DecompressionStream. Оновіть Firefox або скористайтеся сучасним Chromium.");
  }
  const formats = ["deflate", "deflate-raw"];
  let lastError = null;
  for (const format of formats) {
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
      const result = await new Response(stream).arrayBuffer();
      return new Uint8Array(result);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error("Не вдалося розпакувати DEFLATE-блок .ttarch2. Можливо, архів має інший алгоритм стиснення. " + (lastError ? lastError.message : ""));
}

function parseSubHeader(bytes) {
  ensureRange(bytes, 0, 12, "підзаголовка");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const marker = ascii(bytes.subarray(0, 4));
  let cursor = 4;
  if (marker === "3ATT") cursor += 4;
  ensureRange(bytes, cursor, 8, "лічильників файлів");
  const nameSize = view.getUint32(cursor, true);
  const fileCount = view.getUint32(cursor + 4, true);
  const tableStart = cursor + 8;
  if (fileCount > MAX_FILES) throw new Error("В архіві забагато записів каталогу (" + fileCount + ").");
  if (nameSize > MAX_HEADER_BYTES) throw new Error("Таблиця імен .ttarch2 перевищує безпечний ліміт 256 MiB.");
  const dataOffset = tableStart + fileCount * 28 + nameSize;
  if (!Number.isSafeInteger(dataOffset) || dataOffset > MAX_HEADER_BYTES) {
    throw new Error("Заголовок .ttarch2 перевищує безпечний ліміт.");
  }
  return { marker, version: marker === "3ATT" ? 1 : 2, nameSize, fileCount, tableStart, dataOffset };
}

function parseFileTable(header, directory) {
  ensureRange(header, directory.tableStart, directory.fileCount * 28 + directory.nameSize, "таблиці файлів");
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const namesStart = directory.tableStart + directory.fileCount * 28;
  const namesEnd = namesStart + directory.nameSize;
  const files = [];

  for (let i = 0; i < directory.fileCount; i++) {
    const row = directory.tableStart + i * 28;
    const fileOffset = readU64(view, row + 8);
    const fileSize = view.getInt32(row + 16, true);
    const nameBlock = view.getUint16(row + 24, true);
    const nameOffset = view.getUint16(row + 26, true);
    const absoluteNameOffset = namesStart + nameBlock * 0x10000 + nameOffset;

    if (fileSize < 0) {
      throw new Error("Ресурс №" + (i + 1) + " має некоректний розмір.");
    }
    if (absoluteNameOffset < namesStart || absoluteNameOffset >= namesEnd) {
      throw new Error("Пошкоджене зміщення назви ресурсу №" + (i + 1) + ".");
    }

    let terminator = absoluteNameOffset;
    while (terminator < namesEnd && header[terminator] !== 0) terminator++;
    if (terminator === namesEnd) {
      throw new Error("Назва ресурсу №" + (i + 1) + " не має завершального нульового байта.");
    }

    const name = ascii(header.subarray(absoluteNameOffset, terminator));
    if (!name) throw new Error("У каталозі знайдено ресурс без назви.");
    files.push({
      index: i,
      name,
      extension: name.includes(".") ? name.slice(name.lastIndexOf(".")).toLowerCase() : "",
      offset: fileOffset,
      size: fileSize
    });
  }
  return files;
}

function concatBytes(parts, totalLength) {
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

export class TTARCH2Reader {
  constructor(file, options = {}) {
    if (!file || typeof file.slice !== "function" || !Number.isFinite(file.size)) {
      throw new TypeError("Потрібен локальний файл .ttarch2 або .obb.");
    }
    this.file = file;
    this.keyHex = options.keyHex || "";
    this.magic = "";
    this.version = 0;
    this.isCompressed = false;
    this.isEncrypted = false;
    this.compression = "none";
    this.chunkSize = 0;
    this.blockSizes = [];
    this.blockStarts = [];
    this.cFilesOffset = 0;
    this.dataOffset = 0;
    this.files = [];
    this.blockCache = new Map();
    this.cipher = null;
  }

  static async open(file, options = {}) {
    const reader = new TTARCH2Reader(file, options);
    await reader.open();
    return reader;
  }

  async readAt(offset, length, label) {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > this.file.size) {
      throw new Error("Архів обривається під час читання " + label + ".");
    }
    return new Uint8Array(await this.file.slice(offset, offset + length).arrayBuffer());
  }

  async open() {
    if (this.file.size < 16) throw new Error("Файл надто малий, щоб бути архівом .ttarch2.");
    const first = await this.readAt(0, 4, "сигнатури");
    this.magic = ascii(first);

    if (this.magic === "NCTT") {
      this.isCompressed = false;
      this.isEncrypted = false;
      await this.openUncompressed();
    } else {
      this.isCompressed = true;
      this.isEncrypted = this.magic === "ECTT" || this.magic === "eCTT";
      if (!["ECTT", "ZCTT", "eCTT", "zCTT"].includes(this.magic)) {
        throw new Error("Непідтримувана сигнатура .ttarch2: " + this.magic + ".");
      }
      this.compression = (this.magic === "eCTT" || this.magic === "zCTT") ? "oodle" : "deflate";
      if (this.compression === "oodle") {
        throw new Error("Цей .ttarch2 використовує Oodle LZ (" + this.magic + "). Читання Oodle потребує окремого WebAssembly-модуля; цей архів поки не можна відкрити.");
      }
      if (this.isEncrypted) {
        const customKey = parseHexKey(this.keyHex);
        const key = customKey || DEFINITIVE_SERIES_KEY;
        this.usedBuiltInKey = !customKey;
        this.cipher = new TelltaleBlowfishV7(key);
      }
      await this.openCompressed();
    }

    const extensions = Array.from(new Set(this.files.map((file) => file.extension).filter(Boolean))).sort();
    return {
      fileName: this.file.name || "archive.ttarch2",
      magic: this.magic,
      version: this.version,
      isCompressed: this.isCompressed,
      isEncrypted: this.isEncrypted,
      compression: this.compression,
      chunkSize: this.chunkSize,
      fileCount: this.files.length,
      extensions
    };
  }

  async openUncompressed() {
    const base = await this.readAt(0, 28, "заголовка");
    const view = new DataView(base.buffer, base.byteOffset, base.byteLength);
    const subMarker = ascii(base.subarray(12, 16));
    let cursor = 16;
    if (subMarker === "3ATT") cursor += 4;
    ensureRange(base, cursor, 8, "лічильників каталогу");

    const nameSize = view.getUint32(cursor, true);
    const fileCount = view.getUint32(cursor + 4, true);
    const tableStart = cursor + 8;
    if (fileCount > MAX_FILES) throw new Error("В архіві забагато записів каталогу (" + fileCount + ").");
    if (nameSize > MAX_HEADER_BYTES) throw new Error("Таблиця імен .ttarch2 перевищує безпечний ліміт 256 MiB.");
    const dataOffset = tableStart + fileCount * 28 + nameSize;
    if (!Number.isSafeInteger(dataOffset) || dataOffset > MAX_HEADER_BYTES) {
      throw new Error("Заголовок .ttarch2 перевищує безпечний ліміт.");
    }

    const header = await this.readAt(0, dataOffset, "таблиці файлів");
    const directory = {
      marker: subMarker,
      version: subMarker === "3ATT" ? 1 : 2,
      nameSize,
      fileCount,
      tableStart,
      dataOffset
    };
    this.version = directory.version;
    this.dataOffset = dataOffset;
    this.files = parseFileTable(header, directory);

    for (const entry of this.files) {
      if (this.dataOffset + entry.offset + entry.size > this.file.size) {
        throw new Error("Ресурс " + entry.name + " виходить за межі файлу архіву.");
      }
    }
  }

  async openCompressed() {
    let cursor = 4;
    if (this.magic === "eCTT" || this.magic === "zCTT") cursor += 4;
    const fixed = await this.readAt(4, cursor + 8 - 4, "заголовка стисненого архіву");
    const view = new DataView(fixed.buffer, fixed.byteOffset, fixed.byteLength);
    const localCursor = cursor - 4;
    this.chunkSize = view.getUint32(localCursor, true);
    const blockCount = view.getInt32(localCursor + 4, true);
    if (!this.chunkSize || this.chunkSize > 16 * 1024 * 1024) throw new Error("Некоректний розмір блоку .ttarch2.");
    if (blockCount < 1 || blockCount > MAX_BLOCKS) throw new Error("Некоректна кількість стиснених блоків: " + blockCount + ".");

    const tableLength = (blockCount + 1) * 8;
    const blockTable = await this.readAt(cursor + 8, tableLength, "таблиці стиснених блоків");
    const tableView = new DataView(blockTable.buffer, blockTable.byteOffset, blockTable.byteLength);
    let previous = readU64(tableView, 0);
    this.blockSizes = [];
    this.blockStarts = [];
    let compressedCursor = cursor + 8 + tableLength;

    for (let i = 0; i < blockCount; i++) {
      const next = readU64(tableView, 8 + (i * 8));
      const size = next - previous;
      if (!Number.isSafeInteger(size) || size <= 0 || size > this.file.size) {
        throw new Error("Пошкоджена таблиця розмірів стиснених блоків.");
      }
      this.blockSizes.push(size);
      this.blockStarts.push(compressedCursor);
      compressedCursor += size;
      previous = next;
    }
    this.cFilesOffset = this.blockStarts[0];

    const firstBlock = await this.readCompressedBlock(0);
    const directory = parseSubHeader(firstBlock);
    this.version = directory.version;
    if (directory.dataOffset > MAX_HEADER_BYTES) throw new Error("Заголовок .ttarch2 перевищує безпечний ліміт.");

    const parts = [firstBlock];
    let totalLength = firstBlock.length;
    let blockIndex = 1;
    while (totalLength < directory.dataOffset && blockIndex < this.blockSizes.length) {
      const block = await this.readCompressedBlock(blockIndex);
      parts.push(block);
      totalLength += block.length;
      blockIndex++;
      if (totalLength > MAX_HEADER_BYTES) throw new Error("Таблиця ресурсів .ttarch2 перевищує 256 MiB.");
    }
    if (totalLength < directory.dataOffset) {
      throw new Error("Стиснений заголовок архіву неповний: не вистачає даних таблиці ресурсів.");
    }

    const header = concatBytes(parts, totalLength);
    this.dataOffset = directory.dataOffset;
    this.files = parseFileTable(header, directory);
    for (const entry of this.files) {
      const lastByte = this.dataOffset + entry.offset + entry.size;
      const lastBlock = entry.size ? Math.floor((lastByte - 1) / this.chunkSize) : 0;
      if (lastBlock >= this.blockSizes.length) {
        throw new Error("Ресурс " + entry.name + " виходить за межі таблиці стиснених блоків.");
      }
    }
  }

  async readCompressedBlock(index) {
    if (index < 0 || index >= this.blockSizes.length) throw new Error("Номер стисненого блоку поза межами архіву.");
    if (this.blockCache.has(index)) {
      const cached = this.blockCache.get(index);
      this.blockCache.delete(index);
      this.blockCache.set(index, cached);
      return cached;
    }

    const raw = await this.readAt(this.blockStarts[index], this.blockSizes[index], "стисненого блоку " + index);
    let decoded = raw;
    if (this.isEncrypted) decoded = this.cipher.decrypt(decoded);
    if (decoded.length !== this.chunkSize) decoded = await inflateBlock(decoded);

    if (decoded.length > this.chunkSize) throw new Error("Розпакований блок перевищує оголошений розмір chunkSize.");
    this.blockCache.set(index, decoded);
    while (this.blockCache.size > 4) this.blockCache.delete(this.blockCache.keys().next().value);
    return decoded;
  }

  async readFile(entry) {
    if (!entry || !Number.isInteger(entry.index) || this.files[entry.index] !== entry) {
      throw new Error("Вибрано невідомий ресурс архіву.");
    }
    if (entry.size > MAX_RESOURCE_BYTES) throw new Error("Ресурс перевищує безпечний ліміт 256 MiB для обробки в браузері.");
    if (!this.isCompressed) {
      return this.readAt(this.dataOffset + entry.offset, entry.size, entry.name);
    }
    if (entry.size === 0) return new Uint8Array(0);

    const logicalStart = this.dataOffset + entry.offset;
    const logicalEnd = logicalStart + entry.size;
    const firstBlock = Math.floor(logicalStart / this.chunkSize);
    const lastBlock = Math.floor((logicalEnd - 1) / this.chunkSize);
    const result = new Uint8Array(entry.size);
    let written = 0;

    for (let index = firstBlock; index <= lastBlock; index++) {
      const block = await this.readCompressedBlock(index);
      const blockStart = index * this.chunkSize;
      const from = Math.max(logicalStart, blockStart) - blockStart;
      const to = Math.min(logicalEnd, blockStart + block.length) - blockStart;
      if (from < 0 || to > block.length || to < from) {
        throw new Error("Некоректне зміщення всередині стисненого блоку для " + entry.name + ".");
      }
      const part = block.subarray(from, to);
      result.set(part, written);
      written += part.length;
    }
    if (written !== entry.size) throw new Error("Не вдалося повністю прочитати ресурс " + entry.name + ".");
    return result;
  }
}

export function inspectLuaBytes(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length >= 4 && data[0] === 0x1b && data[1] === 0x4c && data[2] === 0x45 && (data[3] === 0x6e || data[3] === 0x6f)) {
    return { kind: "encrypted", message: "Це зашифрований Lua-ресурс TTG (LEn/LEo). Розшифрування ще не підключене." };
  }
  if (data.length >= 5 && data[0] === 0x1b && data[1] === 0x4c && data[2] === 0x75 && data[3] === 0x61) {
    return { kind: "bytecode", message: "Це скомпільований Lua-байткод. Декомпілятор ще не підключений." };
  }
  if (data.some((value) => value === 0)) {
    return { kind: "binary", message: "Файл містить нульові байти або має бінарний формат; показано лише його метадані." };
  }
  const text = new TextDecoder("utf-8").decode(data);
  const controls = Array.from(text).filter((character) => {
    const code = character.codePointAt(0);
    return code < 0x20 && code !== 9 && code !== 10 && code !== 13;
  }).length;
  if (controls > Math.max(2, text.length * 0.01)) {
    return { kind: "binary", message: "Вміст не схожий на звичайний текст Lua." };
  }
  return { kind: "text", text };
}
