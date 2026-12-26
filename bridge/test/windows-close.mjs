// Node on Windows cannot send SIGHUP to another process. Exercise the real
// bridge handler in its own process without a production test hook.
import '../server.mjs';

process.once('message', message => {
  if (message === 'close') process.emit('SIGHUP');
});
