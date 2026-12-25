import { useEffect, useReducer, useRef } from 'react';

interface Size {
  width: number;
  height: number;
}

/** 观察元素内容区尺寸；用于精确计算预览舞台与时间轴坐标。 */
export function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const sizeRef = useRef<Size>({ width: 0, height: 0 });
  const [, forceRender] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => {
      const rect = node.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      if (width !== sizeRef.current.width || height !== sizeRef.current.height) {
        sizeRef.current = { width, height };
        forceRender();
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return { ref, size: sizeRef.current } as const;
}