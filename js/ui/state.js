// What the app's screens share while it runs. Kept in one object so any screen can change it
// (an imported `let` can only be read).
export const S = {
  current: null,          // the open game: { game, events, state } (null on the other screens)
  persistence: 'unknown', // whether the browser keeps this app's storage (db.requestPersistence)
  settingsCache: {},      // { url, token, recorder, deviceId, appliedLink }, as saved in db.js
  updateReady: false,     // a new version has taken over; reload at the next safe moment
  installPrompt: null,    // Android/Chrome: the browser's own "Install app" prompt, saved for our button
};
