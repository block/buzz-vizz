import type * as ReactTypes from "react";

// Bound inside apply(ctx) from ctx.react so classic JSX in every .tsx file
// uses the host's React instance without any runtime "react" import.
export let React: typeof ReactTypes;

export function bindReact(react: typeof ReactTypes): void {
  React = react;
}
