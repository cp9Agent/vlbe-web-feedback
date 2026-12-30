// Serializes changes to the shared native audio session. A live room owns the
// session until its last lease ends; effects/foreground restoration cannot reset its mic.
type AudioDriver = {
  configurePlayback: (recording: boolean) => Promise<void>;
};
type LiveDriver = { start: () => Promise<void>; stop: () => Promise<void> };

export class AudioSessionCoordinator {
  private tail: Promise<void> = Promise.resolve();
  private owners = new Set<symbol>();
  private liveDriver: LiveDriver | null = null;
  private recording = false;
  private playbackConfigured = false;

  private driver: AudioDriver;
  constructor(driver: AudioDriver) { this.driver = driver; }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.tail.then(task);
    // A transient native failure must not poison subsequent requests.
    this.tail = next.catch(() => {});
    return next;
  }

  ensurePlayback(force = false): Promise<void> {
    return this.enqueue(async () => {
      if (this.owners.size || this.liveDriver || this.recording) return;
      if (!force && this.playbackConfigured) return;
      await this.driver.configurePlayback(false);
      this.playbackConfigured = true;
    });
  }

  setRecording(recording: boolean): Promise<void> {
    return this.enqueue(async () => {
      this.recording = recording;
      this.playbackConfigured = false;
      if (this.owners.size || this.liveDriver) return;
      try {
        await this.driver.configurePlayback(recording);
        this.playbackConfigured = !recording;
      } catch (err) {
        this.recording = false;
        throw err;
      }
    });
  }

  acquireLive(driver: LiveDriver): { ready: Promise<void>; release: () => Promise<void> } {
    const owner = Symbol();
    this.owners.add(owner);
    const ready = this.enqueue(async () => {
      if (!this.owners.has(owner) || this.liveDriver) return;
      this.playbackConfigured = false;
      await driver.start();
      this.liveDriver = driver;
    });
    let released = false;
    return {
      ready,
      release: () => {
        if (released) return Promise.resolve();
        released = true;
        this.owners.delete(owner);
        return this.enqueue(async () => {
          if (this.owners.size) return;
          const active = this.liveDriver;
          this.liveDriver = null;
          try { if (active) await active.stop(); }
          finally {
            await this.driver.configurePlayback(this.recording);
            this.playbackConfigured = !this.recording;
          }
        });
      },
    };
  }
}
