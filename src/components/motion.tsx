import { useEffect, useId, useRef, type ReactNode } from "react";
import { animate, motion, useMotionValue, useReducedMotion, useSpring, useTransform, type Transition, type Variants } from "motion/react";

/**
 * 梦幻记账统一动画语言：「宣纸落墨 · 漆木轻扣」
 *
 * 所有弹簧、曲线、编排常量集中于此，避免各页面散落魔法数字。
 */

/** 漆木轻扣：用于共享元素滑块（侧边栏 / 分段控件）、指示器落位 */
export const SPRING_SNAP: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 26,
  mass: 0.75,
};

/** 宣纸舒展：用于弹窗、卡片布局变换、展开区域 */
export const SPRING_GENTLE: Transition = {
  type: "spring",
  stiffness: 280,
  damping: 30,
  mass: 0.85,
};

/** 指尖微颤：用于按钮按压、排序箭头、图表悬浮点 */
export const SPRING_MICRO: Transition = {
  type: "spring",
  stiffness: 580,
  damping: 36,
  mass: 0.5,
};

/** 落墨缓动：用于透明度、模糊、SVG 路径绘入 */
export const EASE_INK: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** 收笔缓动：用于退场、关闭 */
export const EASE_EXIT: [number, number, number, number] = [0.4, 0, 1, 1];

/** 列表/卡片错峰容器 */
export const staggerContainer: Variants = {
  hidden: {},
  show: {
    transition: {
      staggerChildren: 0.035,
      delayChildren: 0.02,
    },
  },
};

/** 通用元素浮现（克制位移 + 微模糊收敛） */
export const fadeRiseItem: Variants = {
  hidden: { opacity: 0, y: 8, filter: "blur(2px)" },
  show: {
    opacity: 1,
    y: 0,
    filter: "blur(0px)",
    transition: { duration: 0.28, ease: EASE_INK },
  },
};

/** 通用面板切换（图表 ↔ 数据表、子视图切换） */
export const panelSwap: Variants = {
  initial: { opacity: 0, y: 6, filter: "blur(3px)" },
  animate: {
    opacity: 1,
    y: 0,
    filter: "blur(0px)",
    transition: { duration: 0.22, ease: EASE_INK },
  },
  exit: {
    opacity: 0,
    y: -4,
    filter: "blur(2px)",
    transition: { duration: 0.14, ease: EASE_EXIT },
  },
};

/**
 * 保活页面容器：保留滚动位置、草稿与状态，但每次切入都重新播放空间落墨动效。
 */
export function PageTransition({ active, children }: { active: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <div className="page-pane" hidden={!active}>
      <motion.div
        className="page-pane-inner"
        initial={false}
        animate={
          active
            ? { opacity: 1, y: 0, scale: 1, filter: "none" }
            : { opacity: 0, y: reduced ? 0 : 10, scale: reduced ? 1 : 0.992, filter: reduced ? "none" : "blur(4px)" }
        }
        transition={
          active
            ? { duration: reduced ? 0.01 : 0.28, ease: EASE_INK }
            : { duration: 0.01 }
        }
      >
        {children}
      </motion.div>
    </div>
  );
}

/**
 * 共享元素滑动胶囊分段控件（基于 layoutId）
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  small = false,
  className = "",
  layoutId,
}: {
  value: T;
  options: readonly { key: T; label: string }[];
  onChange: (next: T) => void;
  small?: boolean;
  className?: string;
  layoutId?: string;
}) {
  const autoId = useId();
  const id = layoutId ?? `seg-${autoId}`;
  return (
    <div className={`seg ${small ? "small-seg" : ""} ${className}`} role="tablist">
      {options.map((opt) => {
        const active = value === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            role="tab"
            aria-selected={active}
            className={active ? "active" : ""}
            onClick={() => onChange(opt.key)}
          >
            {active && <motion.span className="seg-thumb" layoutId={id} transition={SPRING_SNAP} />}
            <span className="seg-label">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * 平滑数值滚动（用于 KPI 主数字），自动尊重 prefers-reduced-motion。
 */
export function NumberTicker({
  value,
  format,
  className,
}: {
  value: number;
  format: (v: number) => string;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const mv = useMotionValue(value);
  const spring = useSpring(mv, { stiffness: 180, damping: 28, mass: 0.8 });
  const text = useTransform(spring, (latest) => format(latest));
  const lastRef = useRef(value);

  useEffect(() => {
    if (reduced || !Number.isFinite(value)) {
      mv.jump(value);
      lastRef.current = value;
      return;
    }
    if (lastRef.current === value) return;
    lastRef.current = value;
    const ctrl = animate(mv, value, { duration: 0.42, ease: EASE_INK });
    return () => ctrl.stop();
  }, [value, reduced, mv]);

  if (!Number.isFinite(value)) return <span className={className}>—</span>;
  return <motion.span className={className}>{reduced ? format(value) : text}</motion.span>;
}
