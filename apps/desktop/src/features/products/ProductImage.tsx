import { useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Artwork } from './Artwork';
type ImageEdit = { preview: string; pixels: string } | null | undefined;
export type { ImageEdit };
function dimensions(bytes: ArrayBuffer) {
  const b = new DataView(bytes);
  if (b.getUint32(0) === 0x89504e47 && b.getUint32(4) === 0x0d0a1a0a)
    return [b.getUint32(16), b.getUint32(20)] as const;
  if (b.getUint32(0) === 0x52494646 && b.getUint32(8) === 0x57454250) {
    const tag = b.getUint32(12);
    if (tag === 0x56503858)
      return [
        1 + (b.getUint32(24, true) & 0xffffff),
        1 + (b.getUint32(27, true) & 0xffffff),
      ] as const;
    if (tag === 0x56503820)
      return [b.getUint16(26, true) & 16383, b.getUint16(28, true) & 16383] as const;
    if (tag === 0x5650384c) {
      const v = b.getUint32(21, true);
      return [(v & 16383) + 1, ((v >>> 14) & 16383) + 1] as const;
    }
  }
  if (b.getUint16(0) === 0xffd8) {
    let i = 2;
    while (i + 9 < b.byteLength && b.getUint8(i) === 255) {
      const tag = b.getUint8(i + 1);
      if ([192, 193, 194].includes(tag)) return [b.getUint16(i + 7), b.getUint16(i + 5)] as const;
      const size = b.getUint16(i + 2);
      if (size < 2) break;
      i += size + 2;
    }
  }
  throw Error();
}
async function decode(file: File) {
  if (file.size > 5 * 1024 * 1024 || !['image/png', 'image/webp', 'image/jpeg'].includes(file.type))
    throw Error();
  const [w, h] = dimensions(await file.arrayBuffer());
  if (!w || !h || w * h > 16000000 || Math.max(w, h) > 8192) throw Error();
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    if (bitmap.width * bitmap.height !== w * h) throw Error();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const g = canvas.getContext('2d')!;
    const scale = 128 / Math.max(bitmap.width, bitmap.height);
    const width = bitmap.width * scale,
      height = bitmap.height * scale;
    g.drawImage(bitmap, (128 - width) / 2, (128 - height) / 2, width, height);
    const rgba = g.getImageData(0, 0, 128, 128).data;
    let raw = '';
    for (let i = 0; i < rgba.length; i += 4096)
      raw += String.fromCharCode(...rgba.subarray(i, i + 4096));
    return { pixels: btoa(raw), preview: canvas.toDataURL() };
  } finally {
    bitmap.close();
  }
}
export function ProductImage({
  product,
  change,
  setLoading,
}: {
  product: Parameters<typeof Artwork>[0]['product'];
  change: (next: ImageEdit) => void;
  setLoading: (v: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState(false);
  return (
    <div className="mt-3 flex items-center gap-3">
      <Artwork product={product} className="size-14 shrink-0" />
      <div>
        <h4 className="mb-1 text-sm font-medium">Product image (optional)</h4>
        <input
          hidden
          type="file"
          ref={input}
          accept="image/png,image/jpeg,image/webp"
          onChange={async (ev) => {
            const file = ev.target.files?.[0];
            ev.target.value = '';
            if (!file) return;
            setLoading(true);
            setError(false);
            try {
              change(await decode(file));
            } catch {
              setError(true);
            } finally {
              setLoading(false);
            }
          }}
        />
        <Button size="sm" variant="secondary" onClick={() => input.current?.click()}>
          {product.photo ? 'Replace' : 'Choose image'}
        </Button>
        {product.photo && (
          <>
            <Button size="sm" variant="ghost" onClick={() => change(null)}>
              Remove
            </Button>
            <Button size="sm" variant="ghost" onClick={() => change(null)}>
              Restore default
            </Button>
          </>
        )}
        {error && (
          <p role="alert" className="text-xs text-danger-700">
            Choose a valid PNG, JPEG or WebP up to 5 MB and 16 megapixels.
          </p>
        )}
      </div>
    </div>
  );
}
