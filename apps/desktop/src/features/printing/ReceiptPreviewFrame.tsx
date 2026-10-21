import { useState } from 'react';
import { cx } from '../../lib/cx';

/**
 * Shows the exact HTML document that is sent to the printer driver, at real size (1 CSS mm =
 * 1 mm at 100 % Windows scaling). Sandboxed without scripts; same-origin only so the frame can
 * be sized to the receipt's height.
 */
export function ReceiptPreviewFrame({
  html,
  paperWidthMm,
  title,
  className,
}: {
  html: string;
  paperWidthMm: number;
  title: string;
  className?: string;
}) {
  const [height, setHeight] = useState(480);
  return (
    <div
      className={cx(
        'mx-auto w-fit rounded-sm bg-white shadow-[0_1px_3px_rgb(0_0_0/0.12),0_8px_24px_rgb(0_0_0/0.08)] ring-1 ring-line',
        className,
      )}
    >
      <iframe
        title={title}
        sandbox="allow-same-origin"
        srcDoc={html}
        scrolling="no"
        onLoad={(e) => {
          const doc = e.currentTarget.contentDocument;
          if (doc) setHeight(Math.ceil(doc.body.getBoundingClientRect().height));
        }}
        style={{ width: `${paperWidthMm}mm`, height }}
        className="block border-0"
      />
    </div>
  );
}
