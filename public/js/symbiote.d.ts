// Types for symbiote.js, which runs in the browser and is unit-tested from server/symbiote.test.ts.
export function symbioteFrames(options: { x: number; y: number; rim: number; width: number; height: number; random?: () => number }): string[];
export function sinkingFrames(random?: () => number): string[];
