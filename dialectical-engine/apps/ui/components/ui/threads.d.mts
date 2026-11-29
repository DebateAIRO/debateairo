export type ThreadsConfig = {
  host: HTMLElement;
  cvs: HTMLCanvasElement;
  focus: Element;
  lands?: Element[];
  quiet?: Array<[string, number, number, Element?]>;
  tall?: boolean;
  dens?: number;
};
export type Threads = { recolor(): void; pulse(side: 0 | 1, index: number): void; stir(): void; destroy(): void };
export function startThreads(cfg: ThreadsConfig): Threads;
