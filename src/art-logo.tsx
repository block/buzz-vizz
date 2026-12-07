// The Buzz bee, in the corner of every vignette (and in Present).
import { React } from "./react";

const BLINK = { values: "27;2;27;2;27;27", keyTimes: "0;0.019;0.037;0.056;0.103;1", dur: "7s", begin: "2s", repeatCount: "indefinite" } as const;

export function BuzzLogo({
  className = "art-logo",
  width = 44,
  height = 29,
}: {
  className?: string;
  width?: number;
  height?: number;
} = {}) {
  const maskId = React.useId();
  return (
    <svg className={className} viewBox="0 0 466 309" width={width} height={height} aria-label="Buzz" role="img" focusable="false">
      <defs>
        <mask id={maskId}>
          <circle cx="91.7" cy="154.5" r="91.7" fill="white" />
          <circle cx="374.3" cy="154.5" r="91.7" fill="white" />
          <rect x="128" y="0" width="210" height="309" rx="34" fill="white" />
          <ellipse cx="193.3" cy="84.4" rx="27" ry="27" fill="black">
            <animate attributeName="ry" {...BLINK} />
          </ellipse>
          <ellipse cx="276" cy="84.4" rx="27" ry="27" fill="black">
            <animate attributeName="ry" {...BLINK} />
          </ellipse>
          <rect x="166.3" y="157.2" width="136.9" height="38.3" rx="5" fill="black" />
          <rect x="166.9" y="235.1" width="136.2" height="37.6" rx="5" fill="black" />
        </mask>
      </defs>
      <rect className="art-logo-fill" x="0" y="0" width="466" height="309" mask={`url(#${maskId})`} />
    </svg>
  );
}
