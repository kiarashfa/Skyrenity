interface TimerExtension {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

/**
 * Measures graphics time. The browser allows one running measurement, so frames take turns:
 * one frame is measured as a whole, the next one part by part.
 */
export class GpuTimers {
  readonly available: boolean;
  enabled = false;
  private readonly ext: TimerExtension | null;
  private readonly waiting: { name: string; query: WebGLQuery; frame: number }[] = [];
  private readonly spare: WebGLQuery[] = [];
  private current: string | null = null;
  private frame = 0;
  private whole = false;
  private readonly sums = new Map<number, Map<string, number>>();
  /** Finished values: name and milliseconds of one frame. */
  onValue: (name: string, ms: number) => void = () => {};

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExtension | null;
    this.available = this.ext !== null;
  }

  begin(): void {
    this.collect();
    this.frame++;
    this.whole = this.frame % 2 === 0;
    if (this.enabled && this.whole) this.start('frame');
  }

  /** Marks the start of a part; the part before it ends here. */
  part(name: string): void {
    if (!this.enabled || this.whole || this.current === name) return;
    this.stop();
    this.start(name);
  }

  end(): void {
    this.stop();
  }

  private start(name: string): void {
    if (!this.ext) return;
    const query = this.spare.pop() ?? this.gl.createQuery();
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    this.waiting.push({ name, query, frame: this.frame });
    this.current = name;
  }

  private stop(): void {
    if (this.current === null || !this.ext) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.current = null;
  }

  private collect(): void {
    if (!this.ext || !this.waiting.length) return;
    const { gl } = this;
    const broken = gl.getParameter(this.ext.GPU_DISJOINT_EXT) as boolean;
    while (this.waiting.length) {
      const w = this.waiting[0]!;
      if (!gl.getQueryParameter(w.query, gl.QUERY_RESULT_AVAILABLE)) break;
      this.waiting.shift();
      const ns = gl.getQueryParameter(w.query, gl.QUERY_RESULT) as number;
      this.spare.push(w.query);
      if (broken) continue;
      // A part may run several times in one frame; its times are added up.
      let sums = this.sums.get(w.frame);
      if (!sums) {
        this.sums.set(w.frame, (sums = new Map<string, number>()));
        for (const [f, s] of this.sums) {
          if (f >= w.frame) continue;
          for (const [name, ms] of s) this.onValue(name, ms);
          this.sums.delete(f);
        }
      }
      sums.set(w.name, (sums.get(w.name) ?? 0) + ns / 1e6);
    }
  }
}
