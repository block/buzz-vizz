// Hardware WebGPU capability probe for Buzz Vizz visualizations.
// Runs lazily on first UI check (never at module top level) and caches whether the host
// exposes a real, hardware-backed WebGPU adapter (Metal on macOS WKWebView, Dawn/Vulkan/D3D12 elsewhere)
// capable of creating a device and configuring a webgpu canvas context.
import { React } from "./react";

export type WebGpuSupportState = "unknown" | "supported" | "unsupported";

export interface GPUAdapterInfoLike {
  readonly vendor?: string;
  readonly architecture?: string;
  readonly device?: string;
  readonly description?: string;
}

export interface GPUAdapterLike {
  readonly isFallbackAdapter?: boolean;
  readonly info?: GPUAdapterInfoLike;
  requestDevice(descriptor?: Record<string, unknown>): Promise<GPUDeviceLike>;
}

export interface GPUQueueLike {
  writeBuffer(
    buffer: GPUBufferLike,
    bufferOffset: number,
    data: ArrayBufferView | ArrayBuffer,
    dataOffset?: number,
    size?: number,
  ): void;
  submit(commandBuffers: readonly unknown[]): void;
}

export interface GPUBufferLike {
  readonly size: number;
  destroy(): void;
}

export interface GPUShaderModuleLike {
  getCompilationInfo?: () => Promise<{
    readonly messages: readonly { readonly type: string; readonly message: string; readonly lineNum?: number }[];
  }>;
}

export interface GPUPipelineLayoutOwner {
  getBindGroupLayout(index: number): unknown;
}

export interface GPURenderPassEncoderLike {
  setPipeline(pipeline: GPUPipelineLayoutOwner): void;
  setBindGroup(index: number, bindGroup: unknown): void;
  setVertexBuffer(slot: number, buffer: GPUBufferLike): void;
  draw(vertexCount: number, instanceCount?: number, firstVertex?: number, firstInstance?: number): void;
  end(): void;
}

export interface GPUComputePassEncoderLike {
  setPipeline(pipeline: GPUPipelineLayoutOwner): void;
  setBindGroup(index: number, bindGroup: unknown): void;
  dispatchWorkgroups(workgroupCountX: number, workgroupCountY?: number, workgroupCountZ?: number): void;
  end(): void;
}

export interface GPUCommandEncoderLike {
  beginComputePass(descriptor?: Record<string, unknown>): GPUComputePassEncoderLike;
  beginRenderPass(descriptor: Record<string, unknown>): GPURenderPassEncoderLike;
  finish(): unknown;
}

export interface GPUTextureLike {
  createView(): unknown;
  destroy?(): void;
}

export interface GPUDeviceLimitsLike {
  readonly maxStorageBuffersPerShaderStage?: number;
  readonly maxComputeWorkgroupSizeX?: number;
  readonly maxComputeWorkgroupSizeY?: number;
  readonly maxComputeInvocationsPerWorkgroup?: number;
  readonly maxStorageBufferBindingSize?: number;
  readonly maxBufferSize?: number;
}

export interface GPUDeviceLike {
  readonly queue: GPUQueueLike;
  readonly limits?: GPUDeviceLimitsLike;
  readonly lost?: Promise<{ readonly reason?: string; readonly message?: string }>;
  createBuffer(descriptor: { size: number; usage: number; mappedAtCreation?: boolean }): GPUBufferLike;
  createShaderModule(descriptor: { code: string; label?: string }): GPUShaderModuleLike;
  createRenderPipeline(descriptor: Record<string, unknown>): GPUPipelineLayoutOwner;
  createComputePipeline(descriptor: Record<string, unknown>): GPUPipelineLayoutOwner;
  createBindGroup(descriptor: Record<string, unknown>): unknown;
  createCommandEncoder(descriptor?: Record<string, unknown>): GPUCommandEncoderLike;
  destroy(): void;
}

export interface GPUCanvasContextLike {
  configure(config: {
    device: GPUDeviceLike;
    format: string;
    alphaMode?: "opaque" | "premultiplied";
    usage?: number;
  }): void;
  unconfigure?(): void;
  getCurrentTexture(): GPUTextureLike;
}

export interface GPULike {
  requestAdapter(options?: { powerPreference?: "low-power" | "high-performance" }): Promise<GPUAdapterLike | null>;
  getPreferredCanvasFormat(): string;
}

export const GPU_BUFFER_USAGE = {
  MAP_READ: 0x0001,
  MAP_WRITE: 0x0002,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  INDEX: 0x0010,
  VERTEX: 0x0020,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
  INDIRECT: 0x0100,
  QUERY_RESOLVE: 0x0200,
} as const;

let cachedState: WebGpuSupportState = "unknown";
let cachedAdapterLabel: string | null = null;
let inflightProbe: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // isolate listener errors
    }
  });
}

export function getNavigatorGpu(): GPULike | null {
  if (typeof navigator === "undefined") return null;
  const gpu = (navigator as unknown as { gpu?: GPULike }).gpu;
  if (!gpu || typeof gpu.requestAdapter !== "function" || typeof gpu.getPreferredCanvasFormat !== "function") {
    return null;
  }
  return gpu;
}

export function getWebGpuSupport(): WebGpuSupportState {
  return cachedState;
}

export function getWebGpuAdapterLabel(): string | null {
  return cachedAdapterLabel;
}

export function subscribeWebGpuSupport(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Minimum WebGPU compute & storage limits required by Resonator's 800x500 compute shaders. */
export const RESONATOR_MIN_GPU_LIMITS = {
  maxStorageBuffersPerShaderStage: 4,
  maxComputeWorkgroupSizeX: 128,
  maxComputeWorkgroupSizeY: 16,
  maxComputeInvocationsPerWorkgroup: 256,
  maxStorageBufferBindingSize: 800 * 500 * 16,
  maxBufferSize: 800 * 500 * 16,
} as const;

const SOFTWARE_ADAPTER_RE =
  /swiftshader|llvmpipe|lavapipe|softpipe|basic render|microsoft basic|software|cpu/i;

/** Returns true when adapter metadata indicates a CPU / software rasterizer. */
export function isSoftwareAdapterInfo(info?: GPUAdapterInfoLike | null): boolean {
  if (!info) return false;
  const combined = `${info.vendor ?? ""} ${info.architecture ?? ""} ${info.device ?? ""} ${info.description ?? ""}`;
  return SOFTWARE_ADAPTER_RE.test(combined);
}

/** Returns true when a device's exposed limits meet Resonator's compute shader requirements. */
export function meetsComputeLimits(limits?: GPUDeviceLimitsLike | null): boolean {
  if (!limits) return true;
  const check = (actual: number | undefined, required: number) =>
    actual === undefined || actual >= required;
  return (
    check(limits.maxStorageBuffersPerShaderStage, RESONATOR_MIN_GPU_LIMITS.maxStorageBuffersPerShaderStage) &&
    check(limits.maxComputeWorkgroupSizeX, RESONATOR_MIN_GPU_LIMITS.maxComputeWorkgroupSizeX) &&
    check(limits.maxComputeWorkgroupSizeY, RESONATOR_MIN_GPU_LIMITS.maxComputeWorkgroupSizeY) &&
    check(limits.maxComputeInvocationsPerWorkgroup, RESONATOR_MIN_GPU_LIMITS.maxComputeInvocationsPerWorkgroup) &&
    check(limits.maxStorageBufferBindingSize, RESONATOR_MIN_GPU_LIMITS.maxStorageBufferBindingSize) &&
    check(limits.maxBufferSize, RESONATOR_MIN_GPU_LIMITS.maxBufferSize)
  );
}

const COMPUTE_PROBE_WGSL = /* wgsl */ `
@compute @workgroup_size(16, 16)
fn cs_probe() {}
`;

/**
 * Probe once whether this device can initialize a real hardware WebGPU adapter,
 * compute shader pipeline, required storage/workgroup limits, and canvas context.
 * Resolves false on unsupported browsers, headless/jsdom environments, underpowered GPUs,
 * or software-only fallback adapters so Resonator stays cleanly hidden.
 */
export async function probeWebGpuSupport(): Promise<boolean> {
  if (cachedState === "supported") return true;
  if (cachedState === "unsupported") return false;
  if (inflightProbe) return inflightProbe;

  inflightProbe = (async () => {
    const gpu = getNavigatorGpu();
    if (!gpu || typeof document === "undefined") {
      cachedState = "unsupported";
      cachedAdapterLabel = null;
      notifyListeners();
      return false;
    }

    let device: GPUDeviceLike | null = null;
    let ctx: GPUCanvasContextLike | null = null;
    try {
      const adapter =
        (await gpu.requestAdapter({ powerPreference: "high-performance" })) ??
        (await gpu.requestAdapter());
      if (!adapter || adapter.isFallbackAdapter === true || isSoftwareAdapterInfo(adapter.info)) {
        cachedState = "unsupported";
        cachedAdapterLabel = null;
        notifyListeners();
        return false;
      }

      const probeCanvas = document.createElement("canvas");
      probeCanvas.width = 2;
      probeCanvas.height = 2;
      ctx = probeCanvas.getContext("webgpu") as GPUCanvasContextLike | null;
      if (!ctx) {
        cachedState = "unsupported";
        cachedAdapterLabel = null;
        notifyListeners();
        return false;
      }

      device = await adapter.requestDevice();
      const format = gpu.getPreferredCanvasFormat();
      if (!device || !format || !meetsComputeLimits(device.limits)) {
        cachedState = "unsupported";
        cachedAdapterLabel = null;
        notifyListeners();
        return false;
      }

      // Verify canvas context configuration & WGSL compute pipeline compilation
      ctx.configure({ device, format, alphaMode: "opaque" });
      const mod = device.createShaderModule({ code: COMPUTE_PROBE_WGSL, label: "buzz-vizz-probe" });
      if (typeof mod.getCompilationInfo === "function") {
        const comp = await mod.getCompilationInfo();
        if (comp.messages.some((m) => m.type === "error")) {
          cachedState = "unsupported";
          cachedAdapterLabel = null;
          notifyListeners();
          return false;
        }
      }
      device.createComputePipeline({
        layout: "auto",
        compute: { module: mod, entryPoint: "cs_probe" },
      });

      const info = adapter.info;
      const vendor = info?.vendor?.trim() || "";
      const arch = info?.architecture?.trim() || "";
      const desc = info?.description?.trim() || "";
      if (vendor.toLowerCase().includes("apple") || arch.toLowerCase().includes("apple")) {
        cachedAdapterLabel = "WebGPU · Metal";
      } else if (desc) {
        cachedAdapterLabel = `WebGPU · ${desc}`;
      } else if (vendor) {
        cachedAdapterLabel = `WebGPU · ${vendor}`;
      } else {
        cachedAdapterLabel = "WebGPU";
      }

      cachedState = "supported";
      notifyListeners();
      return true;
    } catch {
      cachedState = "unsupported";
      cachedAdapterLabel = null;
      notifyListeners();
      return false;
    } finally {
      try {
        ctx?.unconfigure?.();
      } catch {
        // ignore cleanup errors
      }
      try {
        device?.destroy();
      } catch {
        // ignore cleanup errors
      }
      inflightProbe = null;
    }
  })();

  return inflightProbe;
}

/** React hook that lazily probes WebGPU hardware support and re-renders once resolved. */
export function useWebGpuSupport(): WebGpuSupportState {
  const [state, setState] = React.useState<WebGpuSupportState>(() => getWebGpuSupport());
  React.useEffect(() => {
    setState(getWebGpuSupport());
    const unsub = subscribeWebGpuSupport(() => setState(getWebGpuSupport()));
    if (getWebGpuSupport() === "unknown") {
      void probeWebGpuSupport();
    }
    return unsub;
  }, []);
  return state;
}

/** Test-only helper to simulate supported/unsupported hardware cleanly in Vitest. */
export function setWebGpuSupportForTest(state: WebGpuSupportState, label: string | null = null): void {
  inflightProbe = null;
  cachedState = state;
  cachedAdapterLabel = label ?? (state === "supported" ? "WebGPU · Metal" : null);
  notifyListeners();
}
