import { useEffect, useLayoutEffect, useRef } from "react";

/** The mark under the chosen item. It slides there when another one is chosen. Put it first inside the row of items. */
export default function Glide({ chosen = '[aria-pressed="true"], .active' }: { chosen?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const place = (still: boolean) => {
    const mark = ref.current, item = mark?.parentElement?.querySelector<HTMLElement>(chosen);
    if (!mark) return;
    if (!item) { mark.style.opacity = "0"; delete mark.dataset.set; return; }
    const first = still || !mark.dataset.set;
    mark.classList.toggle("still", first);
    Object.assign(mark.style, { left: `${item.offsetLeft}px`, top: `${item.offsetTop}px`, width: `${item.offsetWidth}px`, height: `${item.offsetHeight}px`, opacity: "1" });
    if (first) { void mark.offsetWidth; mark.classList.remove("still"); }
    mark.dataset.set = "1";
  };
  useLayoutEffect(() => place(false));
  useEffect(() => {
    const box = ref.current?.parentElement;
    if (!box) return;
    const watch = new ResizeObserver(() => place(true));
    watch.observe(box);
    void document.fonts?.ready.then(() => place(true));
    return () => watch.disconnect();
  }, []);
  return <span ref={ref} className="glide" aria-hidden="true" />;
}
