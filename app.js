/**
 * Application controller – wires UI to the AudioEngine and Visualizer.
 */

(function () {
  const engine = new AudioEngine();
  const canvas = document.getElementById('visualizer');
  const viz = new Visualizer(canvas, engine);
  viz._drawIdle();

  // ── Player controls ──────────────────────────────────────────────
  const btnPlay = document.getElementById('btn-play');
  const iconPlay = document.getElementById('icon-play');
  const iconPause = document.getElementById('icon-pause');
  const btnSkip = document.getElementById('btn-skip');
  const btnSkipBack = document.getElementById('btn-skip-back');
  const trackName = document.getElementById('track-name');
  const trackGenre = document.getElementById('track-genre');

  const SOUNDSCAPE_NAMES = {
    ambient: ['Drifting Currents', 'Still Waters', 'Cloud Atlas', 'Soft Horizons', 'Morning Dew', 'Quiet Depths'],
    rain: ['Monsoon Mind', 'Rainfall', 'Storm Shelter', 'Drizzle', 'Downpour', 'Mist'],
    electronic: ['Signal Flow', 'Datastream', 'Pulse Grid', 'Neon Drift', 'Synthwave', 'Circuit Hum'],
    brown: ['Deep Cocoon', 'Warm Static', 'Velvet Noise', 'Earth Hum', 'Subterranean', 'Comfort Zone'],
  };

  function randomTrackName() {
    const names = SOUNDSCAPE_NAMES[engine.currentSoundscape] || SOUNDSCAPE_NAMES.ambient;
    return names[Math.floor(Math.random() * names.length)];
  }

  function updateTrackDisplay() {
    trackName.textContent = randomTrackName();
    trackGenre.textContent = engine.currentSoundscape.charAt(0).toUpperCase() +
      engine.currentSoundscape.slice(1) + ' · ' + engine.modulationRate + ' Hz';
  }

  function setPlaying(playing) {
    if (playing) {
      engine.play();
      viz.start();
      iconPlay.style.display = 'none';
      iconPause.style.display = 'block';
      btnPlay.title = 'Pause';
      btnPlay.setAttribute('aria-label', 'Pause');
      document.body.classList.add('playing');
      updateTrackDisplay();
      startTimerIfNeeded();
    } else {
      engine.pause();
      viz.stop();
      iconPlay.style.display = 'block';
      iconPause.style.display = 'none';
      btnPlay.title = 'Play';
      btnPlay.setAttribute('aria-label', 'Play');
      document.body.classList.remove('playing');
      trackName.textContent = 'Paused';
      trackGenre.textContent = '';
      stopTimer();
    }
  }

  btnPlay.addEventListener('click', () => {
    setPlaying(!engine.isPlaying);
  });

  btnSkip.addEventListener('click', () => {
    engine.skip('forward');
    if (engine.isPlaying) updateTrackDisplay();
  });

  btnSkipBack.addEventListener('click', () => {
    engine.skip('back');
    if (engine.isPlaying) updateTrackDisplay();
  });

  // ── Settings ─────────────────────────────────────────────────────

  // Toggle button groups
  function setupToggleGroup(id, onChange) {
    const container = document.getElementById(id);
    const buttons = container.querySelectorAll('.toggle-btn');
    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        buttons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        onChange(btn.dataset.value);
      });
    });
    // Return current value
    const active = container.querySelector('.toggle-btn.active');
    return active ? active.dataset.value : null;
  }

  setupToggleGroup('effect-level', (val) => {
    engine.setEffectLevel(val);
  });

  setupToggleGroup('soundscape-select', (val) => {
    engine.setSoundscape(val);
    if (engine.isPlaying) updateTrackDisplay();
  });

  // Modulation rate slider
  const modRateSlider = document.getElementById('mod-rate');
  const modRateVal = document.getElementById('mod-rate-val');
  modRateSlider.addEventListener('input', () => {
    const hz = parseFloat(modRateSlider.value);
    engine.setModulationRate(hz);
    modRateVal.textContent = hz + ' Hz';
    if (engine.isPlaying) {
      trackGenre.textContent = engine.currentSoundscape.charAt(0).toUpperCase() +
        engine.currentSoundscape.slice(1) + ' · ' + hz + ' Hz';
    }
  });

  // Volume slider
  const volSlider = document.getElementById('volume');
  const volVal = document.getElementById('volume-val');
  volSlider.addEventListener('input', () => {
    const v = parseInt(volSlider.value);
    engine.setVolume(v / 100);
    volVal.textContent = v + '%';
  });

  // ── Timer ────────────────────────────────────────────────────────
  let timerMinutes = 50;
  let timerRemaining = 0;
  let timerInterval = null;
  const timerDisplay = document.getElementById('timer-display');

  setupToggleGroup('timer-select', (val) => {
    timerMinutes = parseInt(val);
    if (timerMinutes === 0) {
      stopTimer();
      timerDisplay.textContent = '';
    } else if (engine.isPlaying) {
      startTimerIfNeeded();
    }
  });

  function startTimerIfNeeded() {
    stopTimer();
    if (timerMinutes <= 0) return;
    timerRemaining = timerMinutes * 60;
    updateTimerDisplay();
    timerInterval = setInterval(() => {
      timerRemaining--;
      if (timerRemaining <= 0) {
        setPlaying(false);
        stopTimer();
        timerDisplay.textContent = 'Done!';
        return;
      }
      updateTimerDisplay();
    }, 1000);
  }

  function stopTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
  }

  function updateTimerDisplay() {
    const m = Math.floor(timerRemaining / 60);
    const s = timerRemaining % 60;
    timerDisplay.textContent = m + ':' + (s < 10 ? '0' : '') + s;
  }

  // ── Keyboard shortcuts ───────────────────────────────────────────
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    switch (e.code) {
      case 'Space':
        e.preventDefault();
        setPlaying(!engine.isPlaying);
        break;
      case 'ArrowRight':
        engine.skip('forward');
        if (engine.isPlaying) updateTrackDisplay();
        break;
      case 'ArrowLeft':
        engine.skip('back');
        if (engine.isPlaying) updateTrackDisplay();
        break;
      case 'ArrowUp':
        e.preventDefault();
        volSlider.value = Math.min(100, parseInt(volSlider.value) + 5);
        volSlider.dispatchEvent(new Event('input'));
        break;
      case 'ArrowDown':
        e.preventDefault();
        volSlider.value = Math.max(0, parseInt(volSlider.value) - 5);
        volSlider.dispatchEvent(new Event('input'));
        break;
    }
  });
})();
