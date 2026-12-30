import { crc32, deflateSync } from 'node:zlib';
import { validationError } from '../errors';

// Accept only one fixed-size RGBA raster. No user-controlled file paths, metadata,
// encoded image streams or dimensions reach native codecs in the main process.
export function thumbnail(raw: string) {
  const pixels = Buffer.from(raw, 'base64');
  const side = 128,
    stride = side * 4;
  if (pixels.length !== side * stride || pixels.toString('base64') !== raw)
    throw validationError({ photoPixels: 'Choose a valid product image.' });
  const chunk = (name: string, data: Buffer) => {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length);
    out.write(name, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side);
  header.writeUInt32BE(side, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Buffer.alloc(side * (stride + 1));
  for (let y = 0; y < side; y++)
    pixels.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return (
    'data:image/png;base64,' +
    Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(rows)),
      chunk('IEND', Buffer.alloc(0)),
    ]).toString('base64')
  );
}
