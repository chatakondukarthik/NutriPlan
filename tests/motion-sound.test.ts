// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SoundName } from "@/lib/motion/sound";

class FakeParam {
  value = 0;
  setValueAtTime(): void {}
  linearRampToValueAtTime(): void {}
  exponentialRampToValueAtTime(): void {}
}

class FakeNode {
  connect(): void {}
  disconnect(): void {}
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeOscillator extends FakeNode {
  type = "sine";
  frequency = new FakeParam();
  start = vi.fn();
  stop = vi.fn();
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  static oscillators: FakeOscillator[] = [];

  currentTime = 0;
  state = "running";
  sampleRate = 44_100;
  destination = new FakeNode();

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  createGain(): FakeGain {
    return new FakeGain();
  }

  createOscillator(): FakeOscillator {
    const osc = new FakeOscillator();
    FakeAudioContext.oscillators.push(osc);
    return osc;
  }

  createBuffer(_channels: number, length: number) {
    return { getChannelData: () => new Float32Array(length) };
  }

  createBufferSource(): FakeNode & { start: () => void } {
    return Object.assign(new FakeNode(), { start: vi.fn() });
  }

  createBiquadFilter(): FakeNode & { frequency: FakeParam; Q: FakeParam } {
    return Object.assign(new FakeNode(), { frequency: new FakeParam(), Q: new FakeParam() });
  }

  resume(): Promise<void> {
    return Promise.resolve();
  }
}

type SoundModule = typeof import("@/lib/motion/sound");

describe("playSound", () => {
  let sound: SoundModule;

  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    FakeAudioContext.instances = [];
    FakeAudioContext.oscillators = [];
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: FakeAudioContext,
    });
    document.documentElement.dataset.sound = "on";
    sound = await import("@/lib/motion/sound");
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.documentElement.removeAttribute("data-sound");
    Reflect.deleteProperty(window, "AudioContext");
  });

  it("constructs no audio context when sound is off", () => {
    document.documentElement.dataset.sound = "off";
    sound.playSound("tick");
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it.each<SoundName>(["tick", "stamp", "spark", "thud", "switch"])(
    "schedules the %s cue without throwing",
    (name) => {
      expect(() => sound.playSound(name)).not.toThrow();
      expect(FakeAudioContext.instances).toHaveLength(1);
      expect(FakeAudioContext.oscillators.length).toBeGreaterThan(0);
    },
  );

  it("stays silent when an AudioContext cannot be constructed", () => {
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: class {
        constructor() {
          throw new Error("blocked");
        }
      },
    });
    expect(() => sound.playSound("tick")).not.toThrow();
  });

  it("stays silent when cue scheduling fails", () => {
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: class extends FakeAudioContext {
        override createGain(): FakeGain {
          throw new Error("blocked");
        }
      },
    });
    expect(() => sound.playSound("stamp")).not.toThrow();
  });
});
