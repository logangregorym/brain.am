/**
 * Neural Entrainment Audio Engine
 *
 * Generates procedural ambient music with amplitude modulation (AM) at beta
 * frequencies (~10-20 Hz) to promote neural phase-locking for sustained focus.
 *
 * Based on the technique described in:
 *   "Rapid modulation in music supports attention in listeners with
 *    attentional difficulties" (Woods et al., Communications Biology, 2024)
 *
 * Key idea: amplitude-modulate layers of ambient sound at beta-band rates
 * (particularly ~16 Hz) with controllable modulation depth. "High neural
 * effect" uses medium-high modulation depth, which the research found is
 * the sweet spot for listeners with attentional difficulties (ADHD) –
 * strong enough to drive phase-locking but not so strong it becomes
 * arousing or distracting.
 *
 * The modulation is grid-aligned to an implicit 120 BPM tempo (2 Hz beat
 * rate), so 16 Hz = 32nd notes, making the modulation feel rhythmically
 * natural rather than mechanical.
 */

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.layers = [];
    this.isPlaying = false;
    this.currentSoundscape = 'ambient';
    this.modulationRate = 16;       // Hz – beta band default (32nd notes at 120 BPM)
    this.modulationDepth = 0.55;    // 0-1, "medium-high" – optimal for ADHD per study
    this.effectLevel = 'high';      // 'low' or 'high'
    this.volume = 0.7;
    this.fadeTime = 2.0;            // seconds for crossfade
    this.bpm = 120;                 // implicit tempo – modulation aligns to this grid
    this._scheduledStop = null;
    this._seed = Math.random() * 10000;
    this._driftLFOs = [];
    this._chordIndex = 0;
    this._chordProgressionInterval = null;
  }

  /** Initialise audio context (must be called from user gesture) */
  init() {
    if (this.ctx) return;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();

    // Master gain
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.volume;
    this.masterGain.connect(this.ctx.destination);

    // Salience-reduction low-pass: roll off harsh high frequencies that
    // would grab attention and break focus (per Brain.fm's approach)
    this.salienceFilter = this.ctx.createBiquadFilter();
    this.salienceFilter.type = 'lowpass';
    this.salienceFilter.frequency.value = 6000;  // gentle rolloff above 6kHz
    this.salienceFilter.Q.value = 0.5;
    this.salienceFilter.connect(this.masterGain);

    // Compressor to glue everything together
    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -24;
    this.compressor.knee.value = 12;
    this.compressor.ratio.value = 4;
    this.compressor.connect(this.salienceFilter);
  }

  /** Start playing the current soundscape */
  play() {
    this.init();
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this._buildSoundscape(this.currentSoundscape);
    this.isPlaying = true;
  }

  /** Pause – fade out then suspend */
  pause() {
    if (!this.ctx || !this.isPlaying) return;
    this.isPlaying = false;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(0, now, 0.3);
    this._scheduledStop = setTimeout(() => {
      this._teardownLayers();
      this.masterGain.gain.value = this.volume;
    }, 1500);
  }

  /** Skip – crossfade to a new random variant */
  skip(direction) {
    if (!this.isPlaying) {
      this._seed = Math.random() * 10000;
      this._chordIndex = direction === 'back'
        ? (this._chordIndex - 1 + CHORD_PROGRESSIONS.length) % CHORD_PROGRESSIONS.length
        : (this._chordIndex + 1) % CHORD_PROGRESSIONS.length;
      return;
    }
    // Fade out old layers
    const now = this.ctx.currentTime;
    const oldLayers = [...this.layers];
    for (const l of oldLayers) {
      if (l.gain) {
        l.gain.gain.setTargetAtTime(0, now, 0.5);
      }
    }
    setTimeout(() => {
      for (const l of oldLayers) {
        try { l.source?.stop?.(); } catch {}
        try { l.source?.disconnect?.(); } catch {}
        try { l.gain?.disconnect?.(); } catch {}
      }
    }, 2500);

    this._seed = Math.random() * 10000;
    this._chordIndex = direction === 'back'
      ? (this._chordIndex - 1 + CHORD_PROGRESSIONS.length) % CHORD_PROGRESSIONS.length
      : (this._chordIndex + 1) % CHORD_PROGRESSIONS.length;
    this.layers = [];
    this._buildSoundscape(this.currentSoundscape);
  }

  /** Set the soundscape type and rebuild if playing */
  setSoundscape(type) {
    this.currentSoundscape = type;
    if (this.isPlaying) this.skip();
  }

  /** Set modulation rate in Hz */
  setModulationRate(hz) {
    this.modulationRate = hz;
    // Update any live LFO frequencies
    for (const l of this.layers) {
      if (l.lfo) {
        l.lfo.frequency.setTargetAtTime(hz, this.ctx.currentTime, 0.1);
      }
    }
  }

  /** Set effect level ('low' or 'high') and adjust mod depth.
   *  High = "medium-high" depth (0.55) – the sweet spot for ADHD from the
   *  study's Experiment 4 where medium depth at 16 Hz was optimal.
   *  Low = subtle depth (0.25) for headache-prone or modulation-sensitive users. */
  setEffectLevel(level) {
    this.effectLevel = level;
    this.modulationDepth = level === 'high' ? 0.55 : 0.25;
    // Update live modulation depth
    for (const l of this.layers) {
      if (l.lfoGain) {
        const depth = this.modulationDepth * (l.depthScale || 1.0);
        l.lfoGain.gain.setTargetAtTime(depth, this.ctx.currentTime, 0.2);
      }
    }
  }

  /** Set master volume 0-1 */
  setVolume(v) {
    this.volume = v;
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
    }
  }

  /** Get analyser node for visualisation */
  getAnalyser() {
    if (!this._analyser) {
      this.init();
      this._analyser = this.ctx.createAnalyser();
      this._analyser.fftSize = 2048;
      this.compressor.connect(this._analyser);
    }
    return this._analyser;
  }

  // ─── Internal: build layers ─────────────────────────────────────────

  _teardownLayers() {
    if (this._chordProgressionInterval) {
      clearInterval(this._chordProgressionInterval);
      this._chordProgressionInterval = null;
    }
    for (const l of this.layers) {
      try { l.source?.stop?.(); } catch {}
      try { l.source?.disconnect?.(); } catch {}
      try { l.gain?.disconnect?.(); } catch {}
      try { l.lfo?.stop?.(); } catch {}
      try { l.lfo?.disconnect?.(); } catch {}
    }
    this.layers = [];
    this._driftLFOs.forEach(l => { try { l.stop(); } catch {} });
    this._driftLFOs = [];
  }

  _buildSoundscape(type) {
    this._teardownLayers();
    const t = this.ctx.currentTime;
    switch (type) {
      case 'ambient':  this._buildAmbient(t); break;
      case 'rain':     this._buildRain(t); break;
      case 'electronic': this._buildElectronic(t); break;
      case 'brown':    this._buildBrownNoise(t); break;
      default:         this._buildAmbient(t); break;
    }
  }

  /**
   * Create an amplitude-modulated layer.
   * This is the core neural entrainment mechanism: an LFO modulates the
   * gain of each audio layer at the target beta frequency.
   */
  _createModulatedLayer(source, layerVolume, depthScale = 1.0) {
    const gain = this.ctx.createGain();
    gain.gain.value = layerVolume;

    // LFO for amplitude modulation at beta frequency
    const lfo = this.ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = this.modulationRate;

    const lfoGain = this.ctx.createGain();
    const depth = this.modulationDepth * depthScale;
    lfoGain.gain.value = depth;

    // The LFO modulates the layer's gain: output = layerVolume + sin(2pi*modRate*t)*depth
    // This creates the amplitude modulation that drives neural phase-locking
    lfo.connect(lfoGain);
    lfoGain.connect(gain.gain);
    lfo.start();

    source.connect(gain);
    gain.connect(this.compressor);

    // Fade in
    gain.gain.setValueAtTime(0, this.ctx.currentTime);
    gain.gain.linearRampToValueAtTime(layerVolume, this.ctx.currentTime + this.fadeTime);

    const layer = { source, gain, lfo, lfoGain, depthScale };
    this.layers.push(layer);
    return layer;
  }

  /** Create a layer WITHOUT modulation (for texture/noise beds) */
  _createLayer(source, layerVolume) {
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    gain.gain.linearRampToValueAtTime(layerVolume, this.ctx.currentTime + this.fadeTime);
    source.connect(gain);
    gain.connect(this.compressor);
    const layer = { source, gain };
    this.layers.push(layer);
    return layer;
  }

  // ─── Soundscape builders ────────────────────────────────────────────

  _buildAmbient(t) {
    const chords = CHORD_PROGRESSIONS[this._chordIndex % CHORD_PROGRESSIONS.length];
    let chordIdx = 0;

    const buildChord = () => {
      const chord = chords[chordIdx % chords.length];
      // Pad – warm detuned oscillators
      for (let i = 0; i < chord.length; i++) {
        const freq = chord[i];
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq;
        // Slight detune for warmth
        osc.detune.value = (this._pseudoRandom(i) - 0.5) * 12;
        osc.start();
        this._createModulatedLayer(osc, 0.08, 1.0);

        // Second voice – octave up, quieter
        const osc2 = this.ctx.createOscillator();
        osc2.type = 'triangle';
        osc2.frequency.value = freq * 2;
        osc2.detune.value = (this._pseudoRandom(i + 50) - 0.5) * 8;
        osc2.start();
        this._createModulatedLayer(osc2, 0.03, 0.6);
      }
    };

    buildChord();

    // Sub bass drone on root
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = chords[0][0] / 2;
    sub.start();
    this._createModulatedLayer(sub, 0.06, 0.4);

    // Filtered noise texture
    this._addFilteredNoise(0.04, 800, 'lowpass', 0.8);

    // Slow chord changes every 20s
    this._chordProgressionInterval = setInterval(() => {
      if (!this.isPlaying) return;
      chordIdx++;
      this.skip();
    }, 20000);

    // Gentle shimmer – high filtered noise
    this._addFilteredNoise(0.015, 4000, 'highpass', 0.5);
  }

  _buildRain(t) {
    // Rain noise bed (unmodulated – natural texture)
    this._addFilteredNoise(0.12, 2000, 'lowpass', 0.0, false);
    this._addFilteredNoise(0.06, 6000, 'bandpass', 0.0, false);

    // Modulated warm pad underneath
    const chords = CHORD_PROGRESSIONS[this._chordIndex % CHORD_PROGRESSIONS.length];
    const chord = chords[0];
    for (const freq of chord) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.detune.value = (this._pseudoRandom(freq) - 0.5) * 10;
      osc.start();
      this._createModulatedLayer(osc, 0.045, 1.0);
    }

    // Thunder-like low rumble (modulated)
    this._addFilteredNoise(0.05, 150, 'lowpass', 1.0);
  }

  _buildElectronic(t) {
    const chords = CHORD_PROGRESSIONS[this._chordIndex % CHORD_PROGRESSIONS.length];
    const chord = chords[0];

    // Saw pads – filtered and modulated
    for (const freq of chord) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      osc.start();

      // Low-pass filter to soften saw
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = freq * 3;
      filter.Q.value = 0.7;
      osc.connect(filter);

      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      gain.gain.linearRampToValueAtTime(0.05, t + this.fadeTime);
      filter.connect(gain);

      // AM modulation
      const lfo = this.ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = this.modulationRate;
      const lfoGain = this.ctx.createGain();
      lfoGain.gain.value = this.modulationDepth * 0.9;
      lfo.connect(lfoGain);
      lfoGain.connect(gain.gain);
      lfo.start();

      gain.connect(this.compressor);
      this.layers.push({ source: osc, gain, lfo, lfoGain, depthScale: 0.9 });
    }

    // Pulsing sub
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = chord[0] / 2;
    sub.start();
    this._createModulatedLayer(sub, 0.07, 0.5);

    // Hi-hat-like noise texture (modulated for rhythmic feel)
    this._addFilteredNoise(0.03, 8000, 'highpass', 1.0);

    // Soft mid texture
    this._addFilteredNoise(0.025, 1500, 'bandpass', 0.7);
  }

  _buildBrownNoise(t) {
    // Brown noise = red noise, emphasises low frequencies
    // Generated by integrating white noise
    const bufferSize = 2 * this.ctx.sampleRate;
    const buffer = this.ctx.createBuffer(2, bufferSize, this.ctx.sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lastVal = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        lastVal = (lastVal + (0.02 * white)) / 1.02;
        data[i] = lastVal * 3.5; // Amplify
      }
    }

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.start();

    // Modulated brown noise – the modulation is the entrainment
    this._createModulatedLayer(source, 0.25, 1.0);

    // Optional light pad underneath
    const chords = CHORD_PROGRESSIONS[this._chordIndex % CHORD_PROGRESSIONS.length];
    const root = chords[0][0];
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = root;
    osc.start();
    this._createModulatedLayer(osc, 0.03, 0.8);
  }

  // ─── Helpers ────────────────────────────────────────────────────────

  _addFilteredNoise(volume, cutoff, filterType, depthScale, modulated = true) {
    const bufferSize = 2 * this.ctx.sampleRate;
    const buffer = this.ctx.createBuffer(2, bufferSize, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.start();

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = cutoff;
    if (filterType === 'bandpass') filter.Q.value = 1.5;
    source.connect(filter);

    // Slow drift on filter cutoff for organic feel
    const driftLFO = this.ctx.createOscillator();
    driftLFO.type = 'sine';
    driftLFO.frequency.value = 0.05 + this._pseudoRandom(cutoff) * 0.1;
    const driftGain = this.ctx.createGain();
    driftGain.gain.value = cutoff * 0.3;
    driftLFO.connect(driftGain);
    driftGain.connect(filter.frequency);
    driftLFO.start();
    this._driftLFOs.push(driftLFO);

    if (modulated) {
      this._createModulatedLayer(filter, volume, depthScale);
    } else {
      this._createLayer(filter, volume);
    }
  }

  _pseudoRandom(offset) {
    const x = Math.sin(this._seed + offset * 127.1) * 43758.5453;
    return x - Math.floor(x);
  }
}

// ─── Chord data ──────────────────────────────────────────────────────
// Calm, ambient-friendly chord progressions in different keys.
// Frequencies in Hz. Using extended chords and open voicings for
// that spacious, meditative quality.

const CHORD_PROGRESSIONS = [
  // C major 7 -> Am7 -> Fmaj7 -> G
  [
    [130.81, 164.81, 196.00, 246.94],  // Cmaj7
    [110.00, 130.81, 164.81, 196.00],  // Am7
    [87.31, 130.81, 164.81, 207.65],   // Fmaj7
    [98.00, 123.47, 146.83, 196.00],   // G
  ],
  // D minor -> Bb -> C -> Am
  [
    [146.83, 174.61, 220.00, 261.63],  // Dm
    [116.54, 146.83, 174.61, 233.08],  // Bb
    [130.81, 164.81, 196.00, 261.63],  // C
    [110.00, 130.81, 164.81, 220.00],  // Am
  ],
  // E minor -> Cmaj7 -> G -> D
  [
    [82.41, 123.47, 164.81, 196.00],   // Em
    [130.81, 164.81, 196.00, 246.94],  // Cmaj7
    [98.00, 123.47, 196.00, 246.94],   // G
    [146.83, 185.00, 220.00, 293.66],  // D
  ],
  // Ab major -> Fm -> Db -> Eb
  [
    [103.83, 130.81, 155.56, 207.65],  // Ab
    [87.31, 110.00, 130.81, 174.61],   // Fm
    [69.30, 87.31, 110.00, 138.59],    // Db
    [77.78, 98.00, 116.54, 155.56],    // Eb
  ],
  // F# minor -> D -> A -> E
  [
    [92.50, 110.00, 138.59, 185.00],   // F#m
    [73.42, 92.50, 110.00, 146.83],    // D
    [110.00, 138.59, 164.81, 220.00],  // A
    [82.41, 103.83, 123.47, 164.81],   // E
  ],
  // Bb minor -> Gb -> Ab -> Eb
  [
    [116.54, 138.59, 174.61, 233.08],  // Bbm
    [92.50, 116.54, 138.59, 185.00],   // Gb
    [103.83, 130.81, 155.56, 207.65],  // Ab
    [77.78, 98.00, 116.54, 155.56],    // Eb
  ],
];
