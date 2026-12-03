import "server-only";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DOC = "application/msword";
const XLS = "application/vnd.ms-excel";

function detectOpenXml(bytes: Buffer): string | null {
  // Look at the ZIP central directory without inflating untrusted entries.
  const firstPossibleEnd = Math.max(0, bytes.length - 22 - 65535);
  for (let end = bytes.length - 22; end >= firstPossibleEnd; end--) {
    if (bytes.readUInt32LE(end) !== 0x06054b50 ||
        end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length) continue;

    let offset = bytes.readUInt32LE(end + 16);
    if (offset + bytes.readUInt32LE(end + 12) !== end) return null;

    const names = new Set<string>();
    const entries = bytes.readUInt16LE(end + 10);
    for (let entry = 0; entry < entries; entry++) {
      if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014b50) return null;
      const nameEnd = offset + 46 + bytes.readUInt16LE(offset + 28);
      const next = nameEnd + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
      if (next > end) return null;
      names.add(bytes.toString("utf8", offset + 46, nameEnd));
      offset = next;
    }

    if (offset !== end || !names.has("[Content_Types].xml")) return null;
    const word = names.has("word/document.xml");
    const excel = names.has("xl/workbook.xml");
    if (word === excel) return null;
    return word ? DOCX : XLSX;
  }
  return null;
}

function detectCompoundOffice(bytes: Buffer): string | null {
  if (bytes.length < 512 || bytes.readUInt16LE(28) !== 0xfffe) return null;
  const sectorShift = bytes.readUInt16LE(30);
  if (sectorShift !== 9 && sectorShift !== 12) return null;

  const sectorSize = 2 ** sectorShift;
  const sectorCount = Math.floor(bytes.length / sectorSize) - 1;
  const fatCount = bytes.readUInt32LE(44);
  if (fatCount > sectorCount) return null;

  // CFB stores directory-sector links in its FAT. Read only directory
  // metadata and bound all traversal by the number of sectors in the file.
  const readSector = (id: number) => id < sectorCount ? (id + 1) * sectorSize : null;
  const fatIds: number[] = [];
  for (let offset = 76; offset < 512 && fatIds.length < fatCount; offset += 4) {
    fatIds.push(bytes.readUInt32LE(offset));
  }
  let difatId = bytes.readUInt32LE(68);
  const seenDifat = new Set<number>();
  while (fatIds.length < fatCount) {
    const start = readSector(difatId);
    if (start === null || seenDifat.has(difatId)) return null;
    seenDifat.add(difatId);
    const nextIdOffset = start + sectorSize - 4;
    for (let offset = start; offset < nextIdOffset && fatIds.length < fatCount; offset += 4) {
      fatIds.push(bytes.readUInt32LE(offset));
    }
    difatId = bytes.readUInt32LE(nextIdOffset);
  }

  let word = false;
  let excel = false;
  let directoryId = bytes.readUInt32LE(48);
  const seenDirectory = new Set<number>();
  const fatEntriesPerSector = sectorSize / 4;
  while (directoryId !== 0xfffffffe) {
    const start = readSector(directoryId);
    if (start === null || seenDirectory.has(directoryId)) return null;
    seenDirectory.add(directoryId);
    for (let offset = start; offset < start + sectorSize; offset += 128) {
      const nameSize = bytes.readUInt16LE(offset + 64);
      if (bytes[offset + 66] !== 2 || nameSize < 4 || nameSize > 64 || nameSize % 2 !== 0) continue;
      const name = bytes.toString("utf16le", offset, offset + nameSize - 2);
      word ||= name === "WordDocument";
      excel ||= name === "Workbook" || name === "Book";
    }
    const fatId = fatIds[Math.floor(directoryId / fatEntriesPerSector)];
    const fatStart = readSector(fatId);
    if (fatStart === null) return null;
    directoryId = bytes.readUInt32LE(fatStart + 4 * (directoryId % fatEntriesPerSector));
  }
  if (word === excel) return null;
  return word ? DOC : XLS;
}

export function detectResourceUploadMime(buffer: ArrayBuffer, fileName: string): string | null {
  const bytes = Buffer.from(buffer);
  const startsWith = (signature: string) =>
    bytes.subarray(0, signature.length / 2).equals(Buffer.from(signature, "hex"));

  if (startsWith("89504e470d0a1a0a")) return "image/png";
  if (startsWith("ffd8ff")) return "image/jpeg";
  if (startsWith("474946383761") || startsWith("474946383961")) return "image/gif";
  if (bytes.toString("latin1", 0, 4) === "RIFF" &&
      bytes.toString("latin1", 8, 12) === "WEBP" &&
      ["VP8 ", "VP8L", "VP8X"].includes(bytes.toString("latin1", 12, 16))) return "image/webp";
  if (startsWith("255044462d")) return "application/pdf";
  if (startsWith("504b0304")) return detectOpenXml(bytes);
  if (startsWith("d0cf11e0a1b11ae1")) return detectCompoundOffice(bytes);

  // Plain text and CSV have no magic bytes. Require valid text, and use
  // the CSV extension only to distinguish two already-validated text types.
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  if (!content || /[\p{Cc}]/u.test(content.replace(/[\t\r\n]/g, "")) ||
      /^\s*</u.test(content)) return null;
  return /\.csv$/i.test(fileName) ? "text/csv" : "text/plain";
}
