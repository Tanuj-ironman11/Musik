// src/core/audio-engine.js
// Main-process playback state only; the Web Audio graph lives in the renderer (player-ui.js).

let state = {
  isPlaying: false,
  currentTrack: null,
  volume: 1.0,
  positionSeconds: 0,
};

function play(trackId) {
  state.isPlaying = true;
  if (trackId) state.currentTrack = trackId;
  return state;
}

function pause() {
  state.isPlaying = false;
  return state;
}

function seek(seconds) {
  state.positionSeconds = seconds;
  return state;
}

function setVolume(value) {
  state.volume = Math.max(0, Math.min(1, value));
  return state;
}

function getState() {
  return { ...state };
}

function getCurrentTrack() {
  return state.currentTrack;
}

module.exports = {
  play,
  pause,
  seek,
  setVolume,
  getState,
  getCurrentTrack,
};
