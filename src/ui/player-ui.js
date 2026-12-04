// src/ui/player-ui.js
// Main-window playback; owns the Web Audio graph (source -> EQ -> analyser -> destination).

(function () {
  // 10-band EQ, ISO centers. Bands stay wired; "off" = 0dB. eq.js reapplies values on 'audiograph-rebuilt'.
  const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

  let audioCtx = null;
  let sourceNode = null;
  let analyserNode = null;
  let eqNodes = [];
  let audioEl = null; // swappable: one source node per element, ever
  let currentTrack = null;
  let currentVolume = 1.0; // user volume, survives rebuilds
  let duckMultiplier = 1.0; // from 'duckupdate', applied on top of currentVolume

  let trackStartTimestamp = 0;
  let hasScrobbled = false;

  // Blob URL of the fallback-decoded (ALAC/AAC) track; revoked on rebuild.
  let decodedBlobUrl = null;

  // Loudness meter for game-duck; separate chain, never reaches destination.
  let loudnessFilterHigh = null;
  let loudnessFilterRLB = null;
  let loudnessAnalyser = null;
  let loudnessInterval = null;
  let loudnessRmsHistory = []; // [{ meanSquare, t }]
  const LOUDNESS_WINDOW_MS = 3000; // BS.1770 short-term window
  const LOUDNESS_TICK_MS = 200;

  function applyEffectiveVolume() {
    if (audioEl) audioEl.volume = Math.max(0, Math.min(1, currentVolume * duckMultiplier));
  }

  function routeAudioGraph() {
    if (!sourceNode || !analyserNode) return;

    try {
      sourceNode.disconnect();
      for (const filter of eqNodes) filter.disconnect();
    } catch (_) {}

    const hasActiveEQ = eqNodes.some((node) => Math.abs(node.gain.value) > 0.0001);
    if (hasActiveEQ) {
      sourceNode.connect(eqNodes[0]);
      for (let i = 0; i < eqNodes.length - 1; i++) eqNodes[i].connect(eqNodes[i + 1]);
      const eqOutput = eqNodes[eqNodes.length - 1];
      eqOutput.connect(analyserNode);
      if (loudnessFilterHigh) {
        eqOutput.connect(loudnessFilterHigh);
      }
      return;
    }

    sourceNode.connect(analyserNode);
    if (loudnessFilterHigh) {
      sourceNode.connect(loudnessFilterHigh);
    }
  }

  function createAudioGraph(nativeSampleRate) {
    // Detach the old element before closing the context, or it keeps decoding unrouted (volume desync).
    if (audioEl) {
      try {
        audioEl.pause();
        audioEl.removeAttribute('src');
        audioEl.load();
      } catch (_) {}
    }
    if (audioCtx) {
      try { audioCtx.close(); } catch (_) {}
    }
    // drop the previous fallback WAV
    if (decodedBlobUrl) {
      URL.revokeObjectURL(decodedBlobUrl);
      decodedBlobUrl = null;
    }
    stopLoudnessMetering();

    audioEl = new Audio();
    audioEl.crossOrigin = 'anonymous';
    audioEl.volume = Math.max(0, Math.min(1, currentVolume * duckMultiplier)); // new elements default to 1.0

    // Match the context rate to the file so Web Audio doesn't resample (needs track.sampleRate from tags).
    // Not bit-perfect: the device or OS mixer can still resample downstream.
    const contextOptions = {};
    if (typeof nativeSampleRate === 'number' && Number.isFinite(nativeSampleRate) && nativeSampleRate > 0) {
      contextOptions.sampleRate = nativeSampleRate;
    }
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)(contextOptions);
    } catch (err) {
      // rate rejected: fall back to the default
      console.warn('[Musik] AudioContext rejected sampleRate', nativeSampleRate, '— falling back to default:', err.message);
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (
      typeof nativeSampleRate === 'number' &&
      Number.isFinite(nativeSampleRate) &&
      Math.abs(audioCtx.sampleRate - nativeSampleRate) > 0.5
    ) {
      console.warn(
        '[Musik] requested sample rate was not available:',
        nativeSampleRate,
        'Hz; using',
        audioCtx.sampleRate,
        'Hz'
      );
    }
    sourceNode = audioCtx.createMediaElementSource(audioEl);
    analyserNode = audioCtx.createAnalyser();
    // low smoothing; app.js smooths per bar
    analyserNode.smoothingTimeConstant = 0.35;
    analyserNode.fftSize = 512;

    // EQ chain: 10 peaking filters in series, fresh nodes per rebuild.
    eqNodes = EQ_FREQUENCIES.map((freq) => {
      const filter = audioCtx.createBiquadFilter();
      filter.type = 'peaking';
      filter.frequency.value = freq;
      filter.Q.value = 1.0;
      filter.gain.value = 0; // flat until eq.js applies saved state
      return filter;
    });
    analyserNode.connect(audioCtx.destination);

    // Loudness tap: K-weighting approx, post-EQ, never reaches destination.
    loudnessFilterHigh = audioCtx.createBiquadFilter();
    loudnessFilterHigh.type = 'highshelf';
    loudnessFilterHigh.frequency.value = 1500;
    loudnessFilterHigh.gain.value = 4;

    loudnessFilterRLB = audioCtx.createBiquadFilter();
    loudnessFilterRLB.type = 'highpass';
    loudnessFilterRLB.frequency.value = 38;

    loudnessAnalyser = audioCtx.createAnalyser();
    loudnessAnalyser.fftSize = 2048;

    loudnessFilterHigh.connect(loudnessFilterRLB);
    loudnessFilterRLB.connect(loudnessAnalyser);

    routeAudioGraph();

    // eq.js reapplies saved bands on this
    window.Musik?.events?.push('audiograph-rebuilt', { eqNodes });

    // one fallback retry per track, so a bad file errors instead of looping
    let fallbackAttempted = false;

    audioEl.addEventListener('play', () => window.Musik.events.push('play', currentTrack));
    audioEl.addEventListener('pause', () => window.Musik.events.push('pause', currentTrack));
    audioEl.addEventListener('timeupdate', () => {
      window.Musik.events.emit('seek', { seconds: audioEl.currentTime });
      window.Musik.events.push('progress', {
        currentTime: audioEl.currentTime,
        duration: audioEl.duration || (currentTrack?.duration ?? 0),
      });

      // Scrobble rule: 50% played or 4min, whichever first; <30s never qualifies.
      const duration = audioEl.duration || (currentTrack?.duration ?? 0);
      if (!hasScrobbled && currentTrack && duration >= 30) {
        const threshold = Math.min(duration * 0.5, 240);
        if (audioEl.currentTime >= threshold) {
          hasScrobbled = true;
          window.Musik.scrobble?.submitScrobble?.(currentTrack, trackStartTimestamp);
          window.Musik.stats?.recordPlay?.(currentTrack);
        }
      }
    });
    audioEl.addEventListener('error', async () => {
      const err = audioEl.error;
      console.error('[Musik] audio element error', {
        code: err?.code,
        message: err?.message,
        src: audioEl.src,
        track: currentTrack,
      });

      // Code 4 = no decoder (ALAC, some AAC/M4A): retry once via decoded WAV, from the original file: path only.
      const isUnsupportedCodec = err?.code === 4;
      const isOriginalFile = typeof audioEl.src === 'string' && audioEl.src.startsWith('file:');
      if (isUnsupportedCodec && !fallbackAttempted && isOriginalFile && currentTrack?.filePath) {
        fallbackAttempted = true;
        console.log('[Musik] native playback failed, trying fallback decode for', currentTrack.filePath);
        const result = await window.Musik?.audio?.decodeToPlayable?.(currentTrack.filePath);
        if (result?.ok) {
          if (decodedBlobUrl) URL.revokeObjectURL(decodedBlobUrl);
          const blob = new Blob([result.wav], { type: 'audio/wav' });
          decodedBlobUrl = URL.createObjectURL(blob);
          audioEl.src = decodedBlobUrl;
          try {
            await audioEl.play();
          } catch (playErr) {
            console.error('[Musik] fallback playback failed to start:', playErr.message);
          }
          return;
        }
        console.error('[Musik] fallback decode failed:', result?.error);
      }

      window.Musik.events.emit('playbackerror', { code: err?.code, message: err?.message, track: currentTrack });
    });
    audioEl.addEventListener('ended', () => {
      window.Musik.events.push('pause', currentTrack);
      if (window.MusikPlayerUI) window.MusikPlayerUI.next();
    });
    // volume = user value; effectiveVolume = after duck, for meters/debug
    audioEl.addEventListener('volumechange', () => {
      window.Musik.events.push('volumechange', {
        volume: currentVolume,
        effectiveVolume: audioEl.volume,
      });
    });

    return audioEl;
  }

  function stopLoudnessMetering() {
    if (loudnessInterval) {
      clearInterval(loudnessInterval);
      loudnessInterval = null;
    }
    loudnessRmsHistory = [];
  }

  function startLoudnessMetering() {
    stopLoudnessMetering();
    if (!loudnessAnalyser) return;
    const buf = new Float32Array(loudnessAnalyser.fftSize);
    loudnessInterval = setInterval(() => {
      if (!loudnessAnalyser || !audioEl || audioEl.paused) return;
      loudnessAnalyser.getFloatTimeDomainData(buf);
      let sumSquares = 0;
      for (let i = 0; i < buf.length; i++) sumSquares += buf[i] * buf[i];
      const meanSquare = sumSquares / buf.length;

      const now = performance.now();
      loudnessRmsHistory.push({ meanSquare, t: now });
      const cutoff = now - LOUDNESS_WINDOW_MS;
      while (loudnessRmsHistory.length && loudnessRmsHistory[0].t < cutoff) loudnessRmsHistory.shift();
      if (!loudnessRmsHistory.length) return;

      const avgMeanSquare =
        loudnessRmsHistory.reduce((sum, entry) => sum + entry.meanSquare, 0) / loudnessRmsHistory.length;
      if (avgMeanSquare <= 0) return; // silence, skip rather than feed -Infinity

      const lufs = -0.691 + 10 * Math.log10(avgMeanSquare); // BS.1770 loudness formula
      window.Musik?.gameDuck?.setTrackLoudness?.(lufs);
    }, LOUDNESS_TICK_MS);
  }

  async function loadTrack(track) {
    // track: { filePath, title, artist, album, duration, artData, sampleRate }
    // Remote tracks carry streamUrl instead of filePath; missing sampleRate falls back to the default rate.
    createAudioGraph(track.sampleRate);
    currentTrack = track;
    window.Musik?.gameDuck?.setTrackLoudness?.(null); // clear old track's boost immediately

    // Remote: http(s) streamUrl only, so a mod can't point at file: or other schemes.
    // crossOrigin is 'anonymous', so the stream host must send CORS headers.
    const isRemote = typeof track.streamUrl === 'string' && /^https?:\/\//i.test(track.streamUrl);

    // file: URL, no transcoding; # escaped separately (encodeURI skips it)
    audioEl.src = isRemote
      ? track.streamUrl
      : 'file:///' + encodeURI(track.filePath.replace(/\\/g, '/')).replace(/#/g, '%23');

    window.Musik.events.push('trackupdate', track);
    if (track.artData) {
      window.Musik.events.push('artupdate', track.artData);
    }

    trackStartTimestamp = Math.floor(Date.now() / 1000);
    hasScrobbled = false;
    window.Musik.scrobble?.nowPlaying?.(track); // not awaited, shouldn't delay playback

    try {
      await audioEl.play();
    } catch (err) {
      // NotSupportedError is handled by the 'error' fallback; surface anything else.
      if (err?.name !== 'NotSupportedError') {
        console.error('[Musik] audioEl.play() failed:', err.message);
      }
    }
    startLoudnessMetering();
  }

  async function playFiles(paths) {
    // Dialog allows files AND folders — try as file first, fall back to folder scan.
    const tracks = [];
    for (const p of paths) {
      const tags = await window.Musik.library.readTags(p);
      if (tags) {
        tracks.push(tags);
        // readTags() doesn't persist; add to the library so it survives relaunch (not awaited).
        window.Musik.library.addFiles([p]);
        continue;
      }

      // scanFolder() returns only new tracks; read the full folder list from the library.
      await window.Musik.library.scanFolder(p);
      const allTracks = await window.Musik.library.getTracks();
      const normalizedFolder = p.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
      const inFolder = (allTracks || []).filter((t) =>
        t.filePath.replace(/\\/g, '/').startsWith(normalizedFolder)
      );
      if (inFolder.length) tracks.push(...inFolder);
    }
    if (!tracks.length) {
      console.warn('[Musik] playFiles: no playable tracks found in', paths);
      return;
    }

    for (const t of tracks) await window.Musik.queue.add(t);
    window.Musik.events.push('queueupdate');
    await loadTrack(tracks[0]);
  }

  async function playQueue(tracks, { shuffle: shouldShuffle = false } = {}) {
    if (!tracks || !tracks.length) return;

    await window.Musik.queue.clear();
    for (const t of tracks) await window.Musik.queue.add(t);
    await window.Musik.queue.shuffle(shouldShuffle); // only affects future next()/previous() order

    window.Musik.events.push('queueupdate');
    await loadTrack(tracks[0]);
  }

  function togglePlayPause() {
    if (!audioEl) return;
    if (audioEl.paused) audioEl.play();
    else audioEl.pause();
  }

  function seek(seconds) {
    if (audioEl) audioEl.currentTime = seconds;
  }

  function setVolume(value) {
    currentVolume = Math.max(0, Math.min(1, value));
    applyEffectiveVolume();
    // Mirror the user value (not ducked) to main's AudioEngine state; fire-and-forget.
    window.Musik?.player?.setVolume?.(currentVolume);
  }

  async function next() {
    const nextTrack = await window.Musik.queue.next();
    if (nextTrack) await loadTrack(nextTrack);
  }

  async function previous() {
    const prevTrack = await window.Musik.queue.previous();
    if (prevTrack) await loadTrack(prevTrack);
  }

  // Assumes queue.jumpTo(index) returns the track, like next()/previous().
  async function jumpTo(index) {
    const track = await window.Musik.queue.jumpTo(index);
    if (track) await loadTrack(track);
  }

  // Duck multiplier pushed from main, applied on top of currentVolume.
  window.Musik?.events?.on('duckupdate', ({ multiplier }) => {
    duckMultiplier = multiplier;
    applyEffectiveVolume();
  });

  // Ctrl+Shift+D: manual override toggle, not persisted, resets on relaunch.
  let manualOverrideActive = false;
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'd') {
      manualOverrideActive = !manualOverrideActive;
      window.Musik?.gameDuck?.setManualOverride?.(manualOverrideActive);
      console.log(`[Musik] game duck manual override: ${manualOverrideActive ? 'ON (ducking disabled)' : 'off'}`);
    }
  });

  // Miniplayer commands relay here via main.js; this is the only place they run.
  window.Musik?.events?.on('miniplayer-command', ({ action, args }) => {
    switch (action) {
      case 'togglePlayPause': togglePlayPause(); break;
      case 'next': next(); break;
      case 'previous': previous(); break;
      case 'jumpTo': jumpTo(args?.index ?? 0); break;
      case 'seek': seek(args?.seconds ?? 0); break;
      case 'setVolume': setVolume(args?.value ?? currentVolume); break;
      default:
        console.warn('[Musik] unknown miniplayer command:', action);
    }
  });

  // "M" toggles miniplayer, ignored while typing.
  function isTypingTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
  }

  const miniToggleBtn = document.getElementById('pb-miniplayer-toggle');

  function kickMiniToggleBtn() {
    if (!miniToggleBtn) return;
    miniToggleBtn.classList.remove('pb-mini-kick');
    void miniToggleBtn.offsetWidth; // force reflow so animation restarts on rapid re-triggers
    miniToggleBtn.classList.add('pb-mini-kick');
  }
  miniToggleBtn?.addEventListener('animationend', () => miniToggleBtn.classList.remove('pb-mini-kick'));

  async function toggleMiniplayer() {
    kickMiniToggleBtn();
    const open = await window.Musik.window.toggleMiniplayer();
    miniToggleBtn?.setAttribute('aria-pressed', String(!!open));
  }

  window.Musik?.events?.on('miniplayerchange', ({ open }) => {
    miniToggleBtn?.setAttribute('aria-pressed', String(!!open));
  });

  miniToggleBtn?.addEventListener('click', toggleMiniplayer);

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTypingTarget(e.target)) return;
    if (e.key.toLowerCase() === 'm') {
      toggleMiniplayer();
    }
  });

  // A new miniplayer asks for current state; push() reaches other windows.
  window.Musik?.events?.on('request-state-sync', () => {
    if (!currentTrack) return;
    window.Musik.events.push('trackupdate', currentTrack);
    if (currentTrack.artData) window.Musik.events.push('artupdate', currentTrack.artData);
    window.Musik.events.push(audioEl && !audioEl.paused ? 'play' : 'pause', currentTrack);
    window.Musik.events.push('progress', {
      currentTime: audioEl?.currentTime ?? 0,
      duration: audioEl?.duration || currentTrack.duration || 0,
    });
    window.Musik.events.push('volumechange', {
      volume: currentVolume,
      effectiveVolume: audioEl?.volume ?? 1,
    });
  });

  // Mods hand off remote streams here (sandboxed mods can't reach MusikPlayerUI). No filePath: downstream must tolerate that.
  window.Musik?.events?.on('mod-play-stream', (track) => {
    if (!track || typeof track.streamUrl !== 'string') return;
    loadTrack(track);
  });

  window.MusikPlayerUI = {
    playFiles,
    playQueue,
    loadTrack,
    togglePlayPause,
    seek,
    setVolume,
    next,
    previous,
    jumpTo,
    getAnalyser: () => analyserNode, // future visualizer hook
    getEQNodes: () => eqNodes, // live BiquadFilterNode[10] — eq.js drives these directly
    notifyEQChanged: routeAudioGraph,
    getCurrentTime: () => audioEl?.currentTime ?? 0,
    getDuration: () => audioEl?.duration || (currentTrack?.duration ?? 0),
    getVolume: () => currentVolume,
    getEffectiveVolume: () => audioEl?.volume ?? 1, // includes duck multiplier, debug/meters only
    getCurrentLoudnessLufs: () => {
      if (!loudnessRmsHistory.length) return null;
      const avg = loudnessRmsHistory.reduce((sum, entry) => sum + entry.meanSquare, 0) / loudnessRmsHistory.length;
      return avg > 0 ? -0.691 + 10 * Math.log10(avg) : null;
    }, // rolling short-term estimate, debug/meters only
    isPaused: () => audioEl?.paused ?? true,
    getCurrentTrackData: () => currentTrack,
  };
})();
