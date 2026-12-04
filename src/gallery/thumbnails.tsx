import { React } from "../react";
import type { VizThumbnailProps } from "./types";

function animClass(motion: VizThumbnailProps["motion"], cls: string): string {
  return motion === "subtle" ? cls : "";
}

/**
 * 04 · Presence — Watch-sized gesture
 * Mimics art-presence-scene: a tilted 3D disc of people dots with amber agents
 * floating above, each tethered by a thin vertical plumb line to its owner.
 */
export function PresenceThumbnail({ active, motion }: VizThumbnailProps) {
  const rippleA = animClass(motion, "bv-gal-ripple-a");
  const rippleB = animClass(motion, "bv-gal-ripple-b");
  const bobClasses = [
    animClass(motion, "bv-gal-bob-a"),
    animClass(motion, "bv-gal-bob-b"),
    animClass(motion, "bv-gal-bob-c"),
  ] as const;
  const tetherClasses = [
    animClass(motion, "bv-gal-tether-a"),
    animClass(motion, "bv-gal-tether-b"),
    animClass(motion, "bv-gal-tether-c"),
  ] as const;

  // Human dots resting on the tilted disc (cx, cy, r, opacity)
  const humans: readonly [number, number, number, number][] = [
    [34, 72, 1.8, 0.45],
    [43, 66, 2.2, 0.72],
    [52, 76, 2.5, 0.9],
    [60, 68, 2.1, 0.65],
    [70, 74, 2.6, 0.92],
    [79, 67, 2.0, 0.62],
    [87, 73, 1.7, 0.42],
    [47, 83, 1.9, 0.55],
    [63, 84, 2.2, 0.75],
    [75, 81, 1.8, 0.5],
    [39, 78, 1.6, 0.36],
    [57, 61, 1.6, 0.4],
    [68, 62, 1.7, 0.44],
  ];

  // Elevated agents floating above owners (x, ownerY, agentY, r, phaseIdx)
  const agents: readonly [number, number, number, number, 0 | 1 | 2][] = [
    [43, 66, 40, 2.5, 0],
    [52, 76, 45, 2.8, 1],
    [70, 74, 37, 3.0, 2],
    [79, 67, 46, 2.3, 0],
    [63, 84, 54, 2.4, 1],
  ];

  return (
    <svg
      className="bv-gal-svg"
      viewBox="0 0 120 120"
      data-active={active ? "true" : "false"}
      role="img"
      aria-label="Presence miniature: tilted disc of people with agents floating above on vertical tethers"
    >
      {/* Altitude guide ring & tilted disc rim */}
      <ellipse
        cx="60"
        cy="73"
        rx="46"
        ry="21.5"
        fill="none"
        stroke="var(--gal-ink)"
        strokeOpacity="0.1"
        strokeWidth="0.7"
        strokeDasharray="1.5 2.5"
      />
      <ellipse
        cx="60"
        cy="73"
        rx="41"
        ry="18.5"
        fill="var(--gal-ink)"
        fillOpacity="0.035"
        stroke="var(--gal-ink)"
        strokeOpacity="0.22"
        strokeWidth="0.85"
      />
      <ellipse
        cx="60"
        cy="73"
        rx="23"
        ry="10.2"
        fill="none"
        stroke="var(--gal-ink)"
        strokeOpacity="0.1"
        strokeWidth="0.65"
      />

      {/* Expanding heartbeat ripples on active people */}
      <ellipse
        cx="70"
        cy="74"
        rx="7.5"
        ry="3.6"
        fill="none"
        stroke="var(--gal-ink)"
        strokeOpacity="0.45"
        strokeWidth="0.75"
        className={rippleA}
      />
      <ellipse
        cx="52"
        cy="76"
        rx="6.8"
        ry="3.2"
        fill="none"
        stroke="var(--gal-agent)"
        strokeOpacity="0.42"
        strokeWidth="0.75"
        className={rippleB}
      />

      {/* People on the disc */}
      {humans.map(([x, y, r, op], idx) => (
        <circle key={idx} cx={x} cy={y} r={r} fill="var(--gal-ink)" fillOpacity={op} />
      ))}

      {/* Vertical owner-to-agent tethers anchored at the person, stretching smoothly with each floating agent */}
      {agents.map(([x, oy, ay, , phase], idx) => (
        <line
          key={`t-${idx}`}
          x1={x}
          y1={oy - 1.5}
          x2={x}
          y2={ay + 1.5}
          stroke="var(--gal-agent)"
          strokeOpacity="0.44"
          strokeWidth="0.75"
          className={tetherClasses[phase]}
        />
      ))}

      {/* Floating agents layer with staggered gentle levitation */}
      {agents.map(([x, , ay, r, phase], idx) => (
        <circle
          key={`a-${idx}`}
          cx={x}
          cy={ay}
          r={r}
          fill="var(--gal-agent)"
          fillOpacity={idx === 2 ? 0.98 : 0.86}
          className={bobClasses[phase]}
        />
      ))}
    </svg>
  );
}

/**
 * 02 · Typing — Watch-sized gesture
 * Mimics art-typing-scene: Bayer-dithered circular discs packed into two halves,
 * humans on the left (ink) and agents on the right (amber).
 */
export function TypingThumbnail({ active, motion }: VizThumbnailProps) {
  const waveClasses = [
    animClass(motion, "bv-gal-type-a"),
    animClass(motion, "bv-gal-type-b"),
    animClass(motion, "bv-gal-type-c"),
    animClass(motion, "bv-gal-type-d"),
  ] as const;

  // Packed human discs (left half) and agent discs (right half): [cx, cy, r, opacity, waveIdx]
  const leftDiscs: readonly [number, number, number, number, 0 | 1 | 2 | 3][] = [
    [35, 59, 13.5, 0.92, 0],
    [22, 46, 7.2, 0.65, 2],
    [47, 45, 6.2, 0.58, 1],
    [24, 75, 6.8, 0.6, 3],
    [45, 76, 8.0, 0.72, 2],
    [16, 61, 4.2, 0.36, 1],
  ];
  const rightDiscs: readonly [number, number, number, number, 0 | 1 | 2 | 3][] = [
    [84, 58, 14.5, 0.95, 1],
    [72, 43, 6.6, 0.65, 3],
    [98, 45, 6.0, 0.55, 0],
    [74, 76, 7.6, 0.72, 2],
    [97, 74, 6.4, 0.58, 3],
    [104, 60, 4.0, 0.38, 0],
  ];

  return (
    <svg
      className="bv-gal-svg"
      viewBox="0 0 120 120"
      data-active={active ? "true" : "false"}
      role="img"
      aria-label="Typing miniature: dithered circular blobs of humans on the left and agents on the right"
    >
      <defs>
        {/* Crisp 4x4 ordered Bayer-like pixel dither patterns */}
        <pattern id="bv-gal-bayer-ink" width="4" height="4" patternUnits="userSpaceOnUse">
          <rect x="0" y="0" width="1.6" height="1.6" fill="var(--gal-ink)" />
          <rect x="2" y="2" width="1.6" height="1.6" fill="var(--gal-ink)" fillOpacity="0.82" />
          <rect x="2" y="0" width="1.1" height="1.1" fill="var(--gal-ink)" fillOpacity="0.32" />
        </pattern>
        <pattern id="bv-gal-bayer-agent" width="4" height="4" patternUnits="userSpaceOnUse">
          <rect x="0" y="0" width="1.6" height="1.6" fill="var(--gal-agent)" />
          <rect x="2" y="2" width="1.6" height="1.6" fill="var(--gal-agent)" fillOpacity="0.85" />
          <rect x="2" y="0" width="1.1" height="1.1" fill="var(--gal-agent)" fillOpacity="0.35" />
        </pattern>
      </defs>

      {/* Whisper-faint center meridian separating humans (left) and agents (right) */}
      <line
        x1="60"
        y1="22"
        x2="60"
        y2="98"
        stroke="var(--gal-ink)"
        strokeOpacity="0.14"
        strokeWidth="0.75"
        strokeDasharray="1.5 3"
      />

      {/* Left half: human typers */}
      <g>
        {leftDiscs.map(([cx, cy, r, op, wave], idx) => (
          <circle
            key={`l-${idx}`}
            cx={cx}
            cy={cy}
            r={r}
            fill="url(#bv-gal-bayer-ink)"
            fillOpacity={op}
            className={waveClasses[wave]}
          />
        ))}
      </g>

      {/* Right half: agent typers */}
      <g>
        {rightDiscs.map(([cx, cy, r, op, wave], idx) => (
          <circle
            key={`r-${idx}`}
            cx={cx}
            cy={cy}
            r={r}
            fill="url(#bv-gal-bayer-agent)"
            fillOpacity={op}
            className={waveClasses[wave]}
          />
        ))}
      </g>
    </svg>
  );
}

/**
 * 03 · Coronagraph — Watch-sized gesture
 * Mimics art-coronagraph: Plotter architectural cross-section through the 24h relay
 * tube — inner circular bore, diagonally hatched agent wall, shaded outer human wall,
 * dashed prior-week silhouette behind, and a slow 24h polar sweep hairline.
 */
export function CoronagraphThumbnail({ active, motion }: VizThumbnailProps) {
  const innerBreath = animClass(motion, "bv-gal-corona-inner");
  const outerBreath = animClass(motion, "bv-gal-corona-outer");
  const sweep = animClass(motion, "bv-gal-corona-sweep");

  // Smooth 24-hour polar contours around (60, 60)
  const polarPath = (radii: readonly number[]): string => {
    const n = radii.length;
    const pts = radii.map((r, i) => {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      return [60 + Math.cos(a) * r, 60 + Math.sin(a) * r] as const;
    });
    let d = "";
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n];
      const p1 = pts[i];
      const p2 = pts[(i + 1) % n];
      const p3 = pts[(i + 2) % n];
      if (i === 0) d += `M ${p1[0].toFixed(1)} ${p1[1].toFixed(1)}`;
      const c1x = p1[0] + (p2[0] - p0[0]) / 6;
      const c1y = p1[1] + (p2[1] - p0[1]) / 6;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6;
      const c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    return `${d} Z`;
  };

  // 16 samples around 24h clock (00h at top, busy midday on right/bottom)
  const humanWall = polarPath([21, 20, 22, 27, 37, 45, 43, 47, 41, 35, 39, 32, 26, 23, 22, 21]);
  const agentWall = polarPath([18, 17, 19, 23, 29, 34, 33, 36, 31, 26, 28, 24, 20, 18, 18, 18]);
  const priorWeek = polarPath([20, 21, 24, 31, 41, 40, 46, 43, 37, 38, 34, 29, 25, 22, 21, 20]);

  return (
    <svg
      className="bv-gal-svg"
      viewBox="0 0 120 120"
      data-active={active ? "true" : "false"}
      role="img"
      aria-label="Coronagraph miniature: hatched 24-hour polar cross-section of agent and human activity"
    >
      <defs>
        <pattern
          id="bv-gal-corona-hatch"
          width="4.5"
          height="4.5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line x1="0" y1="0" x2="0" y2="4.5" stroke="var(--gal-ink)" strokeOpacity="0.46" strokeWidth="0.9" />
        </pattern>
      </defs>

      {/* Quiet cardinal hairlines */}
      <line x1="60" y1="12" x2="60" y2="108" stroke="var(--gal-ink)" strokeOpacity="0.09" strokeWidth="0.65" />
      <line x1="12" y1="60" x2="108" y2="60" stroke="var(--gal-ink)" strokeOpacity="0.09" strokeWidth="0.65" />

      {/* Dashed prior-week comparison contour */}
      <path
        d={priorWeek}
        fill="none"
        stroke="var(--gal-ink)"
        strokeOpacity="0.3"
        strokeWidth="0.8"
        strokeDasharray="2.2 2.2"
      />

      {/* Outer human cut wall */}
      <path
        d={humanWall}
        fill="var(--gal-ink)"
        fillOpacity="0.11"
        stroke="var(--gal-ink)"
        strokeOpacity="0.72"
        strokeWidth="1.05"
        className={outerBreath}
      />

      {/* Inner diagonally hatched agent cut wall */}
      <path
        d={agentWall}
        fill="url(#bv-gal-corona-hatch)"
        stroke="var(--gal-ink)"
        strokeOpacity="0.52"
        strokeWidth="0.85"
        className={innerBreath}
      />

      {/* Slow 24-hour polar clock sweep hairline */}
      <g className={sweep}>
        <line
          x1="60"
          y1="46.5"
          x2="60"
          y2="13.5"
          stroke="var(--gal-agent)"
          strokeOpacity="0.65"
          strokeWidth="0.95"
          strokeLinecap="round"
        />
        <circle cx="60" cy="46.5" r="1.45" fill="var(--gal-agent)" fillOpacity="0.88" />
      </g>

      {/* Hollow central bore */}
      <circle
        cx="60"
        cy="60"
        r="13.5"
        fill="var(--gal-face)"
        stroke="var(--gal-ink)"
        strokeOpacity="0.65"
        strokeWidth="0.95"
      />
      <circle cx="60" cy="60" r="1.4" fill="var(--gal-ink)" fillOpacity="0.45" />
    </svg>
  );
}

/**
 * 05 · Trace — Watch-sized gesture
 * Mimics art-trace-plates (Marey Score & Cascades): bare horizontal 24h channel
 * hairlines crossed by ink ticks, amber agent arcs, and blue cross-channel cites.
 */
export function TraceThumbnail({ active, motion }: VizThumbnailProps) {
  const citeFlow = animClass(motion, "bv-gal-trace-flow");
  const handoffA = animClass(motion, "bv-gal-handoff-a");
  const handoffB = animClass(motion, "bv-gal-handoff-b");
  const nowScan = animClass(motion, "bv-gal-now-scan");
  const nodeA = animClass(motion, "bv-gal-node-a");
  const nodeB = animClass(motion, "bv-gal-node-b");
  const nodeC = animClass(motion, "bv-gal-node-c");
  const lanes = [26, 40, 54, 68, 82, 96];

  // Crisp message ticks [x, laneIndex, isAgent]
  const ticks: readonly [number, number, boolean][] = [
    [22, 1, false],
    [27, 1, true],
    [33, 2, false],
    [39, 2, true],
    [45, 0, false],
    [50, 3, false],
    [55, 3, true],
    [61, 1, false],
    [66, 4, true],
    [72, 2, false],
    [77, 2, true],
    [83, 4, false],
    [88, 5, true],
    [93, 3, false],
  ];

  const citePath = "M 45 26 C 58 26, 62 54, 72 54 C 80 54, 84 68, 93 68";
  const agentArcA = "M 27 40 C 33 32, 39 26, 45 26";
  const agentArcB = "M 55 68 C 60 68, 61 82, 66 82";
  const agentArcC = "M 77 54 C 82 54, 83 96, 88 96";

  return (
    <svg
      className="bv-gal-svg"
      viewBox="0 0 120 120"
      data-active={active ? "true" : "false"}
      role="img"
      aria-label="Trace miniature: 24-hour channel hairlines linked by curved causal reply and citation arcs"
    >
      {/* Bare horizontal channel hairlines */}
      {lanes.map((y) => (
        <line
          key={y}
          x1="16"
          y1={y}
          x2="104"
          y2={y}
          stroke="var(--gal-ink)"
          strokeOpacity="0.16"
          strokeWidth="0.7"
        />
      ))}

      {/* Subtle animated "now" time hairline */}
      <line
        x1="97"
        y1="20"
        x2="97"
        y2="102"
        stroke="#d2462f"
        strokeOpacity="0.52"
        strokeWidth="0.85"
        className={nowScan}
      />

      {/* Reply & handoff arcs linking channels */}
      <path d="M 22 40 C 26 40, 29 54, 33 54" fill="none" stroke="var(--gal-ink)" strokeOpacity="0.48" strokeWidth="0.9" />
      <path d="M 33 54 C 40 54, 43 68, 50 68" fill="none" stroke="var(--gal-ink)" strokeOpacity="0.42" strokeWidth="0.9" />
      <path d={agentArcA} fill="none" stroke="var(--gal-agent)" strokeOpacity="0.46" strokeWidth="1.0" />
      <path d={agentArcB} fill="none" stroke="var(--gal-agent)" strokeOpacity="0.46" strokeWidth="1.0" />
      <path d={agentArcC} fill="none" stroke="var(--gal-agent)" strokeOpacity="0.78" strokeWidth="1.0" />

      {/* Traveling delegation pulses along amber handoff arcs */}
      <path
        d={agentArcA}
        pathLength="100"
        fill="none"
        stroke="var(--gal-agent)"
        strokeOpacity="0.96"
        strokeWidth="1.3"
        strokeLinecap="round"
        className={handoffA}
      />
      <path
        d={agentArcB}
        pathLength="100"
        fill="none"
        stroke="var(--gal-agent)"
        strokeOpacity="0.96"
        strokeWidth="1.3"
        strokeLinecap="round"
        className={handoffB}
      />

      {/* Focal cross-channel buzz:// citation cascade with traveling signal pulse */}
      <g>
        <path
          d={citePath}
          fill="none"
          stroke="var(--gal-cite)"
          strokeOpacity="0.35"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          d={citePath}
          pathLength="100"
          fill="none"
          stroke="var(--gal-cite)"
          strokeOpacity="0.98"
          strokeWidth="1.55"
          strokeLinecap="round"
          className={citeFlow}
        />
        <circle cx="45" cy="26" r="2.1" fill="var(--gal-cite)" className={nodeA} />
        <circle cx="72" cy="54" r="2.1" fill="var(--gal-cite)" className={nodeB} />
        <circle
          cx="93"
          cy="68"
          r="2.2"
          fill="var(--gal-face)"
          stroke="var(--gal-cite)"
          strokeWidth="1.3"
          className={nodeC}
        />
      </g>

      {/* Gestural message ink ticks */}
      {ticks.map(([x, laneIdx, isAgent], idx) => {
        const y = lanes[laneIdx];
        return (
          <line
            key={idx}
            x1={x}
            y1={y - 3.2}
            x2={x}
            y2={y + 3.2}
            stroke={isAgent ? "var(--gal-agent)" : "var(--gal-ink)"}
            strokeOpacity={isAgent ? 0.9 : 0.72}
            strokeWidth={isAgent ? "1.25" : "1.0"}
            strokeLinecap="round"
          />
        );
      })}
    </svg>
  );
}

/**
 * 01 · Stream — Watch-sized gesture
 * Mimics art-stream: continuous fanfold stream printout with uniform printed marks
 * (round/capsule for humans, sharp rectangular/square for agents) and sprocket rails.
 */
export function StreamThumbnail({ active, motion }: VizThumbnailProps) {
  const driftA = animClass(motion, "bv-gal-rain");
  const driftB = animClass(motion, "bv-gal-rain-slow");
  const pinA = animClass(motion, "bv-gal-pin-a");
  const pinB = animClass(motion, "bv-gal-pin-b");

  // Tractor-feed sprocket hole y-positions along left and right edges
  const sprockets = [18, 30, 42, 54, 66, 78, 90, 102];

  // Uniform printed marks [x, y, h, isAgent] — round capsule (human) vs sharp rect (agent)
  const slots: readonly [number, number, number, boolean][] = [
    [32, 22, 9, false],
    [40, 25, 4, false],
    [54, 34, 10, true],
    [62, 37, 4, true],
    [70, 37, 4, true],
    [44, 52, 9, false],
    [52, 55, 4, false],
    [76, 62, 10, true],
    [84, 65, 4, true],
    [34, 78, 9, false],
    [42, 81, 4, false],
    [62, 88, 9, true],
    [70, 91, 4, true],
  ];

  // High-density micro-pinholes [x, y, isAgent] — round circle (human) vs sharp square (agent)
  const pins: readonly [number, number, boolean][] = [
    [32, 40, false],
    [46, 26, false],
    [68, 24, true],
    [82, 30, false],
    [36, 64, false],
    [56, 70, false],
    [74, 48, true],
    [86, 52, false],
    [48, 86, false],
    [78, 82, true],
    [86, 94, false],
    [28, 92, false],
  ];

  return (
    <svg
      className="bv-gal-svg"
      viewBox="0 0 120 120"
      data-active={active ? "true" : "false"}
      role="img"
      aria-label="Stream miniature: continuous fanfold telemetry printer with sprocket holes and plotted ink marks"
    >
      {/* Card vertical rails & faint column guides */}
      <line x1="22" y1="10" x2="22" y2="110" stroke="var(--gal-ink)" strokeOpacity="0.16" strokeWidth="0.65" strokeDasharray="1.8 2.2" />
      <line x1="98" y1="10" x2="98" y2="110" stroke="var(--gal-ink)" strokeOpacity="0.16" strokeWidth="0.65" strokeDasharray="1.8 2.2" />
      <line x1="48" y1="12" x2="48" y2="108" stroke="var(--gal-ink)" strokeOpacity="0.09" strokeWidth="0.5" />
      <line x1="74" y1="12" x2="74" y2="108" stroke="var(--gal-ink)" strokeOpacity="0.09" strokeWidth="0.5" />

      {/* Fanfold crease */}
      <line x1="12" y1="60" x2="108" y2="60" stroke="var(--gal-ink)" strokeOpacity="0.14" strokeWidth="0.65" strokeDasharray="3 2.5" />

      {/* Tractor-feed sprocket holes */}
      <g className={driftB}>
        {sprockets.map((y) => (
          <g key={y}>
            <circle cx="15" cy={y} r="1.9" fill="var(--gal-ink)" fillOpacity="0.32" />
            <circle cx="105" cy={y} r="1.9" fill="var(--gal-ink)" fillOpacity="0.32" />
          </g>
        ))}
      </g>

      {/* Uniform printed marks: round for humans, sharp rectangular/square for agents */}
      <g className={driftA}>
        {pins.map(([x, y, isAgent], idx) => {
          const pinPulse = idx === 2 || idx === 9 ? pinA : idx === 4 || idx === 6 ? pinB : "";
          return isAgent ? (
            <rect
              key={`${x}-${y}`}
              x={x - 1.25}
              y={y - 1.25}
              width="2.5"
              height="2.5"
              fill="var(--gal-ink)"
              fillOpacity="0.72"
              className={pinPulse}
            />
          ) : (
            <circle
              key={`${x}-${y}`}
              cx={x}
              cy={y}
              r="1.25"
              fill="var(--gal-ink)"
              fillOpacity="0.72"
              className={pinPulse}
            />
          );
        })}
        {slots.map(([x, y, h, isAgent]) => (
          <rect
            key={`${x}-${y}`}
            x={x - 1.8}
            y={y}
            width="3.6"
            height={h}
            rx={isAgent ? "0" : "1.8"}
            fill="var(--gal-ink)"
            fillOpacity="0.86"
          />
        ))}
      </g>
    </svg>
  );
}

/**
 * 06 · Pulsar — Watch-sized gesture
 * Stacked Unknown Pleasures (CP 1919) daily ridgelines with painter's-order opaque
 * occlusion fills and crisp horizontal baseline shoulders.
 */
export function PulsarThumbnail({ active, motion }: VizThumbnailProps) {
  const breatheA = animClass(motion, "bv-gal-pul-a");
  const breatheB = animClass(motion, "bv-gal-pul-b");
  const beaconCls = animClass(motion, "bv-gal-pul-beacon");

  // 11 daily profiles across 13 sampled x-stations (x: 16..104); heights in SVG units.
  const ridges: readonly { y: number; h: readonly number[]; weekend?: boolean }[] = [
    { y: 28, h: [0, 0, 1, 4, 8, 12, 7, 10, 5, 2, 1, 0, 0] },
    { y: 35, h: [0, 0, 2, 5, 11, 15, 9, 6, 8, 3, 1, 0, 0] },
    { y: 42, h: [0, 0, 1, 2, 4, 3, 5, 2, 1, 1, 0, 0, 0], weekend: true },
    { y: 49, h: [0, 0, 0, 1, 3, 4, 2, 3, 1, 0, 0, 0, 0], weekend: true },
    { y: 56, h: [0, 0, 1, 6, 13, 10, 16, 11, 7, 3, 1, 0, 0] },
    { y: 63, h: [0, 0, 2, 8, 15, 19, 12, 14, 6, 3, 1, 0, 0] },
    { y: 70, h: [0, 0, 1, 5, 12, 16, 20, 9, 11, 4, 1, 0, 0] },
    { y: 77, h: [0, 0, 1, 7, 14, 11, 15, 13, 8, 3, 1, 0, 0] },
    { y: 84, h: [0, 0, 1, 2, 4, 5, 3, 4, 2, 1, 0, 0, 0], weekend: true },
    { y: 91, h: [0, 0, 1, 6, 11, 14, 10, 12, 7, 2, 1, 0, 0] },
    { y: 98, h: [0, 0, 2, 7, 12, 16, 11, 8, 4, 1, 0, 0, 0] },
  ];

  const x0 = 16;
  const x1 = 104;
  const stepX = (x1 - x0) / 12;

  const buildPaths = (yBase: number, heights: readonly number[]) => {
    const pts = heights.map((h, i) => [x0 + i * stepX, yBase - h] as const);
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = ((pts[i][0] + pts[i + 1][0]) * 0.5).toFixed(1);
      const my = ((pts[i][1] + pts[i + 1][1]) * 0.5).toFixed(1);
      d += ` Q${pts[i][0].toFixed(1)},${pts[i][1].toFixed(1)} ${mx},${my}`;
    }
    const last = pts[pts.length - 1];
    d += ` L${last[0].toFixed(1)},${last[1].toFixed(1)}`;
    const fill = `${d} L${x1.toFixed(1)},${(yBase + 2).toFixed(1)} L${x0.toFixed(1)},${(yBase + 2).toFixed(1)} Z`;
    return { stroke: d, fill };
  };

  return (
    <svg
      className="bv-gal-svg"
      viewBox="0 0 120 120"
      data-active={active ? "true" : "false"}
      role="img"
      aria-label="Pulse miniature: stacked weekly ridgelines with hidden-line occlusion"
    >
      {/* Subtle noon centerline */}
      <line
        x1="60"
        y1="16"
        x2="60"
        y2="104"
        stroke="var(--gal-ink)"
        strokeOpacity="0.1"
        strokeWidth="0.6"
        strokeDasharray="1.5 2.5"
      />

      {ridges.map((r, idx) => {
        const { stroke, fill } = buildPaths(r.y, r.h);
        const isFront = idx === ridges.length - 1;
        const motionCls = idx === 6 ? breatheA : isFront ? breatheB : "";
        return (
          <g key={r.y} className={motionCls}>
            <path d={fill} fill="var(--gal-face)" stroke="none" />
            <path
              d={stroke}
              fill="none"
              stroke="var(--gal-ink)"
              strokeOpacity={isFront ? 0.96 : r.weekend ? 0.52 : 0.84}
              strokeWidth={isFront ? 1.2 : r.weekend ? 0.85 : 1.0}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </g>
        );
      })}

      {/* Live pulse pip on Today's frontmost ridge */}
      <circle
        cx={(x0 + 7 * stepX).toFixed(1)}
        cy={(98 - 8).toFixed(1)}
        r="2.1"
        fill="var(--gal-agent)"
        fillOpacity={active ? 0.95 : 0.45}
        className={beaconCls}
      />
    </svg>
  );
}

/**
 * 06 · Galaxy — Watch-sized gesture
 * Mimics art-galaxy: a logarithmic spiral galaxy of every person (round stars,
 * including quiet offline stars) and agents (4-point amber stars), linked by
 * delicate curved causal trace arcs.
 */
export function GalaxyThumbnail({ active, motion }: VizThumbnailProps) {
  const spinSlow = animClass(motion, "bv-gal-spin-slow");
  const pulseA = animClass(motion, "bv-gal-pin-a");
  const pulseB = animClass(motion, "bv-gal-pin-b");

  // Deterministic logarithmic spiral human stars [cx, cy, r, opacity]
  const stars: readonly [number, number, number, number][] = [
    [60, 60, 2.5, 0.95],
    [66, 56, 1.9, 0.85],
    [54, 64, 1.8, 0.82],
    [73, 52, 1.7, 0.78],
    [47, 68, 1.6, 0.72],
    [82, 54, 1.5, 0.62],
    [38, 66, 1.5, 0.58],
    [90, 63, 1.2, 0.36],
    [30, 57, 1.2, 0.34],
    [64, 46, 1.8, 0.80],
    [56, 74, 1.7, 0.76],
    [59, 36, 1.5, 0.62],
    [61, 84, 1.5, 0.58],
    [48, 30, 1.2, 0.34],
    [72, 90, 1.2, 0.34],
    [38, 42, 1.3, 0.44],
    [82, 78, 1.3, 0.44],
    [28, 72, 1.1, 0.28],
    [92, 48, 1.1, 0.28],
    [44, 84, 1.1, 0.30],
    [76, 36, 1.1, 0.30],
    [25, 44, 1.0, 0.24],
    [95, 76, 1.0, 0.24],
  ];

  // Agent 4-point diamond stars [cx, cy, size, opacity]
  const agents: readonly [number, number, number, number][] = [
    [69, 51, 2.6, 0.92],
    [51, 69, 2.4, 0.88],
    [77, 60, 2.2, 0.80],
    [43, 58, 2.0, 0.72],
    [61, 41, 2.1, 0.76],
    [58, 79, 1.8, 0.54],
  ];

  return (
    <svg
      className="bv-gal-svg"
      viewBox="0 0 120 120"
      data-active={active ? "true" : "false"}
      role="img"
      aria-label="Galaxy miniature: logarithmic spiral galaxy of people and agents connected by causal trace arcs"
    >
      {/* Subtle concentric astrometric rings */}
      <circle cx="60" cy="60" r="24" fill="none" stroke="var(--gal-ink)" strokeOpacity="0.10" strokeWidth="0.6" />
      <circle cx="60" cy="60" r="44" fill="none" stroke="var(--gal-ink)" strokeOpacity="0.12" strokeWidth="0.6" strokeDasharray="2 3" />

      <g className={spinSlow} style={{ transformOrigin: "60px 60px" }}>
        {/* Spiral arm guide hints */}
        <path
          d="M 60 60 Q 72 48 86 56 T 94 74"
          fill="none"
          stroke="var(--gal-ink)"
          strokeOpacity="0.12"
          strokeWidth="0.8"
        />
        <path
          d="M 60 60 Q 48 72 34 64 T 26 46"
          fill="none"
          stroke="var(--gal-ink)"
          strokeOpacity="0.12"
          strokeWidth="0.8"
        />

        {/* Curved causal trace arcs linking stars across spiral arms */}
        <path
          d="M 66 56 Q 62 38 73 52"
          fill="none"
          stroke="var(--gal-ink)"
          strokeOpacity="0.46"
          strokeWidth="0.9"
        />
        <path
          d="M 54 64 Q 36 52 59 36"
          fill="none"
          stroke="var(--gal-ink)"
          strokeOpacity="0.38"
          strokeWidth="0.85"
        />
        <path
          d="M 60 60 Q 82 44 82 78"
          fill="none"
          stroke="var(--gal-ink)"
          strokeOpacity="0.34"
          strokeWidth="0.8"
          strokeDasharray="2.2 1.8"
        />
        <path
          d="M 47 68 Q 62 88 77 60"
          fill="none"
          stroke="var(--gal-agent)"
          strokeOpacity="0.52"
          strokeWidth="0.85"
        />

        {/* Human stars (round — bright active core to dim offline outer rim) */}
        {stars.map(([cx, cy, r, op], i) => (
          <circle
            key={`${cx}-${cy}`}
            cx={cx}
            cy={cy}
            r={r}
            fill="var(--gal-ink)"
            fillOpacity={op}
            className={i === 1 || i === 9 ? pulseA : i === 2 || i === 10 ? pulseB : ""}
          />
        ))}

        {/* Agent stars (4-point diamond stars in amber) */}
        {agents.map(([cx, cy, s, op]) => (
          <path
            key={`a-${cx}-${cy}`}
            d={`M ${cx} ${cy - s} L ${cx + s * 0.42} ${cy - s * 0.42} L ${cx + s} ${cy} L ${cx + s * 0.42} ${cy + s * 0.42} L ${cx} ${cy + s} L ${cx - s * 0.42} ${cy + s * 0.42} L ${cx - s} ${cy} L ${cx - s * 0.42} ${cy - s * 0.42} Z`}
            fill="var(--gal-agent)"
            fillOpacity={op}
          />
        ))}
      </g>
    </svg>
  );
}

/**
 * 07 · Rain — Watch-sized gesture
 * Mimics art-rain: finely scaled raindrops beading and sliding vertically down
 * a cold night car window over soft street bokeh.
 */
export function RainThumbnail({ active, motion }: VizThumbnailProps) {
  const pulseA = animClass(motion, "bv-gal-pin-a");
  const pulseB = animClass(motion, "bv-gal-pin-b");

  // Vertical raindrop streaks: [x, yTop, yBot, r, isAgent]
  const streaks: ReadonlyArray<readonly [number, number, number, number, boolean]> = [
    [30, 18, 62, 2.3, false],
    [52, 28, 86, 2.7, true],
    [74, 14, 54, 2.1, false],
    [92, 34, 92, 2.5, true],
    [40, 60, 102, 1.9, false],
    [66, 56, 98, 2.0, false],
  ];

  // Static tiny condensation beads: [cx, cy, r, isAgent]
  const beads: ReadonlyArray<readonly [number, number, number, boolean]> = [
    [22, 36, 1.3, false],
    [44, 22, 1.2, false],
    [60, 42, 1.4, true],
    [82, 26, 1.3, false],
    [100, 56, 1.2, false],
    [26, 84, 1.4, true],
    [80, 78, 1.3, false],
    [58, 74, 1.1, false],
  ];

  return (
    <svg
      className="bv-gal-svg"
      viewBox="0 0 120 120"
      data-active={active ? "true" : "false"}
      role="img"
      aria-label="Rain miniature: cold night car window with finely scaled raindrops and sliding tracks"
    >
      <defs>
        <clipPath id="gal-rain-clip">
          <rect x="0" y="0" width="120" height="120" rx="6" />
        </clipPath>
      </defs>
      <g clipPath="url(#gal-rain-clip)">
        {/* Soft out-of-focus city street bokeh circles behind the cold glass */}
        <circle cx="32" cy="48" r="14" fill="var(--gal-ink)" fillOpacity="0.06" />
        <circle cx="84" cy="44" r="16" fill="var(--gal-agent)" fillOpacity="0.09" />
        <circle cx="64" cy="70" r="12" fill="var(--gal-ink)" fillOpacity="0.06" />
        {/* Vertical sliding raindrop tracks + teardrop heads */}
        {streaks.map(([x, y1, y2, r, isAgent], idx) => (
          <g key={`${x}-${y1}`}>
            <line
              x1={x}
              y1={y1}
              x2={x}
              y2={y2 - r}
              stroke={isAgent ? "var(--gal-agent)" : "var(--gal-ink)"}
              strokeWidth="0.7"
              strokeOpacity="0.32"
              strokeLinecap="round"
            />
            <circle
              cx={x}
              cy={y2}
              r={r}
              fill={isAgent ? "var(--gal-agent)" : "var(--gal-ink)"}
              fillOpacity="0.88"
              className={idx % 2 === 0 ? pulseA : pulseB}
            />
            <circle
              cx={x - r * 0.28}
              cy={y2 - r * 0.28}
              r={r * 0.3}
              fill="#ffffff"
              fillOpacity="0.65"
            />
          </g>
        ))}
        {/* Fine stationary condensation micro-beads */}
        {beads.map(([cx, cy, r, isAgent]) => (
          <circle
            key={`${cx}-${cy}`}
            cx={cx}
            cy={cy}
            r={r}
            fill={isAgent ? "var(--gal-agent)" : "var(--gal-ink)"}
            fillOpacity="0.48"
          />
        ))}
      </g>
    </svg>
  );
}

/**
 * 08 · Resonator — Watch-sized gesture
 * Mimics art-resonator: 3D obsidian ferrofluid sculpture bristling with
 * Rosensweig magnetic spikes and razor studio rim highlights.
 */
export function ResonatorThumbnail({ active, motion }: VizThumbnailProps) {
  const pulseA = animClass(motion, "bv-gal-pin-a");
  const pulseB = animClass(motion, "bv-gal-pin-b");

  // 11 sculpted magnetic spikes radiating around the obsidian core
  const pts: string[] = [];
  const spikes = 11;
  for (let i = 0; i < spikes * 2; i++) {
    const ang = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
    const isPeak = i % 2 === 0;
    const mod = isPeak ? 42 + ((i * 7) % 10) - 4 : 23 + ((i * 3) % 4);
    const x = (60 + Math.cos(ang) * mod).toFixed(1);
    const y = (58 + Math.sin(ang) * mod).toFixed(1);
    pts.push(`${i === 0 ? "M" : "L"}${x},${y}`);
  }
  const crownPath = `${pts.join(" ")} Z`;

  return (
    <svg
      className="bv-gal-svg"
      viewBox="0 0 120 120"
      data-active={active ? "true" : "false"}
      role="img"
      aria-label="Resonator miniature: sculpted ferrofluid crown with magnetic spikes"
    >
      {/* Subtle studio shadow ellipse */}
      <ellipse cx="60" cy="105" rx="28" ry="4.5" fill="var(--gal-ink)" fillOpacity="0.14" />
      {/* Outer Rosensweig magnetic crown */}
      <path
        d={crownPath}
        fill="var(--gal-ink)"
        fillOpacity="0.88"
        stroke="var(--gal-ink)"
        strokeWidth="0.9"
        strokeLinejoin="round"
        className={pulseA}
      />
      {/* Sculpted specular rim arcs (studio softbox reflections) */}
      <path
        d="M42,36 Q60,26 78,38"
        fill="none"
        stroke="#ffffff"
        strokeWidth="1.6"
        strokeOpacity="0.62"
        strokeLinecap="round"
      />
      <path
        d="M36,68 Q45,82 62,84"
        fill="none"
        stroke="var(--gal-agent)"
        strokeWidth="1.4"
        strokeOpacity="0.72"
        strokeLinecap="round"
        className={pulseB}
      />
      <circle cx="60" cy="58" r="14" fill="#000000" fillOpacity="0.34" />
    </svg>
  );
}

/**
 * 09 · Fluid — Watch-sized gesture
 * Mimics art-fluid: incompressible Navier-Stokes swirling ink & gold-leaf ribbons.
 */
export function FluidThumbnail({ active, motion }: VizThumbnailProps) {
  const pulseA = animClass(motion, "bv-gal-pin-a");
  const pulseB = animClass(motion, "bv-gal-pin-b");

  return (
    <svg
      className="bv-gal-svg"
      viewBox="0 0 120 120"
      data-active={active ? "true" : "false"}
      role="img"
      aria-label="Fluid miniature: swirling Navier-Stokes silk ribbons"
    >
      <path
        d="M16,74 C28,28 62,22 72,56 C80,82 98,74 106,42"
        fill="none"
        stroke="var(--gal-agent)"
        strokeWidth="3.2"
        strokeOpacity="0.78"
        strokeLinecap="round"
        className={pulseA}
      />
      <path
        d="M14,52 C34,88 64,92 80,58 C92,34 104,40 108,64"
        fill="none"
        stroke="var(--gal-ink)"
        strokeWidth="2.4"
        strokeOpacity="0.68"
        strokeLinecap="round"
        className={pulseB}
      />
      <path
        d="M24,92 C44,62 66,42 98,28"
        fill="none"
        stroke="var(--gal-ink)"
        strokeWidth="1.2"
        strokeOpacity="0.38"
        strokeLinecap="round"
      />
      <path
        d="M22,32 C48,40 58,76 92,88"
        fill="none"
        stroke="var(--gal-agent)"
        strokeWidth="1.2"
        strokeOpacity="0.45"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * 10 · Prism — Watch-sized gesture
 * Mimics art-prism: optical refracted caustic cusps across dark slate.
 */
export function PrismThumbnail({ active, motion }: VizThumbnailProps) {
  const pulseA = animClass(motion, "bv-gal-pin-a");
  const pulseB = animClass(motion, "bv-gal-pin-b");

  return (
    <svg
      className="bv-gal-svg"
      viewBox="0 0 120 120"
      data-active={active ? "true" : "false"}
      role="img"
      aria-label="Prism miniature: optical caustic interference ribbons"
    >
      <path
        d="M14,68 Q46,24 66,62 T108,48"
        fill="none"
        stroke="var(--gal-agent)"
        strokeWidth="1.9"
        strokeOpacity="0.82"
        strokeLinecap="round"
        className={pulseA}
      />
      <path
        d="M14,72 Q48,28 68,66 T108,52"
        fill="none"
        stroke="var(--gal-ink)"
        strokeWidth="1.3"
        strokeOpacity="0.65"
        strokeLinecap="round"
      />
      <path
        d="M22,26 Q58,64 38,98"
        fill="none"
        stroke="var(--gal-ink)"
        strokeWidth="1.5"
        strokeOpacity="0.58"
        strokeLinecap="round"
        className={pulseB}
      />
      <path
        d="M84,18 Q62,56 96,96"
        fill="none"
        stroke="var(--gal-agent)"
        strokeWidth="1.3"
        strokeOpacity="0.62"
        strokeLinecap="round"
      />
      <circle cx="56" cy="54" r="3.4" fill="var(--gal-agent)" fillOpacity="0.9" />
      <circle cx="78" cy="64" r="2.4" fill="var(--gal-ink)" fillOpacity="0.8" />
    </svg>
  );
}

/**
 * 11 · Mycelium — Watch-sized gesture
 * Mimics art-mycelium: branching 220k-agent vascular filament network.
 */
export function MyceliumThumbnail({ active, motion }: VizThumbnailProps) {
  const pulseA = animClass(motion, "bv-gal-pin-a");
  const pulseB = animClass(motion, "bv-gal-pin-b");

  const nodes: ReadonlyArray<readonly [number, number, boolean]> = [
    [28, 38, false],
    [60, 26, true],
    [90, 44, false],
    [42, 76, true],
    [76, 82, false],
    [60, 56, false],
  ];

  const edges: ReadonlyArray<readonly [number, number, boolean]> = [
    [0, 5, false],
    [1, 5, true],
    [2, 5, false],
    [3, 5, true],
    [4, 5, false],
    [0, 1, false],
    [1, 2, true],
    [0, 3, false],
    [3, 4, true],
    [2, 4, false],
  ];

  return (
    <svg
      className="bv-gal-svg"
      viewBox="0 0 120 120"
      data-active={active ? "true" : "false"}
      role="img"
      aria-label="Mycelium miniature: vascular filament lattice between relay nodes"
    >
      {edges.map(([a, b, isAgent], idx) => {
        const [x1, y1] = nodes[a];
        const [x2, y2] = nodes[b];
        const mx = (x1 + x2) * 0.5 + (idx % 2 === 0 ? 5 : -5);
        const my = (y1 + y2) * 0.5 + (idx % 3 === 0 ? -5 : 4);
        return (
          <path
            key={`${a}-${b}`}
            d={`M${x1},${y1} Q${mx},${my} ${x2},${y2}`}
            fill="none"
            stroke={isAgent ? "var(--gal-agent)" : "var(--gal-ink)"}
            strokeWidth={isAgent ? "1.2" : "0.9"}
            strokeOpacity={isAgent ? "0.68" : "0.48"}
          />
        );
      })}
      {nodes.map(([cx, cy, isAgent], idx) => (
        <circle
          key={`${cx}-${cy}`}
          cx={cx}
          cy={cy}
          r={isAgent ? 3.2 : 2.5}
          fill={isAgent ? "var(--gal-agent)" : "var(--gal-ink)"}
          fillOpacity="0.9"
          className={idx % 2 === 0 ? pulseA : pulseB}
        />
      ))}
    </svg>
  );
}
