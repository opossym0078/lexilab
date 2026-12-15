// Pure Vanilla JS .docx unzipper & smart vocabulary extractor (zero external dependencies, 100% offline)
(function () {
  async function inflateRaw(compressedBytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Браузер не поддерживает DecompressionStream. Обнови Edge/Chrome.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([compressedBytes]).stream().pipeThrough(ds);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  // Parse ZIP via End of Central Directory (handles Word .docx data descriptors reliably)
  async function extractZipEntryText(arrayBuffer, targetName) {
    const view = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    const len = bytes.length;

    // Locate EOCD signature 0x06054b50 from end
    let eocdOffset = -1;
    const minPos = Math.max(0, len - 65557);
    for (let i = len - 22; i >= minPos; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) throw new Error('Файл не похож на корректный .docx (ZIP EOCD не найден)');

    const cdCount = view.getUint16(eocdOffset + 10, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    if (cdOffset >= len) throw new Error('Повреждённый каталог ZIP внутри .docx');
    const decoder = new TextDecoder('utf-8');

    let pos = cdOffset;
    for (let i = 0; i < cdCount; i++) {
      if (pos + 46 > len) throw new Error('Неожиданный конец заголовка ZIP');
      if (view.getUint32(pos, true) !== 0x02014b50) break;
      const method = view.getUint16(pos + 10, true);
      const compSize = view.getUint32(pos + 20, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const localHeaderOffset = view.getUint32(pos + 42, true);
      if (pos + 46 + nameLen + extraLen + commentLen > len) throw new Error('Повреждённая запись каталога ZIP');
      const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));

      if (name === targetName) {
        if (localHeaderOffset + 30 > len || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
          throw new Error('Повреждён локальный заголовок ZIP');
        }
        const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
        const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
        if (dataStart + compSize > len) throw new Error('Повреждённые сжатые данные внутри .docx');
        const compressed = bytes.subarray(dataStart, dataStart + compSize);

        if (method === 0) return decoder.decode(compressed);
        if (method === 8) {
          const out = await inflateRaw(compressed);
          return decoder.decode(out);
        }
        throw new Error(`Неподдерживаемый метод сжатия ZIP: ${method}`);
      }
      pos += 46 + nameLen + extraLen + commentLen;
    }
    throw new Error(`Внутри .docx не найден ${targetName}`);
  }

  function hasCyrillic(str) {
    return /[а-яА-ЯёЁ]/.test(str || '');
  }
  function hasLatin(str) {
    return /[A-Za-z]/.test(str || '');
  }

  function extractSentenceAround(fullText, matchIndex) {
    // Strip inline Russian glosses from the captured English sentence
    const cleaned = fullText.replace(/\s*\([а-яА-ЯёЁ][^)]{0,60}\)/g, '');
    const sentences = cleaned.split(/(?<=[.!?])\s+/);
    if (sentences.length === 1) return cleaned.trim();
    // Pick sentence with best overlap near index ratio
    let acc = 0;
    const ratio = matchIndex / Math.max(1, fullText.length);
    const approxPos = Math.floor(ratio * cleaned.length);
    for (const s of sentences) {
      acc += s.length + 1;
      if (acc >= approxPos) return s.trim();
    }
    return sentences[0].trim();
  }

  function collectBlockNodes(parent, out) {
    if (!parent || !parent.childNodes) return;
    for (let i = 0; i < parent.childNodes.length; i++) {
      const node = parent.childNodes[i];
      if (node.localName === 'tbl' || node.localName === 'p') {
        out.push(node);
      } else if (node.localName === 'sdt' || node.localName === 'sdtContent') {
        collectBlockNodes(node, out);
      }
    }
  }

  async function parseDocxFile(file) {
    const buf = await file.arrayBuffer();
    const xmlStr = await extractZipEntryText(buf, 'word/document.xml');
    const doc = new DOMParser().parseFromString(xmlStr, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) {
      throw new Error('Повреждённый XML внутри .docx');
    }
    const wNS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

    const items = [];
    const seen = new Set();
    const pushItem = (en, ru, ipa = '', example = '', section = '') => {
      const cleanEn = (en || '').replace(/^[\d.\)\s•\-–—]+/, '').replace(/\s+/g, ' ').trim();
      const cleanRu = (ru || '').replace(/\s+/g, ' ').trim();
      if (!cleanEn || !cleanRu || !hasLatin(cleanEn) || !hasCyrillic(cleanRu)) return;
      if (cleanEn.length > 90) return;
      const key = cleanEn.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      items.push({
        en: cleanEn,
        ipa: (ipa || '').trim(),
        ru: cleanRu,
        example: (example || '').trim(),
        cloze: cleanEn.replace(/^to\s+/i, '').replace(/\s*\([^)]*\)/g, '').split('/')[0].trim(),
        section: section || file.name.replace(/\.docx$/i, '')
      });
    };

    const getText = (el) => {
      const ts = el.getElementsByTagNameNS(wNS, 't');
      let out = '';
      for (let i = 0; i < ts.length; i++) out += ts[i].textContent || '';
      return out.trim();
    };

    const getParagraphAnnotated = (pEl) => {
      const runs = pEl.getElementsByTagNameNS(wNS, 'r');
      let full = '';
      const hlSpans = [];
      for (let i = 0; i < runs.length; i++) {
        const r = runs[i];
        const ts = r.getElementsByTagNameNS(wNS, 't');
        let txt = '';
        for (let j = 0; j < ts.length; j++) txt += ts[j].textContent || '';
        if (!txt) continue;
        const hl = r.getElementsByTagNameNS(wNS, 'highlight');
        const start = full.length;
        full += txt;
        if (hl.length > 0) {
          if (hlSpans.length && hlSpans[hlSpans.length - 1].end === start) {
            hlSpans[hlSpans.length - 1].end = full.length;
            hlSpans[hlSpans.length - 1].text += txt;
          } else {
            hlSpans.push({ start, end: full.length, text: txt });
          }
        }
      }
      return { text: full.trim(), raw: full, hlSpans };
    };

    const body = doc.getElementsByTagNameNS(wNS, 'body')[0];
    if (!body) return [];

    let currentSection = file.name.replace(/\.docx$/i, '');
    const blockNodes = [];
    collectBlockNodes(body, blockNodes);

    for (let i = 0; i < blockNodes.length; i++) {
      const node = blockNodes[i];
      if (node.localName === 'tbl') {
        const rows = node.getElementsByTagNameNS(wNS, 'tr');
        for (let r = 0; r < rows.length; r++) {
          const cells = rows[r].getElementsByTagNameNS(wNS, 'tc');
          const vals = [];
          for (let c = 0; c < cells.length; c++) vals.push(getText(cells[c]));
          // Skip header rows
          if (vals.some((v) => /^(слово|word|оригинал|№)$/i.test(v))) continue;
          if (vals.length >= 4 && /^\d+$/.test(vals[0])) {
            // Format: № | Word | IPA | Translation (like Hawking_vocabulary.docx)
            pushItem(vals[1], vals[3], vals[2], '', currentSection);
          } else if (vals.length === 3 && hasLatin(vals[0]) && hasCyrillic(vals[2])) {
            pushItem(vals[0], vals[2], vals[1], '', currentSection);
          } else if (vals.length >= 2) {
            if (hasLatin(vals[0]) && hasCyrillic(vals[1])) pushItem(vals[0], vals[1], '', '', currentSection);
            else if (hasCyrillic(vals[0]) && hasLatin(vals[1])) pushItem(vals[1], vals[0], '', '', currentSection);
          }
        }
      } else if (node.localName === 'p') {
        const { text: line, raw, hlSpans } = getParagraphAnnotated(node);
        if (!line) continue;

        // Pattern A: Word | /ipa/ — Translation (like Emotions docx)
        const mPipe = line.match(/^([A-Za-z][^|]{0,70})\|\s*(\/[^—–-]+\/)\s*[—–-]\s*(.+)$/);
        if (mPipe && hasCyrillic(mPipe[3])) {
          pushItem(mPipe[1], mPipe[3], mPipe[2], '', currentSection);
          continue;
        }

        // Pattern B: Vocab list line "Word — Translation" (ensure right side starts with Russian or mostly Russian, not English prose with em-dash)
        const mDash = line.match(/^([A-Za-z][^—–]{1,65}?)\s+[—–-]\s+(.+)$/);
        const leftWords = mDash ? mDash[1].trim().split(/\s+/).length : 99;
        const rightStartsRu = mDash ? /^[\s«"'(0-9]*[а-яА-ЯёЁ]/.test(mDash[2]) : false;
        if (mDash && leftWords <= 7 && rightStartsRu && !hasCyrillic(mDash[1].replace(/\([^)]*\)/g, ''))) {
          pushItem(mDash[1], mDash[2], '', '', currentSection);
          continue;
        }

        // Pattern C: Inline highlighted/parenthesized glosses inside English running text
        // e.g. "...could reshape (перекроить) how future medicines..." or "==utter joy== (безграничная радость)"
        if (hasLatin(raw) && hasCyrillic(raw) && /\([а-яА-ЯёЁ][^)]{1,60}\)/.test(raw)) {
          const parenRe = /\(([а-яА-ЯёЁ][^)]{1,60})\)/g;
          let m;
          let foundInline = false;
          while ((m = parenRe.exec(raw)) !== null) {
            const ru = m[1].trim();
            const beforeIdx = m.index;
            let candidate = '';
            // 1) Check if an English highlighted span ends right before '('
            const nearHl = hlSpans.find((sp) => hasLatin(sp.text) && !hasCyrillic(sp.text) && sp.end <= beforeIdx && (beforeIdx - sp.end) <= 4);
            if (nearHl) {
              candidate = nearHl.text.replace(/^[\s"'«]+|[\s"'».,;:!?]+$/g, '').trim();
            } else {
              // 2) Grab the word right before '(' (plus phrasal particle if applicable, e.g. "turns out", "figured out", "off duty")
              const sliceBefore = raw.slice(Math.max(0, beforeIdx - 40), beforeIdx).trimEnd();
              const phrasal = sliceBefore.match(/([A-Za-z][A-Za-z'’-]+\s+(?:out|up|in|off|on|away|down|over|back|into|about|duty|repair))$/i);
              if (phrasal) {
                candidate = phrasal[1];
              } else {
                const oneWord = sliceBefore.match(/([A-Za-z][A-Za-z'’-]+)$/);
                if (oneWord) candidate = oneWord[1];
              }
            }
            if (candidate) {
              const ex = extractSentenceAround(raw, m.index);
              pushItem(candidate, ru, '', ex.length <= 240 ? ex : '', currentSection);
              foundInline = true;
            }
          }
          if (foundInline) continue;
        }

        // Otherwise check if short section header
        if (line.length <= 55 && !/[.!?]$/.test(line)) {
          currentSection = line;
        }
      }
    }

    return items;
  }

  window.DocxImporter = {
    parseDocxFile
  };
})();
