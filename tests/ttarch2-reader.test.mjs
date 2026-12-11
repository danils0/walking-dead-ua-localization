import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { TTARCH2Reader, inspectLuaBytes } from "../src/ttarch2-reader.js";
import { TelltaleBlowfishV7 } from "../src/telltale-blowfish-v7.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function writeString(buffer, offset, value) {
  buffer.set(encoder.encode(value), offset);
}

function buildNcttArchive() {
  const name = "scripts/demo.lua";
  const nameBytes = encoder.encode(name + "\0");
  const nameSize = 0x10000;
  const fileBytes = encoder.encode("return \"hello\"\n");
  const dataOffset = 24 + 28 + nameSize;
  const result = new Uint8Array(dataOffset + fileBytes.length);
  const view = new DataView(result.buffer);

  writeString(result, 0, "NCTT");
  view.setBigUint64(4, BigInt(result.length), true);
  writeString(result, 12, "4ATT");
  view.setUint32(16, nameSize, true);
  view.setUint32(20, 1, true);

  const row = 24;
  view.setBigUint64(row, 0n, true);
  view.setBigUint64(row + 8, 0n, true);
  view.setInt32(row + 16, fileBytes.length, true);
  view.setInt32(row + 20, 0, true);
  view.setUint16(row + 24, 0, true);
  view.setUint16(row + 26, 0, true);

  result.set(nameBytes, 24 + 28);
  result.set(fileBytes, dataOffset);
  return new File([result], "sample.ttarch2", { type: "application/octet-stream" });
}

function buildCompressedArchive(magic, keyBytes) {
  const name = "scripts/demo.lua";
  const nameBytes = encoder.encode(name + "\0");
  const nameSize = nameBytes.length;
  const fileBytes = encoder.encode("return 42\n");
  const tableStart = 12;
  const namesStart = tableStart + 28;
  const dataOffset = namesStart + nameSize;
  const logical = new Uint8Array(dataOffset + fileBytes.length);
  const view = new DataView(logical.buffer);

  writeString(logical, 0, "2ATT");
  view.setUint32(4, nameSize, true);
  view.setUint32(8, 1, true);
  view.setBigUint64(tableStart, 0n, true);
  view.setBigUint64(tableStart + 8, 0n, true);
  view.setInt32(tableStart + 16, fileBytes.length, true);
  view.setInt32(tableStart + 20, 0, true);
  view.setUint16(tableStart + 24, 0, true);
  view.setUint16(tableStart + 26, 0, true);
  logical.set(nameBytes, namesStart);
  logical.set(fileBytes, dataOffset);

  let compressed = new Uint8Array(deflateSync(logical));
  if (keyBytes) compressed = new TelltaleBlowfishV7(keyBytes).encrypt(compressed);
  const compressedStart = 28;
  const archive = new Uint8Array(compressedStart + compressed.length);
  const archiveView = new DataView(archive.buffer);
  writeString(archive, 0, magic);
  archiveView.setUint32(4, 4096, true);
  archiveView.setInt32(8, 1, true);
  archiveView.setBigUint64(12, BigInt(compressedStart), true);
  archiveView.setBigUint64(20, BigInt(compressedStart + compressed.length), true);
  archive.set(compressed, compressedStart);
  return new File([archive], "sample-compressed.ttarch2", { type: "application/octet-stream" });
}

function buildZcttArchive() {
  return buildCompressedArchive("ZCTT", null);
}

test("reads a plain NCTT archive and extracts a Lua resource", async () => {
  const reader = await TTARCH2Reader.open(buildNcttArchive());
  assert.equal(reader.magic, "NCTT");
  assert.equal(reader.files.length, 1);
  assert.equal(reader.files[0].name, "scripts/demo.lua");
  const bytes = await reader.readFile(reader.files[0]);
  assert.equal(decoder.decode(bytes), "return \"hello\"\n");
});

test("reads a ZCTT DEFLATE archive and extracts a Lua resource", async () => {
  const reader = await TTARCH2Reader.open(buildZcttArchive());
  assert.equal(reader.magic, "ZCTT");
  assert.equal(reader.compression, "deflate");
  assert.equal(reader.files.length, 1);
  const bytes = await reader.readFile(reader.files[0]);
  assert.equal(decoder.decode(bytes), "return 42\n");
});


test("reads an encrypted ECTT DEFLATE archive with a user-entered key", async () => {
  const key = Uint8Array.from({ length: 16 }, (_, index) => index + 1);
  const keyHex = Array.from(key, (value) => value.toString(16).padStart(2, "0")).join("");
  const keyWithWhitespace = keyHex.match(/.{1,8}/g).join(" ");
  const reader = await TTARCH2Reader.open(buildCompressedArchive("ECTT", key), { keyHex: keyWithWhitespace });
  assert.equal(reader.magic, "ECTT");
  assert.equal(reader.isEncrypted, true);
  assert.equal(decoder.decode(await reader.readFile(reader.files[0])), "return 42\n");
});

test("identifies plain Lua and compiled Lua bytecode", () => {
  assert.deepEqual(inspectLuaBytes(encoder.encode("local answer = 42\n")), {
    kind: "text",
    text: "local answer = 42\n"
  });
  assert.equal(inspectLuaBytes(new Uint8Array([0x1b, 0x4c, 0x75, 0x61, 0x51, 0, 1, 4])).kind, "bytecode");
  assert.equal(inspectLuaBytes(new Uint8Array([0x1b, 0x4c, 0x45, 0x6e, 1, 2, 3])).kind, "encrypted");
});

test("TTG Blowfish v7 transform is reversible for complete 8-byte blocks", () => {
  const key = Uint8Array.from({ length: 32 }, (_, index) => index);
  const original = Uint8Array.from({ length: 32 }, (_, index) => (index * 17 + 3) & 0xff);
  const cipher = new TelltaleBlowfishV7(key);
  const encrypted = cipher.encrypt(original);
  assert.notDeepEqual(encrypted, original);
  assert.deepEqual(cipher.decrypt(encrypted), original);
});

test("rejects a truncated or unsupported archive", async () => {
  await assert.rejects(() => TTARCH2Reader.open(new File([new Uint8Array([1, 2, 3, 4])], "bad.ttarch2")));
});
