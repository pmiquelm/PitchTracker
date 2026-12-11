// What the dashboard's parts share while it runs. Kept in one object so any part can change it
// (an imported `let` can only be read). The page's settings (tab, game, sorting…) are `ui` in common.js.
export const S = {
  conn: null,         // { url, key }: the sheet script and its viewer key
  model: null,        // everything the page shows, built from the sheet's data (model.js buildModel)
  loadedAt: 0,
  loading: false,
  dataHash: null,     // the sheet's fingerprint of the data on screen
  newData: false,     // the sheet has newer data, held back while a video plays
  lastLoad: null,     // how long the last read took, part by part (shown on the help page)
  // Charts are drawn once the page is on screen (they need its width), and again when the width changes.
  drawQueue: [],
  pendingSeek: null,  // { game, sec } from a "Watch" button on another tab
  player: null,       // YouTube player of the open game
  playerVideo: null,  // its video id
  followTimer: null,
  pendingPlace: null, // a place from a shared link, shown once the data is on screen
  linkPlay: null,     // { game, seq }: the play a shared link points to, until the user moves on
  clip: null,         // { dialog, player }: one play's video over the page
  keepScroll: null,   // where a sortable table was scrolled to, kept when a column tap draws the page again
};
