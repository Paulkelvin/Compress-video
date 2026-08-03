"use client";

import type { ImageMeta, ImageSettings } from "./types";

/**
 * Main-thread half of the image worker.
 *
 * Unlike video there is no long-running process to drive — a request goes in,
 * a result comes back — so this is a thin promise wrapper over postMessage.
 */

const WORKER_URL = "/codecs/image.worker.js";

export interface ImageEncodeOutput {
  data: Uint8Array;
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
  format: string;
  keptOriginal: boolean;
  iccDropped: boolean;
  attempts: number;
  encodeMs: number;
}

type WorkerMessage =
  | { type: "probed"; id: string; meta: ImageMeta }
  | ({ type: "result"; id: string } & ImageEncodeOutput)
  | { type: "error"; id: string; message: string };

export class ImageEngine {
  #worker: Worker | null = null;
  #sequence = 0;
  // Terminating a worker fires no message or error event for the request that
  // was in flight, so without this a cancelled compress leaves its promise —
  // and whatever awaits it — pending forever.
  #pending = new Map<string, (error: Error) => void>();

  #ensureWorker(): Worker {
    if (!this.#worker) {
      this.#worker = new Worker(WORKER_URL, { type: "module" });
    }
    return this.#worker;
  }

  #send<T>(payload: Record<string, unknown>): Promise<T> {
    const worker = this.#ensureWorker();
    const id = `img-${this.#sequence++}`;

    return new Promise<T>((resolve, reject) => {
      const onMessage = (event: MessageEvent<WorkerMessage>) => {
        if (event.data.id !== id) return;
        worker.removeEventListener("message", onMessage);
        this.#pending.delete(id);
        if (event.data.type === "error") reject(new Error(event.data.message));
        else resolve(event.data as T);
      };
      this.#pending.set(id, (error) => {
        worker.removeEventListener("message", onMessage);
        reject(error);
      });
      worker.addEventListener("message", onMessage);
      worker.postMessage({ ...payload, id });
    });
  }

  probe(file: File): Promise<ImageMeta> {
    return this.#send<{ meta: ImageMeta }>({ type: "probe", file }).then((r) => r.meta);
  }

  compress(file: File, meta: ImageMeta, settings: ImageSettings): Promise<ImageEncodeOutput> {
    return this.#send<ImageEncodeOutput>({ type: "compress", file, meta, settings });
  }

  /** Encoding can't be interrupted mid-frame, so cancelling means discarding
   * the worker; the next request starts a fresh one. */
  cancel(): void {
    const pending = Array.from(this.#pending.values());
    this.#pending.clear();
    for (const reject of pending) reject(new Error("Cancelled"));
    this.#worker?.terminate();
    this.#worker = null;
  }

  destroy(): void {
    this.cancel();
  }
}
