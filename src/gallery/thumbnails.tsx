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
 * 07 · Resonator — Watch-sized gesture
 * Mimics the Resonator viz: an organic, anastomosing filament web of diffused
 * luminous veins, braided channels, and fine capillary tendrils — no geometric
 * rings or dots.
 */
export function ResonatorThumbnail({ active, motion }: VizThumbnailProps) {
  const flowA = animClass(motion, "bv-gal-trace-flow");
  const flowB = animClass(motion, "bv-gal-handoff-a");
  const flowC = animClass(motion, "bv-gal-handoff-b");

  // Primary organic arteries weaving and looping around irregular cellular chambers
  const arterySWNE = "M 14 96 C 24 88, 30 85, 38 80 C 48 73, 50 62, 60 56 C 71 49, 76 44, 84 38 C 92 32, 98 26, 106 18";
  const arteryNWSE = "M 15 26 C 23 31, 28 37, 34 42 C 44 50, 51 51, 60 56 C 70 61, 74 71, 82 78 C 90 85, 97 89, 105 96";
  const loopUpper = "M 34 42 C 42 30, 56 26, 67 30 C 74 33, 79 35, 84 38";
  const loopLeft = "M 34 42 C 26 52, 24 64, 30 73 C 33 77, 35 79, 38 80";
  const loopLower = "M 38 80 C 48 89, 60 92, 71 86 C 76 83, 79 81, 82 78";
  const loopRight = "M 84 38 C 93 47, 96 60, 90 70 C 87 74, 85 76, 82 78";

  // Secondary braided strands & asymmetric cross-chamber veins
  const braidA = "M 22 86 C 32 78, 43 74, 54 64 C 65 54, 74 49, 89 42 C 97 38, 103 35, 108 32";
  const braidB = "M 13 44 C 22 44, 29 45, 39 48 C 49 51, 58 46, 69 40 C 77 35, 84 26, 88 15";
  const crossTop = "M 28 54 C 38 55, 45 48, 52 38 C 56 32, 60 22, 64 13";
  const crossBottom = "M 60 56 C 64 66, 62 76, 56 88 C 53 95, 50 101, 46 107";
  const crossEast = "M 67 30 C 71 42, 74 52, 86 58 C 94 62, 101 62, 108 60";
  const crossWest = "M 27 65 C 37 68, 45 71, 52 80 C 57 86, 65 96, 72 106";

  // Delicate outer & inner capillary tendrils
  const capillaries = [
    "M 34 42 C 32 32, 34 23, 39 15",
    "M 38 80 C 34 90, 32 98, 28 106",
    "M 82 78 C 84 88, 86 96, 89 105",
    "M 84 38 C 91 36, 99 39, 106 44",
    "M 26 56 C 20 58, 15 62, 11 68",
    "M 47 32 C 45 24, 47 18, 51 12",
    "M 71 86 C 74 93, 75 99, 74 106",
    "M 92 52 C 98 48, 103 48, 109 50",
    "M 24 74 C 18 76, 14 78, 10 82",
    "M 54 64 C 48 64, 42 62, 36 58",
    "M 69 65 C 74 63, 80 63, 88 64",
    "M 41 61 C 46 66, 48 73, 46 82",
    "M 76 47 C 74 55, 76 62, 81 69",
  ];

  const primaryArteries = [arterySWNE, arteryNWSE, loopUpper, loopLeft, loopLower, loopRight];

  return (
    <svg
      className="bv-gal-svg"
      viewBox="0 0 120 120"
      data-active={active ? "true" : "false"}
      role="img"
      aria-label="Resonator miniature: organic branching and looping filament web"
    >
      {/* Diffused trail aura under the primary filament trunks */}
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {primaryArteries.map((d, idx) => (
          <path
            key={`aura-${idx}`}
            d={d}
            stroke={idx === 1 ? "var(--gal-agent)" : idx === 2 ? "var(--gal-cite)" : "var(--gal-ink)"}
            strokeWidth="3.6"
            strokeOpacity="0.1"
          />
        ))}
      </g>

      {/* Fine capillary tendrils & sub-chamber veins */}
      <g fill="none" stroke="var(--gal-ink)" strokeLinecap="round" strokeWidth="0.52" strokeOpacity="0.3">
        {capillaries.map((d, idx) => (
          <path key={`cap-${idx}`} d={d} />
        ))}
      </g>

      {/* Secondary braided filaments & cellular cross-veins */}
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d={braidA} stroke="var(--gal-ink)" strokeWidth="0.82" strokeOpacity="0.52" />
        <path d={braidB} stroke="var(--gal-cite)" strokeWidth="0.82" strokeOpacity="0.54" />
        <path d={crossTop} stroke="var(--gal-ink)" strokeWidth="0.75" strokeOpacity="0.46" />
        <path d={crossBottom} stroke="var(--gal-ink)" strokeWidth="0.78" strokeOpacity="0.48" />
        <path d={crossEast} stroke="var(--gal-agent)" strokeWidth="0.82" strokeOpacity="0.54" />
        <path d={crossWest} stroke="var(--gal-cite)" strokeWidth="0.76" strokeOpacity="0.48" />
      </g>

      {/* Primary luminous filament trunks forming an organic anastomosing web */}
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d={arterySWNE} stroke="var(--gal-ink)" strokeWidth="1.28" strokeOpacity="0.86" />
        <path d={arteryNWSE} stroke="var(--gal-ink)" strokeWidth="1.15" strokeOpacity="0.78" />
        <path d={loopUpper} stroke="var(--gal-cite)" strokeWidth="1.05" strokeOpacity="0.72" />
        <path d={loopLeft} stroke="var(--gal-ink)" strokeWidth="1.0" strokeOpacity="0.68" />
        <path d={loopLower} stroke="var(--gal-ink)" strokeWidth="1.05" strokeOpacity="0.72" />
        <path d={loopRight} stroke="var(--gal-agent)" strokeWidth="1.08" strokeOpacity="0.76" />
      </g>

      {/* Subtle living signal impulses gliding along the filament arteries */}
      {motion === "subtle" && (
        <g fill="none" strokeLinecap="round">
          <path
            d={arterySWNE}
            pathLength="100"
            stroke="var(--gal-ink)"
            strokeWidth="1.55"
            strokeOpacity="0.96"
            className={flowA}
          />
          <path
            d={arteryNWSE}
            pathLength="100"
            stroke="var(--gal-agent)"
            strokeWidth="1.45"
            strokeOpacity="0.94"
            className={flowB}
          />
          <path
            d={`${loopUpper} C 93 47, 96 60, 90 70 C 87 74, 85 76, 82 78`}
            pathLength="100"
            stroke="var(--gal-cite)"
            strokeWidth="1.35"
            strokeOpacity="0.92"
            className={flowC}
          />
        </g>
      )}
    </svg>
  );
}
