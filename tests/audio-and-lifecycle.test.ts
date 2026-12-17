import test from 'node:test';
import assert from 'node:assert/strict';
import { VoxelAudio } from '../src/game/audio.ts';
import { releaseWebGLSync } from '../src/game/engine.ts';

test('VoxelAudio suspends on mute, closes on dispose, and ignores post-dispose calls', () => {
  let created = 0;
  let suspended = 0;
  let closed = 0;
  const prevWindow = (globalThis as Record<string, unknown>).window;

  class FakeAudioContext {
    sampleRate = 44100;
    currentTime = 0;
    state: AudioContextState = 'running';
    destination = {};
    constructor() {
      created++;
    }
    createBuffer() {
      return { getChannelData: () => new Float32Array(35280) };
    }
    createBufferSource() {
      return { buffer: null, connect() {}, start() {} };
    }
    createBiquadFilter() {
      return {
        type: 'bandpass',
        frequency: { setValueAtTime() {} },
        Q: { setValueAtTime() {} },
        connect() {},
      };
    }
    createGain() {
      return {
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
      };
    }
    createOscillator() {
      return {
        type: 'sine',
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
        start() {},
        stop() {},
      };
    }
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
    suspend() {
      suspended++;
      this.state = 'suspended';
      return Promise.resolve();
    }
    close() {
      closed++;
      this.state = 'closed';
      return Promise.resolve();
    }
  }

  (globalThis as Record<string, unknown>).window = { AudioContext: FakeAudioContext };
  try {
    const audio = new VoxelAudio();
    audio.playJump();
    assert.equal(created, 1);

    audio.setMuted(true);
    assert.equal(suspended, 1);

    audio.dispose();
    assert.equal(closed, 1);

    audio.setMuted(false);
    audio.unlock();
    audio.playJump();
    assert.equal(created, 1);
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test('releaseWebGLSync deletes active sync and skips lost-context or null sync', () => {
  let deleted = 0;
  const fakeSync = {} as WebGLSync;
  const activeGl = {
    isContextLost: () => false,
    deleteSync: () => {
      deleted++;
    },
  };
  const lostGl = {
    isContextLost: () => true,
    deleteSync: () => {
      deleted++;
    },
  };

  assert.equal(releaseWebGLSync(lostGl, fakeSync), null);
  assert.equal(deleted, 0);
  assert.equal(releaseWebGLSync(activeGl, null), null);
  assert.equal(deleted, 0);
  assert.equal(releaseWebGLSync(activeGl, fakeSync), null);
  assert.equal(deleted, 1);
});
