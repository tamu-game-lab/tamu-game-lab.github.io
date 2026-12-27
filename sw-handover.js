(function () {
  'use strict';

  var PING_TYPE = 'EYEREHAB_HANDOVER_PING';
  var PING_TIMEOUT_MS = 3000;
  var legacyClientIds = null;

  self.addEventListener('message', function (event) {
    if (event.data && event.data.type === PING_TYPE) {
      var port = event.ports && event.ports[0];
      if (port) {
        port.postMessage('pong');
      }
    }
  });

  function pingActiveWorker(active, timeoutMs) {
    return new Promise(function (resolve) {
      var settled = false;
      var channel = new MessageChannel();
      var timer = setTimeout(function () {
        finish(false);
      }, timeoutMs);

      function finish(result) {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        try {
          channel.port1.onmessage = null;
          channel.port1.close();
        } catch (_err) {
          // ignore close errors
        }
        resolve(result);
      }

      channel.port1.onmessage = function (msgEvent) {
        if (msgEvent.data === 'pong') {
          finish(true);
        }
      };

      try {
        active.postMessage({ type: PING_TYPE }, [channel.port2]);
      } catch (_err) {
        finish(false);
      }
    });
  }

  self.addEventListener('install', function (event) {
    var active = self.registration && self.registration.active;
    if (!active) {
      legacyClientIds = null;
      return;
    }

    event.waitUntil(
      (async function () {
        var answered = await pingActiveWorker(active, PING_TIMEOUT_MS);
        if (answered) {
          legacyClientIds = null;
          return;
        }
        var openWindows = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        var scope = (self.registration && self.registration.scope) || '';
        legacyClientIds = openWindows
          .filter(function (client) {
            return !scope || (client.url && client.url.indexOf(scope) === 0);
          })
          .map(function (client) {
            return client.id;
          });
        await self.skipWaiting();
      })()
    );
  });

  self.addEventListener('activate', function (event) {
    if (!legacyClientIds) {
      return;
    }
    var idsToNavigate = legacyClientIds;
    legacyClientIds = null;

    event.waitUntil(
      (async function () {
        await self.clients.claim();
        if (idsToNavigate.length === 0) {
          return;
        }
        var allowed = new Set(idsToNavigate);
        var openWindows = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        openWindows
          .filter(function (client) {
            return allowed.has(client.id) && typeof client.navigate === 'function';
          })
          .forEach(function (client) {
            // Do NOT await client.navigate() inside activate waitUntil: the navigation fetch
            // waits for activate to complete, so awaiting it deadlocks the worker in "activating".
            try {
              var nav = client.navigate(client.url);
              if (nav && typeof nav.catch === 'function') {
                nav.catch(function () {
                  // ignore navigation failure (e.g. tab closed mid-handover)
                });
              }
            } catch (_err) {
              // ignore sync navigation error
            }
          });
      })()
    );
  });
})();
