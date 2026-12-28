// Sharing Board. Copyright (c) 2026 madebyazan, https://madebyazan.com/?from=github. MIT licence: keep this notice.

export default {
  // The name shown on the page and in the browser tab.
  boardName: 'Sharing Board',

  // How many hours an item stays on the board. null keeps items until someone deletes them.
  // A change applies to items added after it.
  expireAfterHours: 24,

  // true lets anyone with the link delete any item. false: only the browser that added it can.
  anyoneCanDelete: false,

  // The largest single file, in megabytes. 100 is advised: Cloudflare's free plan refuses anything bigger.
  maxFileMB: 100,

  // How much the whole board may hold at once, in gigabytes.
  maxTotalGB: 2,

  // How many items the board may hold at once.
  maxItems: 200,

  // The longest note, in characters. Longer pasted text is saved as a text file instead.
  maxNoteCharacters: 2000,

  // true checks pictures and links for adult content in the visitor's browser before adding them.
  // false skips both checks and never downloads the image model.
  checkAdultContent: true,

  // How often, in seconds, an open page looks for new items.
  checkForNewItemsEverySeconds: 10,

  // The credit links to the maker's site and passes on the board's name, but only when it's clicked.
  // true shows the small credit and the "Get your own board" link in the corner of the page.
  showCredit: true,

  // The board's colours, as hex codes. background is the board, text is the writing and icons,
  // accent is the highlight colour, note is the sticky notes.
  colours: {
    background: '#ffffff',
    text: '#1b1b1f',
    accent: '#2f6fed',
    note: '#ffd93d',
  },
};
