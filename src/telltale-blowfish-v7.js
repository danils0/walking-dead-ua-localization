import { initBoxes } from "./vendor/blowfish/pi.mjs";

const MASK_32 = 0xffffffffn;
const MASK_64 = 0xffffffffffffffffn;

function byteAt(value, shift) {
  return Number((value >> BigInt(shift)) & 0xffn);
}

function swap32(value) {
  return (((value & 0xff) << 24) | ((value >>> 8) & 0xff00) | ((value << 8) & 0xff0000) | (value >>> 24)) >>> 0;
}

/**
 * Telltale's version-7 Blowfish variant used by encrypted TTARCH2 archives.
 * Uses BigInt to preserve the 64-bit intermediate arithmetic in TTG's
 * modified round function (rather than silently truncating to 32 bits).
 */
export class TelltaleBlowfishV7 {
  constructor(keyBytes) {
    const key = keyBytes instanceof Uint8Array ? keyBytes : new Uint8Array(keyBytes);
    if (!key.length || key.length > 56) throw new Error("Ключ TTG Blowfish має містити від 1 до 56 байтів.");

    const boxes = initBoxes();
    this.p = boxes.p.map((value) => BigInt(value >>> 0));
    this.s = boxes.s.map((box) => box.map((value) => BigInt(value >>> 0)));

    let keyOffset = 0;
    for (let i = 0; i < 18; i++) {
      let word = 0n;
      for (let b = 0; b < 4; b++) {
        word = (word << 8n) | BigInt(key[keyOffset % key.length]);
        keyOffset++;
      }
      this.p[i] ^= word;
    }
    this.s[0][118] = BigInt(swap32(Number(this.s[0][118])));

    let left = 0n;
    let right = 0n;
    for (let i = 0; i < 18; i += 2) {
      [left, right] = this.encryptKeyScheduleWords(left, right);
      this.p[i] = left;
      this.p[i + 1] = right;
    }

    for (let box = 0; box < 4; box++) {
      for (let i = 0; i < 256; i += 2) {
        [left, right] = this.encryptKeyScheduleWords(left, right);
        this.s[box][i] = left;
        this.s[box][i + 1] = right;
      }
    }
  }


  roundStandard(a, b, roundNumber) {
    const s = this.s;
    const i0 = byteAt(b, 24);
    const i1 = byteAt(b, 16);
    const i2 = byteAt(b, 8);
    const i3 = byteAt(b, 0);
    const first = (s[0][i0] + s[1][i1]) ^ s[2][i2];
    const second = first + s[3][i3];
    return (second ^ this.p[roundNumber] ^ a) & MASK_64;
  }

  encryptKeyScheduleWords(left, right) {
    left ^= this.p[0];
    for (let round = 1; round <= 16; round += 2) {
      right = this.roundStandard(right, left, round);
      left = this.roundStandard(left, right, round + 1);
    }
    right ^= this.p[17];
    return [right & MASK_64, left & MASK_64];
  }

  round(a, b, roundNumber) {
    const s = this.s;
    const i0 = byteAt(b, 24);
    const i1 = byteAt(b, 16);
    const i2 = byteAt(b, 8);
    const i3 = byteAt(b, 0);
    const first = (s[0][i0] + s[1][i1]) ^ s[2][i2];
    const second = first + s[3][i3];
    let pIndex = roundNumber;
    if (roundNumber === 1) pIndex = 3;
    else if (roundNumber === 2) pIndex = 4;
    else if (roundNumber === 3) pIndex = 1;
    else if (roundNumber === 4) pIndex = 2;
    return (second ^ this.p[pIndex] ^ a) & MASK_64;
  }

  encryptWords(left, right) {
    left ^= this.p[0];
    for (let round = 1; round <= 16; round += 2) {
      right = this.round(right, left, round);
      left = this.round(left, right, round + 1);
    }
    right ^= this.p[17];
    return [right & MASK_64, left & MASK_64];
  }

  decryptWords(left, right) {
    left ^= this.p[17];
    for (let round = 16; round > 0; round -= 2) {
      right = this.round(right, left, round);
      left = this.round(left, right, round - 1);
    }
    right ^= this.p[0];
    return [right & MASK_64, left & MASK_64];
  }

  transform(bytes, decrypt) {
    const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const output = input.slice();
    const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
    const fullLength = input.length - (input.length % 8);

    for (let offset = 0; offset < fullLength; offset += 8) {
      let left = BigInt(view.getUint32(offset, true));
      let right = BigInt(view.getUint32(offset + 4, true));
      [left, right] = decrypt ? this.decryptWords(left, right) : this.encryptWords(left, right);
      view.setUint32(offset, Number(left & MASK_32), true);
      view.setUint32(offset + 4, Number(right & MASK_32), true);
    }
    return output;
  }

  decrypt(bytes) {
    return this.transform(bytes, true);
  }

  encrypt(bytes) {
    return this.transform(bytes, false);
  }
}
