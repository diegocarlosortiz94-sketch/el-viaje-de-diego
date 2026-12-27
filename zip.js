// ZIP sin compresión: la copia se puede abrir en cualquier PC, sin esta app.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// Cada campo es [valor, bytes]
function pack(fields) {
  const v = new DataView(new ArrayBuffer(fields.reduce((n, f) => n + f[1], 0)));
  let p = 0;
  for (const [val, size] of fields) {
    size === 4 ? v.setUint32(p, val, true) : v.setUint16(p, val, true);
    p += size;
  }
  return v.buffer;
}

export async function zip(files) {
  const parts = [], central = [];
  let offset = 0, centralSize = 0;
  for (const { name, blob } of files) {
    const n = new TextEncoder().encode(name);
    const sum = crc(new Uint8Array(await blob.arrayBuffer()));
    // versión, UTF-8, sin compresión, hora, fecha (1/1/1980), crc, tamaños, nombre, extra
    const common = [[20, 2], [0x800, 2], [0, 2], [0, 2], [33, 2], [sum, 4], [blob.size, 4], [blob.size, 4], [n.length, 2], [0, 2]];
    parts.push(pack([[0x04034b50, 4], ...common]), n, blob);
    central.push(pack([[0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]), n);
    offset += 30 + n.length + blob.size;
    centralSize += 46 + n.length;
    if (offset > 0xF0000000) throw new Error('La copia supera los 4 GB.');
  }
  const end = pack([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [centralSize, 4], [offset, 4], [0, 2]]);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

export async function unzip(file) {
  const view = async (a, b) => new DataView(await file.slice(a, b).arrayBuffer());
  const base = Math.max(0, file.size - 65557);
  const tail = await view(base, file.size);
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Ese archivo no es una copia del cuaderno.');
  const count = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), start = tail.getUint32(e + 16, true);
  const dir = await view(start, start + size);
  const out = new Map();
  for (let i = 0, p = 0; i < count; i++) {
    if (dir.getUint16(p + 10, true) !== 0) throw new Error('La copia fue modificada con otro programa.');
    const len = dir.getUint32(p + 24, true), nameLen = dir.getUint16(p + 28, true);
    const skip = nameLen + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
    const at = dir.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, nameLen));
    const head = await view(at, at + 30);
    const data = at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    out.set(name, file.slice(data, data + len));
    p += 46 + skip;
  }
  return out;
}
