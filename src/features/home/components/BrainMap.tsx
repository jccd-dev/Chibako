import gsap from "gsap";
import { memo, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { IconBrain, IconCalendar, IconCheckbox, IconFileText, IconTopologyStar, IconWallet } from "@tabler/icons-react";
import { VAULT_ORB_STATES, type VaultOrbState } from "../vault-orb-shapes";
import { VaultOrb } from "./VaultOrb";
import styles from "./HomeDashboard.module.css";

const sources = [
  ["Notes", IconFileText, "var(--graph-cluster-4)"], ["Tasks", IconCheckbox, "var(--graph-cluster-3)"], ["Calendar", IconCalendar, "var(--graph-cluster-1)"],
  ["Memory", IconBrain, "var(--graph-cluster-5)"], ["Finance", IconWallet, "var(--graph-cluster-2)"], ["Graph", IconTopologyStar, "var(--graph-cluster-0)"],
] as const;
export type Source = typeof sources[number][0];

function position(i: number, mobile: boolean) {
  const side = i < 3 ? -1 : 1;
  const row = i % 3 - 1;
  const height = mobile ? 1230 : 490;
  const x = 500 + side * (mobile ? (row ? 300 : 369) : (row ? 344 : 384));
  const y = height / 2 + row * (mobile ? 470 : 144);
  return { side, row, height, x, y };
}

const Strands = memo(function Strands({ mobile, active }: { mobile: boolean; active?: Source }) {
  const radius = mobile ? 218 : 159;
  const cy = mobile ? 615 : 245;
  return (
    <svg className={mobile ? styles.phone : styles.desktop} viewBox={`0 0 1000 ${cy * 2}`} aria-hidden="true">
      <g transform={`translate(500 ${cy})`} fill="none" stroke="var(--brand)">
        {[14, -8, 24].map((r, i) => <circle key={r} r={radius + r} strokeDasharray={["none", "1 5", "46 189"][i]} opacity={[.24,.42,.56][i]} />)}
        <circle r={radius} strokeWidth="4" strokeDasharray="1 6" opacity=".35" />
      </g>
      {sources.map(([name,,color], i) => {
        const { x, y, side, row } = position(i, mobile);
        const sx = x - side * (mobile ? (row ? 0 : 120) : 97);
        const sy = y - (mobile ? row * 105 : 0);
        const ex = 500 + side * radius * (row ? (mobile ? .63 : .86) : 1);
        const ey = cy + row * radius * (mobile ? .78 : .5);
        const strand = (j: number) => `M${sx} ${sy} C${sx+(ex-sx)*.48} ${sy+j*3} ${ex+(sx-ex)*.46} ${ey+j*9} ${ex} ${ey+j*3}`;
        return (
          <g key={name} data-source={name} fill={color} opacity={!active || active === name ? 1 : .32}>
            {[-4,-3,-2,-1,0,1,2,3,4].map(j => (
              <path key={j} fill="none" stroke={color} strokeWidth={j ? .8 : 1.6} opacity={j ? .35 : .95}
                d={strand(j)} />
            ))}
            <path data-pulse="" d={strand(0)}
              fill="none" stroke={color} strokeLinecap="round" strokeWidth="4" pathLength="1"
              strokeDasharray=".1 1.1" opacity="0" />
            <circle cx={sx} cy={sy} r="9" opacity=".16" />
            <circle cx={sx} cy={sy} r="3.5" />
            <circle cx={ex} cy={ey} r="3.5" />
          </g>
        );
      })}
    </svg>
  );
});

export function BrainMap({ details, active, searching, onSelect }: {
  details: Record<Source,string>; active?: Source; searching: boolean; onSelect: (source: Source) => void;
}) {
  const [state, setState] = useState<VaultOrbState>("idle");
  const stage = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      const map = stage.current!;
      gsap.from(map.querySelectorAll(":scope > svg"), {
        opacity: 0, duration: .42, ease: "power2.out", clearProps: "opacity",
      });
      gsap.from(map.querySelectorAll("button[data-node] i"), {
        scale: .84, opacity: 0, duration: .32, stagger: .045, ease: "power3.out",
        clearProps: "transform,opacity",
      });
    });
    return () => media.revert();
  }, []);

  useLayoutEffect(() => {
    if (!active) return;
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      const paths = stage.current!.querySelectorAll(`[data-source="${active}"] [data-pulse]`);
      gsap.fromTo(paths, { strokeDashoffset: .1, opacity: 1 }, {
        strokeDashoffset: -1, duration: .52, ease: "power1.inOut", clearProps: "strokeDashoffset,opacity",
      });
    });
    return () => media.revert();
  }, [active]);

  return (
    <div ref={stage} className={styles.stage}>
      <Strands mobile={false} active={active} />
      <Strands mobile active={active} />
      <details className={styles.orb}>
        <summary aria-label="Orb state" title="Change orb state">
          <VaultOrb state={searching ? "searching" : state} className={styles.brain} />
        </summary>
        <div role="group" aria-label="Orb state">
          {VAULT_ORB_STATES.map(s => <button key={s} aria-pressed={state === s} onClick={e => {
            setState(s);
            const menu = e.currentTarget.closest("details")!;
            menu.open = false;
            menu.querySelector("summary")?.focus();
          }}>{s}</button>)}
        </div>
      </details>
      {sources.map(([name, Icon, color], i) => {
        const wide = position(i,false), small = position(i,true);
        return (
          <button key={name} data-node="" className={styles.node} onClick={() => onSelect(name)}
            style={{ "--tone": color, "--x": wide.x/10+"%", "--y": wide.y/wide.height*100+"%",
              "--mx": small.x/10+"%", "--my": small.y/small.height*100+"%" } as CSSProperties}>
            <i><Icon size="55%" stroke={1.6} /></i><span>{name}<small>{details[name]}</small></span>
          </button>
        );
      })}
    </div>
  );
}
