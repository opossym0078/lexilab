// Minimal Self-Contained Offline QR Code SVG Generator (ISO/IEC 18004, Byte Mode, ECC Level L, Versions 1-14)
(function () {
  // Level L block specs: [eccPerBlock, group1Count, group1Data, group2Count, group2Data]
  const VERSION_SPECS_L = {
    1:  [7,  1, 19, 0, 0],
    2:  [10, 1, 34, 0, 0],
    3:  [15, 1, 55, 0, 0],
    4:  [20, 1, 80, 0, 0],
    5:  [26, 1, 108, 0, 0],
    6:  [18, 2, 68, 0, 0],
    7:  [20, 2, 78, 0, 0],
    8:  [24, 2, 97, 0, 0],
    9:  [30, 2, 116, 0, 0],
    10: [18, 2, 68, 2, 69],
    11: [20, 4, 81, 0, 0],
    12: [24, 2, 92, 2, 93],
    13: [26, 4, 107, 0, 0],
    14: [30, 3, 115, 1, 116]
  };

  const ALIGN_POS = {
    1: [],
    2: [6, 18],
    3: [6, 22],
    4: [6, 26],
    5: [6, 30],
    6: [6, 34],
    7: [6, 22, 38],
    8: [6, 24, 42],
    9: [6, 26, 46],
    10: [6, 28, 50],
    11: [6, 30, 54],
    12: [6, 32, 58],
    13: [6, 34, 62],
    14: [6, 26, 46, 66]
  };

  // GF(256) with primitive polynomial 0x11D
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  }

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, eccLen) {
    const gen = rsGeneratorPoly(eccLen);
    const res = new Uint8Array(eccLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ res[0];
      for (let j = 0; j < eccLen - 1; j++) res[j] = res[j + 1];
      res[eccLen - 1] = 0;
      for (let j = 0; j < eccLen; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return res;
  }

  function utf8Bytes(str) {
    return new TextEncoder().encode(String(str || ''));
  }

  function pickVersion(byteLen) {
    for (let v = 1; v <= 14; v++) {
      const spec = VERSION_SPECS_L[v];
      const totalData = spec[1] * spec[2] + spec[3] * spec[4];
      const headerBits = 4 + (v <= 9 ? 8 : 16);
      const capBytes = Math.floor((totalData * 8 - headerBits) / 8);
      if (byteLen <= capBytes) return v;
    }
    throw new Error('Данные слишком длинные для QR-кода (макс. ~458 байт)');
  }

  function buildCodewords(bytes, version) {
    const spec = VERSION_SPECS_L[version];
    const eccLen = spec[0];
    const totalData = spec[1] * spec[2] + spec[3] * spec[4];

    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    // Byte mode = 0100
    pushBits(0b0100, 4);
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

    const maxBits = totalData * 8;
    const term = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      data.push(b);
    }
    let padIdx = 0;
    while (data.length < totalData) {
      data.push(padIdx % 2 === 0 ? 0xec : 0x11);
      padIdx++;
    }

    // Split into blocks and compute RS ECC
    const blocks = [];
    let offset = 0;
    for (let g = 0; g < spec[1]; g++) {
      const slice = data.slice(offset, offset + spec[2]);
      offset += spec[2];
      blocks.push({ data: slice, ecc: rsRemainder(slice, eccLen) });
    }
    for (let g = 0; g < spec[3]; g++) {
      const slice = data.slice(offset, offset + spec[4]);
      offset += spec[4];
      blocks.push({ data: slice, ecc: rsRemainder(slice, eccLen) });
    }

    const out = [];
    const maxDataLen = Math.max(spec[2], spec[4] || 0);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of blocks) {
        if (i < blk.data.length) out.push(blk.data[i]);
      }
    }
    for (let i = 0; i < eccLen; i++) {
      for (const blk of blocks) out.push(blk.ecc[i]);
    }
    return out;
  }

  function createMatrix(version) {
    const size = 17 + version * 4;
    const mod = Array.from({ length: size }, () => new Uint8Array(size));
    const func = Array.from({ length: size }, () => new Uint8Array(size));

    const setFunc = (r, c, v) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      mod[r][c] = v ? 1 : 0;
      func[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr;
          const c = c0 + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const on =
            dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 &&
            (dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
             (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
          setFunc(r, c, on);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Dark module
    setFunc(4 * version + 9, 8, 1);

    // Alignment patterns (skip only the 3 finder corners; edge alignments validly overlay timing lines)
    const pos = ALIGN_POS[version] || [];
    const lastIdx = pos.length - 1;
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === lastIdx) || (i === lastIdx && j === 0)) continue;
        const r0 = pos[i];
        const c0 = pos[j];
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const on = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setFunc(r0 + dr, c0 + dc, on);
          }
        }
      }
    }

    // Reserve format info areas
    for (let i = 0; i < 9; i++) {
      if (!func[8][i]) setFunc(8, i, 0);
      if (!func[i][8]) setFunc(i, 8, 0);
    }
    for (let i = 0; i < 8; i++) {
      setFunc(8, size - 1 - i, 0);
      if (i < 7) setFunc(size - 1 - i, 8, 0);
    }

    // Version info (>= 7)
    if (version >= 7) {
      let rem = version;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ (((rem >>> 11) & 1) * 0x1f25);
      const bits = (version << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const bit = (bits >>> i) & 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunc(a, b, bit);
        setFunc(b, a, bit);
      }
    }

    return { size, mod, func };
  }

  function placeData(matrix, codewords) {
    const { size, mod, func } = matrix;
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let up = true;

    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < size; step++) {
        const r = up ? size - 1 - step : step;
        for (let lr = 0; lr < 2; lr++) {
          const c = right - lr;
          if (func[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          mod[r][c] = bit;
        }
      }
      up = !up;
    }
  }

  function maskBit(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2 + (r * c) % 3) === 0;
      case 6: return (((r * c) % 2 + (r * c) % 3) % 2) === 0;
      case 7: return (((r + c) % 2 + (r * c) % 3) % 2) === 0;
      default: return false;
    }
  }

  function drawFormatInfo(matrix, mask) {
    const { size, mod } = matrix;
    // ECC Level L = 01 (bits: 01xxx)
    const data = (0b01 << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ (((rem >>> 9) & 1) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;

    for (let i = 0; i < 15; i++) {
      const bit = (bits >>> i) & 1;
      // Copy 1 (top-left finder)
      if (i < 6) mod[i][8] = bit;
      else if (i === 6) mod[7][8] = bit;
      else if (i === 7) mod[8][8] = bit;
      else if (i === 8) mod[8][7] = bit;
      else mod[8][14 - i] = bit;

      // Copy 2 (top-right & bottom-left finders)
      if (i < 8) mod[8][size - 1 - i] = bit;
      else mod[size - 15 + i][8] = bit;
    }
  }

  function penaltyScore(mod, size) {
    let score = 0;
    // Rule 1: 5+ consecutive same-color modules in row/col
    for (let r = 0; r < size; r++) {
      let runColor = mod[r][0], runLen = 1;
      for (let c = 1; c < size; c++) {
        if (mod[r][c] === runColor) {
          runLen++;
        } else {
          if (runLen >= 5) score += 3 + (runLen - 5);
          runColor = mod[r][c];
          runLen = 1;
        }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c++) {
      let runColor = mod[0][c], runLen = 1;
      for (let r = 1; r < size; r++) {
        if (mod[r][c] === runColor) {
          runLen++;
        } else {
          if (runLen >= 5) score += 3 + (runLen - 5);
          runColor = mod[r][c];
          runLen = 1;
        }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
    }
    // Rule 2: 2x2 same-color blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = mod[r][c];
        if (v === mod[r][c + 1] && v === mod[r + 1][c] && v === mod[r + 1][c + 1]) score += 3;
      }
    }
    // Rule 3: 1:1:3:1:1 finder-like patterns
    const checkLine = (get, len) => {
      for (let i = 0; i <= len - 11; i++) {
        const a =
          get(i) === 1 && get(i + 1) === 0 && get(i + 2) === 1 && get(i + 3) === 1 &&
          get(i + 4) === 1 && get(i + 5) === 0 && get(i + 6) === 1 &&
          get(i + 7) === 0 && get(i + 8) === 0 && get(i + 9) === 0 && get(i + 10) === 0;
        const b =
          get(i) === 0 && get(i + 1) === 0 && get(i + 2) === 0 && get(i + 3) === 0 &&
          get(i + 4) === 1 && get(i + 5) === 0 && get(i + 6) === 1 &&
          get(i + 7) === 1 && get(i + 8) === 1 && get(i + 9) === 0 && get(i + 10) === 1;
        if (a || b) score += 40;
      }
    };
    for (let r = 0; r < size; r++) checkLine((c) => mod[r][c], size);
    for (let c = 0; c < size; c++) checkLine((r) => mod[r][c], size);
    // Rule 4: dark ratio
    let dark = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) dark += mod[r][c];
    }
    const pct = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function generateMatrix(text) {
    const bytes = utf8Bytes(text);
    const version = pickVersion(bytes.length);
    const codewords = buildCodewords(bytes, version);
    const base = createMatrix(version);
    placeData(base, codewords);

    let bestMask = 0;
    let bestScore = Infinity;
    let bestMod = null;

    for (let mask = 0; mask < 8; mask++) {
      const candidate = {
        size: base.size,
        mod: base.mod.map((row) => new Uint8Array(row)),
        func: base.func
      };
      for (let r = 0; r < candidate.size; r++) {
        for (let c = 0; c < candidate.size; c++) {
          if (!candidate.func[r][c] && maskBit(mask, r, c)) {
            candidate.mod[r][c] ^= 1;
          }
        }
      }
      drawFormatInfo(candidate, mask);
      const sc = penaltyScore(candidate.mod, candidate.size);
      if (sc < bestScore) {
        bestScore = sc;
        bestMask = mask;
        bestMod = candidate.mod;
      }
    }

    return { size: base.size, mod: bestMod, mask: bestMask, version };
  }

  function renderSvg(text, opts = {}) {
    const sizePx = opts.size || 220;
    const margin = Number.isFinite(opts.margin) ? opts.margin : 3;
    const fg = opts.fg || '#141926';
    const bg = opts.bg || '#FFFFFF';
    const qr = generateMatrix(text);
    const total = qr.size + margin * 2;
    let d = '';
    for (let r = 0; r < qr.size; r++) {
      const y = r + margin;
      for (let c = 0; c < qr.size; c++) {
        if (qr.mod[r][c]) {
          d += `M${c + margin},${y}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="QR-код для подключения устройства"><rect width="${total}" height="${total}" fill="${bg}"/><path d="${d}" fill="${fg}"/></svg>`;
  }

  window.QrCode = { renderSvg };
})();
