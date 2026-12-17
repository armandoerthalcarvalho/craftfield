import { SoundGroup } from './blocks';

export type AudioMobKind =
  | 'sheep'
  | 'pig'
  | 'chicken'
  | 'cow'
  | 'wolf'
  | 'zombie'
  | 'skeleton'
  | 'creeper'
  | 'spider';

/**
 * 100% procedural Web Audio API sound synthesizer for Craftfield:
 * footsteps per material, mining ticks, shatters, placements, TNT fuse & blast,
 * XP chimes, crafting, water splashes, bow shots, monster cries, and eating.
 */
export class VoxelAudio {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private disposed = false;
  public muted = false;

  private ensureContext(): AudioContext | null {
    if (this.disposed || this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.buildNoiseBuffer();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private buildNoiseBuffer() {
    if (!this.ctx) return;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * 0.8));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
  }

  public unlock() {
    this.ensureContext();
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (this.disposed) return;
    if (muted && this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  public dispose() {
    this.disposed = true;
    const ctx = this.ctx;
    this.ctx = null;
    this.noiseBuffer = null;
    if (ctx && ctx.state !== 'closed') {
      ctx.close().catch(() => {});
    }
  }

  private playFilteredNoise(
    freq: number,
    q: number,
    duration: number,
    gainVal: number,
    filterType: BiquadFilterType = 'bandpass',
    delay = 0,
  ) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;

    const now = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq * (0.9 + Math.random() * 0.2), now);
    filter.Q.setValueAtTime(q, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    src.start(now, Math.random() * 0.2, duration);
  }

  private playTone(
    startFreq: number,
    endFreq: number,
    duration: number,
    gainVal: number,
    type: OscillatorType = 'triangle',
    delay = 0,
  ) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainVal, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(start);
    osc.stop(start + duration);
  }

  public playStep(group: SoundGroup) {
    switch (group) {
      case 'grass':
      case 'snow':
      case 'wool':
        this.playFilteredNoise(580, 1.1, 0.08, 0.075, 'bandpass');
        this.playTone(130, 62, 0.055, 0.045, 'sine');
        break;
      case 'dirt':
      case 'sand':
        this.playFilteredNoise(460, 0.9, 0.085, 0.085, 'lowpass');
        this.playTone(110, 58, 0.06, 0.055, 'sine');
        break;
      case 'stone':
        this.playFilteredNoise(1450, 2.2, 0.055, 0.085, 'bandpass');
        this.playTone(260, 130, 0.045, 0.055, 'triangle');
        break;
      case 'wood':
        this.playTone(210 + Math.random() * 35, 95, 0.07, 0.085, 'triangle');
        this.playFilteredNoise(820, 1.8, 0.04, 0.045, 'bandpass');
        break;
      case 'glass':
        this.playTone(1650 + Math.random() * 250, 1200, 0.045, 0.045, 'sine');
        break;
      case 'water':
        this.playFilteredNoise(900, 1.4, 0.14, 0.11, 'bandpass');
        break;
    }
  }

  public playMineTick(group: SoundGroup) {
    if (group === 'stone') {
      this.playTone(440 + Math.random() * 90, 190, 0.055, 0.08, 'triangle');
      this.playFilteredNoise(2100, 2.5, 0.045, 0.075, 'bandpass');
    } else if (group === 'wood') {
      this.playTone(240 + Math.random() * 45, 110, 0.065, 0.095, 'triangle');
    } else if (group === 'glass') {
      this.playTone(1900 + Math.random() * 350, 1450, 0.04, 0.06, 'sine');
    } else {
      this.playFilteredNoise(740, 1.2, 0.06, 0.09, 'bandpass');
      this.playTone(160, 80, 0.05, 0.06, 'sine');
    }
  }

  public playBreak(group: SoundGroup) {
    switch (group) {
      case 'glass':
        this.playFilteredNoise(3200, 1.8, 0.16, 0.15, 'highpass');
        this.playTone(2300, 980, 0.12, 0.08, 'sine');
        this.playTone(1750, 740, 0.14, 0.07, 'triangle');
        break;
      case 'stone':
        this.playFilteredNoise(1200, 1.1, 0.14, 0.16, 'bandpass');
        this.playTone(220, 72, 0.12, 0.14, 'triangle');
        break;
      case 'wood':
        this.playTone(290, 115, 0.11, 0.15, 'triangle');
        this.playFilteredNoise(920, 1.3, 0.1, 0.11, 'bandpass');
        break;
      default:
        this.playFilteredNoise(560, 0.85, 0.14, 0.16, 'lowpass');
        this.playTone(175, 68, 0.1, 0.12, 'sine');
        break;
    }
  }

  public playPlace(group: SoundGroup) {
    if (group === 'stone') {
      this.playTone(300, 145, 0.08, 0.13, 'triangle');
      this.playFilteredNoise(1500, 2.0, 0.05, 0.07, 'bandpass');
    } else if (group === 'wood') {
      this.playTone(255, 130, 0.085, 0.14, 'triangle');
    } else if (group === 'glass') {
      this.playTone(1380, 890, 0.065, 0.085, 'sine');
    } else {
      this.playTone(185, 92, 0.08, 0.13, 'sine');
      this.playFilteredNoise(640, 1.1, 0.06, 0.08, 'bandpass');
    }
  }

  public playJump() {
    this.playTone(145, 290, 0.09, 0.06, 'sine');
  }

  public playSplash() {
    this.playFilteredNoise(780, 0.8, 0.24, 0.15, 'bandpass');
    this.playTone(260, 120, 0.16, 0.07, 'sine');
  }

  public playCraft() {
    this.playTone(520, 780, 0.09, 0.09, 'triangle', 0);
    this.playTone(780, 1040, 0.11, 0.08, 'triangle', 0.065);
  }

  public playXpDing() {
    const base = 760 + Math.random() * 240;
    this.playTone(base, base * 1.35, 0.12, 0.075, 'sine', 0);
  }

  public playLevelUp() {
    this.playTone(523, 523, 0.1, 0.09, 'triangle', 0);
    this.playTone(659, 659, 0.1, 0.09, 'triangle', 0.08);
    this.playTone(784, 784, 0.12, 0.1, 'triangle', 0.16);
    this.playTone(1046, 1046, 0.22, 0.11, 'triangle', 0.25);
  }

  public playFuse() {
    this.playFilteredNoise(2800, 1.6, 0.45, 0.12, 'highpass');
    this.playTone(640, 320, 0.18, 0.06, 'sawtooth');
  }

  public playCreeperHiss() {
    this.playFilteredNoise(3400, 1.2, 0.55, 0.18, 'highpass');
    this.playTone(720, 980, 0.45, 0.07, 'sawtooth');
  }

  public playExplosion() {
    this.playFilteredNoise(180, 0.65, 0.65, 0.34, 'lowpass');
    this.playFilteredNoise(920, 0.9, 0.42, 0.22, 'bandpass');
    this.playTone(115, 28, 0.55, 0.3, 'sawtooth');
    this.playTone(85, 22, 0.6, 0.26, 'sine');
  }

  public playBowShoot() {
    this.playTone(460, 140, 0.12, 0.13, 'triangle');
    this.playFilteredNoise(2200, 1.4, 0.09, 0.09, 'highpass');
  }

  public playArrowHit() {
    this.playTone(620, 190, 0.08, 0.12, 'triangle');
    this.playFilteredNoise(1800, 1.6, 0.06, 0.09, 'bandpass');
  }

  public playBoneMeal() {
    this.playTone(540, 880, 0.1, 0.08, 'sine', 0);
    this.playTone(720, 1180, 0.12, 0.08, 'sine', 0.06);
  }

  public playAnimalVoice(kind: AudioMobKind) {
    if (kind === 'sheep') {
      this.playTone(320, 275, 0.28, 0.08, 'sawtooth', 0);
      this.playTone(295, 250, 0.16, 0.06, 'triangle', 0.12);
    } else if (kind === 'pig') {
      this.playTone(220, 310, 0.11, 0.085, 'sawtooth', 0);
      this.playTone(240, 180, 0.1, 0.07, 'triangle', 0.12);
    } else if (kind === 'cow') {
      this.playTone(165, 118, 0.38, 0.11, 'sawtooth', 0);
      this.playTone(135, 105, 0.28, 0.07, 'triangle', 0.1);
    } else if (kind === 'wolf') {
      this.playTone(360, 220, 0.12, 0.1, 'sawtooth', 0);
      this.playTone(420, 260, 0.1, 0.09, 'triangle', 0.14);
    } else if (kind === 'zombie') {
      this.playTone(150, 88, 0.34, 0.13, 'sawtooth', 0);
      this.playTone(115, 76, 0.24, 0.09, 'square', 0.1);
    } else if (kind === 'skeleton') {
      this.playFilteredNoise(2400, 3.2, 0.07, 0.12, 'bandpass', 0);
      this.playTone(780, 520, 0.06, 0.08, 'triangle', 0.06);
    } else if (kind === 'spider') {
      this.playFilteredNoise(3200, 2.2, 0.14, 0.11, 'bandpass', 0);
      this.playTone(620, 420, 0.08, 0.07, 'sawtooth', 0.04);
    } else if (kind === 'creeper') {
      this.playCreeperHiss();
    } else {
      this.playTone(880, 620, 0.07, 0.07, 'triangle', 0);
      this.playTone(760, 940, 0.08, 0.065, 'triangle', 0.08);
    }
  }

  public playHurt() {
    this.playTone(190, 75, 0.18, 0.14, 'sawtooth');
    this.playFilteredNoise(420, 1.0, 0.12, 0.1, 'lowpass');
  }

  public playPickup() {
    const pitch = 520 + Math.random() * 260;
    this.playTone(pitch, pitch * 1.9, 0.085, 0.11, 'sine', 0);
    this.playTone(pitch * 1.35, pitch * 2.1, 0.06, 0.05, 'triangle', 0.025);
  }

  /** Sample-accurate Web Audio crunch sequence (zero dangling setTimeout timers) */
  public playEat() {
    this.playFilteredNoise(1100, 1.1, 0.085, 0.15, 'bandpass', 0);
    this.playTone(230, 110, 0.06, 0.08, 'triangle', 0);
    this.playFilteredNoise(1350, 1.2, 0.08, 0.14, 'bandpass', 0.095);
    this.playTone(260, 130, 0.055, 0.075, 'triangle', 0.095);
    this.playFilteredNoise(960, 1.0, 0.09, 0.12, 'bandpass', 0.19);
    this.playTone(185, 290, 0.07, 0.07, 'sine', 0.19);
  }

  public playTill() {
    this.playFilteredNoise(540, 0.9, 0.12, 0.14, 'lowpass');
    this.playTone(220, 95, 0.09, 0.11, 'triangle', 0);
  }

  public playPlant() {
    this.playFilteredNoise(1450, 1.4, 0.075, 0.09, 'bandpass');
    this.playTone(340, 480, 0.07, 0.07, 'sine', 0);
  }

  public playMobHit(kind: AudioMobKind) {
    this.playFilteredNoise(920, 1.1, 0.09, 0.17, 'bandpass');
    this.playTone(240, 88, 0.11, 0.16, 'triangle', 0);
    if (kind === 'sheep') {
      this.playTone(370, 265, 0.22, 0.1, 'sawtooth', 0.04);
    } else if (kind === 'pig') {
      this.playTone(340, 195, 0.16, 0.11, 'sawtooth', 0.03);
    } else if (kind === 'cow') {
      this.playTone(180, 110, 0.24, 0.11, 'sawtooth', 0.04);
    } else if (kind === 'wolf') {
      this.playTone(460, 220, 0.16, 0.11, 'sawtooth', 0.03);
    } else if (kind === 'zombie') {
      this.playTone(145, 72, 0.22, 0.13, 'sawtooth', 0.03);
    } else if (kind === 'skeleton') {
      this.playFilteredNoise(2600, 2.8, 0.09, 0.14, 'bandpass', 0.02);
      this.playTone(900, 480, 0.07, 0.09, 'triangle', 0.03);
    } else if (kind === 'creeper') {
      this.playFilteredNoise(2200, 1.4, 0.14, 0.12, 'highpass', 0.03);
    } else if (kind === 'spider') {
      this.playFilteredNoise(3100, 2.0, 0.12, 0.12, 'bandpass', 0.03);
    } else {
      this.playTone(1050, 680, 0.12, 0.1, 'triangle', 0.03);
    }
  }

  public playTreeGrow() {
    this.playFilteredNoise(900, 0.9, 0.28, 0.13, 'bandpass');
    this.playTone(330, 520, 0.14, 0.09, 'triangle', 0);
    this.playTone(495, 740, 0.18, 0.09, 'sine', 0.09);
  }
}
