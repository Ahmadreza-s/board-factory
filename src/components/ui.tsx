'use client';
import {
  cloneElement,
  isValidElement,
  useId,
  useEffect,
  useRef,
  type ReactElement,
  type ReactNode,
} from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
export function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => {
      if (d?.open) d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={'dialog ' + (wide ? 'wide' : '')}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
          onClose();
      }}
    >
      <motion.div
        initial={reduce ? false : { opacity: 0, y: 7 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18, ease: 'easeOut' }}
      >
        <div className="dialog-head">
          <h2>{title}</h2>
          <button className="iconbtn" aria-label="Close dialog" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
      </motion.div>
    </dialog>
  );
}
export function saveFile(
  name: string,
  content: string | Uint8Array | ArrayBuffer,
  type = 'text/plain;charset=utf-8',
) {
  const safe =
    typeof content === 'string' || content instanceof ArrayBuffer
      ? content
      : new Uint8Array(content).buffer;
  const url = URL.createObjectURL(new Blob([safe], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  const labelId = useId();
  const child =
    isValidElement(children) &&
    typeof children.type === 'string' &&
    ['select', 'input', 'textarea'].includes(children.type)
      ? cloneElement(children as ReactElement<{ 'aria-labelledby'?: string }>, {
          'aria-labelledby': labelId,
        })
      : children;
  return (
    <label className="field">
      <span id={labelId}>{label}</span>
      {child}
    </label>
  );
}
export function Note({ children, warn = false }: { children: ReactNode; warn?: boolean }) {
  return <p className={warn ? 'note amber' : 'note'}>{children}</p>;
}
