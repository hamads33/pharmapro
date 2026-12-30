import { Artwork } from '../products/Artwork';
import { useId } from 'react';
import type { CheckoutProduct } from '@pharmapro/contracts';

export function PackArt({
  product: p,
  className,
}: {
  product: CheckoutProduct;
  className: string;
}) {
  return <Artwork product={p} className={className} />;
}
export function PackIllustration({ form, className }: { form: string; className: string }) {
  const id = useId();
  const metal = 'url(#' + id + ')';
  return (
    <svg aria-hidden className={className} viewBox="0 0 100 100">
      <defs>
        <linearGradient id={id}>
          {['#aaa', '#eee', '#fff', '#ddd', '#aaa'].map((color, i) => (
            <stop key={color} offset={i / 4} stopColor={color} />
          ))}
        </linearGradient>
      </defs>
      <ellipse cx="50" cy="92" rx="39" ry="4" fill="#888" opacity=".22" />
      {/tablet|strip/i.test(form) ? (
        <g transform="rotate(26 50 50)">
          <rect x="21" y="10" width="58" height="80" rx="6" fill={metal} />
          {[24, 50, 76].flatMap((y) =>
            [36, 64].map((x) => (
              <g key={x + y}>
                <circle cx={x} cy={y + 2} r="10" fill="#bbb" />
                <circle cx={x} cy={y} r="10" fill="white" stroke="#ddd" />
                <path d={`M${x - 8} ${y}h16`} stroke="#ccc" />
              </g>
            )),
          )}
        </g>
      ) : /capsule/i.test(form) ? (
        <g transform="rotate(-32 50 50)">
          <rect x="9" y="32" width="82" height="36" rx="18" fill={metal} />
          <path d="M50 32H27a18 18 0 0 0 0 36H50Z" fill="#111" />
          <path d="M20 39h19" stroke="#aaa" />
        </g>
      ) : /tube|cream|ointment|gel/i.test(form) ? (
        <>
          <path d="M25 12h50l-6 70H31Z" fill={metal} />
          <path d="M28 46h44l-2 17H30ZM33 83h34v10H33Z" />
        </>
      ) : /bottle|spray|syrup|suspension|injection|vial|drops/i.test(form) ? (
        <g transform={/vial|injection/i.test(form) ? 'translate(10 20) scale(.8)' : undefined}>
          <path d="M37 18h26v10q10 2 10 14v44q0 6-6 6H33q-6 0-6-6V42q0-12 10-14Z" fill={metal} />
          <rect x="35" y="12" width="30" height="12" rx="3" />
          <path d="M27 42h46v35H27Z" />
          {/bottle/i.test(form) ? (
            <circle cx="50" cy="59" r="10" fill="white" />
          ) : (
            <path d="M50 49v20M40 59h20" stroke="white" strokeWidth="5" />
          )}
        </g>
      ) : (
        <>
          <rect x="20" y="19" width="60" height="70" rx="4" fill={metal} />
          <path d="M20 56h60v16H20Z" />
        </>
      )}
    </svg>
  );
}
