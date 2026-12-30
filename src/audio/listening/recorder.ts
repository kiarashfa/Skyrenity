/** Passes on what the microphone hears, in the audio thread of the browser. */

// The browser offers these only inside its audio thread, so the usual types do not know them.
declare const registerProcessor: (name: string, kind: unknown) => void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const SIZE = 2048;

class Recorder extends AudioWorkletProcessor {
  private part = new Float32Array(SIZE);
  private at = 0;

  process([input]: Float32Array[][]): boolean {
    const heard = input?.[0];
    if (!heard) return true;
    for (const v of heard) {
      this.part[this.at++] = v;
      if (this.at < SIZE) continue;
      this.port.postMessage(this.part, [this.part.buffer]);
      this.part = new Float32Array(SIZE);
      this.at = 0;
    }
    return true;
  }
}

registerProcessor('recorder', Recorder);
