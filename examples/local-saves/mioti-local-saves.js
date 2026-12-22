// Cloud saves for an HTML5 game that already saves to localStorage, without changing the game.
//
//   <script src="mioti-sdk.iife.js"></script>
//   <script src="mioti-local-saves.js" data-key="my-game-save" data-slot="0"
//           data-scripts="engine.js game.js"></script>
//
// Before the game's scripts run, the save is loaded from the platform into memory. The game then
// reads and writes its key as usual; the key never touches the Game_Origin's real localStorage,
// which every game on the platform shares. Writes go to Mioti.save at most every 15 seconds, and
// right away when the page is hidden or unloaded. Removing the key deletes the cloud save.
(function () {
  var script = document.currentScript;
  var KEY = script.dataset.key;
  var SLOT = Number(script.dataset.slot || 0);
  var SCRIPTS = (script.dataset.scripts || '').split(/\s+/).filter(Boolean);
  var INTERVAL = 15000;

  var value = null;
  var dirty = false;
  var lastSent = 0;
  var timer = null;
  var storage = window.localStorage;
  var original = {
    getItem: storage.getItem.bind(storage),
    setItem: storage.setItem.bind(storage),
    removeItem: storage.removeItem.bind(storage),
  };

  // An empty marker under the real key, so that code that walks localStorage (such as a "reset"
  // that removes every key with a prefix) still finds it. The save itself stays in memory.
  function mark() {
    try {
      original.setItem(KEY, '');
    } catch (error) {}
  }

  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!dirty) return;
    dirty = false;
    lastSent = Date.now();
    Mioti.save(SLOT, value).catch(function (error) {
      console.warn('Cloud save failed:', error.code || error);
      if (error.code === 'rate_limited' || error.code === 'unavailable') schedule();
    });
  }

  function schedule() {
    dirty = true;
    if (timer) return;
    timer = setTimeout(flush, Math.max(0, lastSent + INTERVAL - Date.now()));
  }

  // Storage.prototype methods are shadowed on this one object only.
  storage.getItem = function (key) {
    return key === KEY ? value : original.getItem(key);
  };
  storage.setItem = function (key, next) {
    if (key !== KEY) return original.setItem(key, next);
    value = String(next);
    mark();
    schedule();
  };
  storage.removeItem = function (key) {
    if (key !== KEY) return original.removeItem(key);
    value = null;
    original.removeItem(KEY);
    dirty = false;
    clearTimeout(timer);
    timer = null;
    Mioti.deleteSave(SLOT).catch(function () {});
  };
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('pagehide', flush);

  function start() {
    SCRIPTS.reduce(function (previous, src) {
      return previous.then(function () {
        return new Promise(function (resolve, reject) {
          var element = document.createElement('script');
          element.src = src;
          element.async = false;
          element.onload = resolve;
          element.onerror = reject;
          document.body.appendChild(element);
        });
      });
    }, Promise.resolve());
  }

  Mioti.ready()
    .then(function () { return Mioti.load(SLOT); })
    .then(function (saved) {
      if (saved && typeof saved.data === 'string') {
        value = saved.data;
        mark();
      } else {
        original.removeItem(KEY);
      }
    })
    .catch(function (error) {
      console.warn('Cloud save unavailable, starting fresh:', error.code || error);
    })
    .then(start);
})();
